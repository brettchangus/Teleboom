import { createHash, randomBytes } from 'node:crypto'
import express, { Router, type Request, type RequestHandler, type Response } from 'express'
import { firstName } from '../src/heroes.ts'
import { changeProfile, type Profile } from './profile.ts'

// Teleboom online is open to anyone who finds its address, so only invited
// people can use it. Netlify Identity checks who they are, then each device
// gets a long session of its own. Nothing here is used on a home PC.

type Person = { id: string; email: string }
type Session = Person & { checked: number }
type Approval = Person & { expires: number }

export type Store = {
  get(key: string): Promise<unknown>
  set(key: string, value: object): Promise<void>
  delete(key: string): Promise<void>
}
export type Identity = {
  inviteOnly(): Promise<boolean>
  // The name is the one on someone's Google account.
  verify(token: string): Promise<(Person & { name?: string }) | undefined>
  // Null when the account was removed, or undefined when Netlify can't say.
  find(id: string): Promise<{ name?: string } | null | undefined>
}

const minute = 60_000
const hour = 60 * minute
const lifetime = 180 * 24 * hour
const cookie = '__Host-teleboom'
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const

// Only hashes are stored, so saved records can't be used to sign in.
const hash = (value: string) => createHash('sha256').update(value).digest('base64url')
const isHash = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w-]{43}$/.test(value)

export function accounts(store: Store, identity: Identity, now = Date.now) {
  // Saves a lookup for every poster request.
  const recent = new Map<string, { person: Person; until: number }>()

  const tokenOf = (req: Request) =>
    req
      .get('Cookie')
      ?.split('; ')
      .find((c) => c.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
  const setCookie = (res: Response, token: string) =>
    res.cookie(cookie, token, { ...cookieOptions, maxAge: lifetime })

  async function start(res: Response, { id, email }: Person) {
    const token = randomBytes(32).toString('base64url')
    await store.set('session/' + hash(token), { id, email, checked: now() })
    setCookie(res, token)
  }

  const profileOf = async (person: Person) =>
    ((await store.get('profile/' + person.id)) ?? {}) as Profile

  // Start with the name from Google. After that it's theirs to change.
  async function suggestName(person: Person, fullName?: string) {
    const name = firstName(fullName)
    if (!name) return
    const profile = await profileOf(person)
    if (profile.name === undefined) await store.set('profile/' + person.id, { ...profile, name })
  }

  async function current(req: Request, res: Response): Promise<Person | undefined> {
    const token = tokenOf(req)
    if (!token) return
    const key = 'session/' + hash(token)
    const known = recent.get(key)
    if (known && known.until > now()) return known.person
    recent.delete(key)
    const session = (await store.get(key)) as Session | null
    if (!session) return
    const age = now() - session.checked
    // People removed in Netlify are signed out within about an hour.
    const account = age > hour ? await identity.find(session.id) : undefined
    if (account === null) await store.delete('profile/' + session.id)
    if (account === null || age > lifetime) return void (await store.delete(key))
    if (account) {
      await suggestName(session, account.name)
      await store.set(key, { ...session, checked: now() })
      setCookie(res, token)
    }
    const person = { id: session.id, email: session.email }
    recent.set(key, { person, until: now() + 5 * minute })
    return person
  }

  const router = Router()
  router.use((req, res, next) => {
    // Other sites can't add this header.
    if (req.method !== 'GET' && req.get('X-Teleboom') !== 'account')
      return void res.status(403).json({ error: 'This request isn’t allowed.' })
    next()
  }, express.json({ limit: '16kb' }))

  router.get('/', async (req, res) => {
    const person = await current(req, res)
    if (person) res.json({ email: person.email })
    else res.status(401).json({ error: 'Sign in to use Teleboom.' })
  })

  router.post('/', async (req, res) => {
    const token = /^Bearer (\S+)$/.exec(req.get('Authorization') ?? '')?.[1]
    const person = token && (await identity.verify(token))
    if (!person) return void res.status(401).json({ error: 'That sign-in didn’t work. Try again.' })
    if (!(await identity.inviteOnly()))
      return void res.status(503).json({
        error: 'Set registration to Invite only in this site’s Netlify Identity settings, then try again.',
      })
    await suggestName(person, person.name)
    await start(res, person)
    res.json({ email: person.email })
  })

  router.delete('/', async (req, res) => {
    const token = tokenOf(req)
    if (token) {
      const key = 'session/' + hash(token)
      recent.delete(key)
      await store.delete(key)
    }
    res.clearCookie(cookie, cookieOptions).json({})
  })

  router.get('/profile', async (req, res) => {
    const person = await current(req, res)
    if (person) res.json(await profileOf(person))
    else res.status(401).json({ error: 'Sign in to use Teleboom.' })
  })

  router.put('/profile', async (req, res) => {
    const person = await current(req, res)
    if (!person) return void res.status(401).json({ error: 'Sign in to use Teleboom.' })
    const profile = changeProfile(await profileOf(person), req.body)
    if (!profile) return void res.status(400).json({ error: 'That change couldn’t be saved.' })
    await store.set('profile/' + person.id, profile)
    res.json({})
  })

  // A TV makes up a secret and shows its hash as a QR code. A signed-in phone
  // approves the hash, and only the TV knows the secret that claims it.
  router.post('/tv', async (req, res) => {
    const person = await current(req, res)
    if (!person) return void res.status(401).json({ error: 'Sign in to use Teleboom.' })
    const id = req.body?.id
    if (!isHash(id)) return void res.status(400).json({ error: 'Scan the code on the TV again.' })
    await store.set('tv/' + id, { ...person, expires: now() + 10 * minute })
    res.json({})
  })

  router.post('/tv/claim', async (req, res) => {
    const secret = req.body?.secret
    if (!isHash(secret)) return void res.status(400).json({ error: 'Invalid TV sign-in.' })
    const key = 'tv/' + hash(secret)
    const approval = (await store.get(key)) as Approval | null
    if (approval) await store.delete(key)
    const ready = !!approval && approval.expires > now()
    if (ready) await start(res, approval)
    res.json({ ready })
  })

  const required: RequestHandler = async (req, res, next) => {
    if (await current(req, res)) next()
    else res.status(401).json({ error: 'Sign in to use Teleboom.' })
  }
  return { router, required }
}
