import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import test, { type TestContext } from 'node:test'
import express, { type RequestHandler } from 'express'
import { accounts, type Identity, type Store } from '../server/accounts.ts'
import { createSports, scheduleDates } from '../server/sports.ts'
import { createStations } from '../server/stations.ts'
import { newTvLink, readArrival } from '../src/account.ts'
import { heroes } from '../src/heroes.ts'
import type { LocalStation } from '../src/sports.ts'

async function serve(t: TestContext, ...handlers: RequestHandler[]) {
  const server = express().use(...handlers).listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  t.after(() => server.close())
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port
}

function memoryStore() {
  const records = new Map<string, object>()
  const store: Store = {
    get: async (key) => records.get(key) ?? null,
    set: async (key, value) => void records.set(key, value),
    delete: async (key) => void records.delete(key),
  }
  return { records, store }
}
const ann = { id: 'ann-id', email: 'ann@example.com' }

async function accountSite(t: TestContext) {
  const { records, store } = memoryStore()
  const state = { time: 0, inviteOnly: true, account: { name: undefined } as { name?: string } | null | undefined, googleName: undefined as string | undefined, lookups: 0 }
  const identity: Identity = {
    inviteOnly: async () => state.inviteOnly,
    verify: async (token) => (token === 'ann-token' ? { ...ann, name: state.googleName } : undefined),
    find: async () => (state.lookups++, state.account),
  }
  // A new copy each time, since Netlify can start several.
  const open = async () => {
    const { router, required } = accounts(store, identity, () => state.time)
    const app = express().use('/session', router).use(required, (_req, res) => void res.json({ ok: true }))
    const url = await serve(t, app)
    return async (method: string, path: string, options: { cookie?: string; token?: string; body?: object; header?: string } = {}) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (options.header !== '') headers['X-Teleboom'] = options.header ?? 'account'
      if (options.cookie) headers.Cookie = 'other=1; ' + options.cookie
      if (options.token) headers.Authorization = 'Bearer ' + options.token
      const body = method === 'GET' ? undefined : JSON.stringify(options.body ?? {})
      const res = await fetch(url + path, { method, headers, body })
      const set = res.headers.get('set-cookie') ?? ''
      return { status: res.status, body: await res.json(), set, cookie: set.split(';')[0] }
    }
  }
  return { records, state, open }
}

test('online, only a verified account gets a session', async (t) => {
  const { records, state, open } = await accountSite(t)
  const call = await open()
  assert.equal((await call('GET', '/')).status, 401)
  assert.equal((await call('POST', '/session', { token: 'wrong' })).status, 401)
  assert.equal((await call('POST', '/session', { token: 'ann-token', header: '' })).status, 403)
  state.inviteOnly = false
  assert.equal((await call('POST', '/session', { token: 'ann-token' })).status, 503)
  assert.equal(records.size, 0)
  state.inviteOnly = true
  const { status, set, cookie } = await call('POST', '/session', { token: 'ann-token' })
  assert.equal(status, 200)
  assert.match(set, /^__Host-teleboom=[\w-]{43}; .*Path=\/.*HttpOnly; Secure; SameSite=Lax/)
  assert.equal((await call('GET', '/', { cookie })).status, 200)
  assert.equal((await call('GET', '/', { cookie: cookie.slice(0, -1) })).status, 401)
  assert.deepEqual((await call('GET', '/session', { cookie })).body, { email: ann.email })
  // What's stored can't be used to sign in.
  const secret = cookie.split('=')[1]
  assert.ok(!JSON.stringify([...records]).includes(secret))
  await call('DELETE', '/session', { cookie })
  assert.equal((await call('GET', '/', { cookie })).status, 401)
  assert.equal(records.size, 0)
})

test('online, a session lasts while the account exists', async (t) => {
  const { records, state, open } = await accountSite(t)
  const { cookie } = await (await open())('POST', '/session', { token: 'ann-token' })
  const day = 24 * 3_600_000
  const visit = async () => (await open())('GET', '/', { cookie })
  assert.equal((await visit()).set, '')
  assert.equal(state.lookups, 0)
  for (let i = 0; i < 3; i++) {
    state.time += 100 * day
    const { status, set } = await visit()
    assert.equal(status, 200)
    assert.match(set, /Max-Age=15552000/)
  }
  // Netlify being unavailable doesn't sign anyone out.
  state.account = undefined
  state.time += day
  assert.equal((await visit()).status, 200)
  state.account = null
  assert.equal((await visit()).status, 401)
  assert.equal(records.size, 0)
})

test('a phone signs in the TV that made the QR code', async (t) => {
  const { records, state, open } = await accountSite(t)
  const call = await open()
  const { cookie } = await call('POST', '/session', { token: 'ann-token' })
  const { secret, id } = await newTvLink()
  const claim = () => call('POST', '/session/tv/claim', { body: { secret } })
  assert.deepEqual((await claim()).body, { ready: false })
  assert.equal((await call('POST', '/session/tv', { body: { id } })).status, 401)
  assert.equal((await call('POST', '/session/tv', { cookie, body: { id: 'short' } })).status, 400)
  assert.equal((await call('POST', '/session/tv', { cookie, body: { id } })).status, 200)
  // Reading the QR code isn't enough to claim the sign-in.
  assert.deepEqual((await call('POST', '/session/tv/claim', { body: { secret: id } })).body, { ready: false })
  const claimed = await claim()
  assert.deepEqual(claimed.body, { ready: true })
  assert.notEqual(claimed.cookie, cookie)
  assert.equal((await call('GET', '/', { cookie: claimed.cookie })).status, 200)
  assert.deepEqual((await claim()).body, { ready: false })
  await call('POST', '/session/tv', { cookie, body: { id } })
  state.time += 11 * 60_000
  assert.deepEqual((await claim()).body, { ready: false })
  assert.ok(![...records.keys()].some((key) => key.startsWith('tv/')))
})

test('an account keeps settings and a watchlist for every device', async (t) => {
  const { records, state, open } = await accountSite(t)
  const phone = await open()
  const tv = await open()
  const { cookie } = await phone('POST', '/session', { token: 'ann-token' })
  const { cookie: tvCookie } = await tv('POST', '/session', { token: 'ann-token' })
  const save = (call: typeof phone, cookie: string, name: string, value: unknown, key?: string) =>
    call('PUT', '/session/profile', { cookie, body: { name, value, key } })
  const title = (id: number) => ({ type: 'movie', id, title: 'Film ' + id, overview: '', offers: [{}], link: 'x' })

  assert.equal((await tv('GET', '/session/profile')).status, 401)
  assert.equal((await save(tv, '', 'region', 'CA')).status, 401)
  assert.deepEqual((await tv('GET', '/session/profile', { cookie: tvCookie })).body, {})
  await save(phone, cookie, 'preferences', { subscriptions: ['netflix', 'nope'], includeFree: true })
  await save(phone, cookie, 'mineOnly', false)
  await save(phone, cookie, 'place', { zip: '10001', picks: { CBS: 'WCBS-DT', bad: 1 } })
  // Each device adds its own title without seeing the other's.
  await save(phone, cookie, 'watchlist', title(1), 'movie/1')
  await save(tv, tvCookie, 'watchlist', title(2), 'movie/2')
  await save(tv, tvCookie, 'region', 'CA')
  const { body } = await phone('GET', '/session/profile', { cookie })
  assert.deepEqual(body.preferences, { subscriptions: ['netflix'], includeFree: true })
  assert.deepEqual([body.mineOnly, body.region], [false, 'CA'])
  assert.deepEqual(body.place, { zip: '10001', picks: { CBS: 'WCBS-DT' } })
  assert.deepEqual(body.watchlist, [2, 1].map((id) => ({ ...title(id), offers: [], link: '' })))

  await save(tv, tvCookie, 'watchlist', null, 'movie/1')
  await save(tv, tvCookie, 'place', null)
  const later = (await phone('GET', '/session/profile', { cookie })).body
  assert.deepEqual([later.watchlist.length, later.place], [1, undefined])
  const wrong: [string, unknown, string?][] = [
    ['region', 'Canada'],
    ['mineOnly', 'yes'],
    ['place', { zip: '123' }],
    ['watchlist', title(3), 'movie/4'],
    ['watchlist', null, '__proto__'],
    ['email', 'bob@example.com'],
    ['icon', '../secret'],
    ['icon', 'constructor'],
    ['name', 'x'.repeat(31)],
    ['name', null],
  ]
  for (const [name, value, key] of wrong)
    assert.equal((await save(phone, cookie, name, value, key)).status, 400, name)

  // Deleting the account deletes what it kept.
  state.account = null
  state.time += 2 * 3_600_000
  assert.equal((await phone('GET', '/session/profile', { cookie })).status, 401)
  assert.ok(![...records.keys()].some((key) => key.startsWith('profile/')))
})

test('a profile starts with the first name from Google', async (t) => {
  const { state, open } = await accountSite(t)
  const profile = async (cookie: string) => (await (await open())('GET', '/session/profile', { cookie })).body
  const signIn = async () => (await (await open())('POST', '/session', { token: 'ann-token' })).cookie
  const save = async (cookie: string, name: string, value: string) =>
    (await open())('PUT', '/session/profile', { cookie, body: { name, value } })
  // Someone already signed in gets theirs at the next hourly check.
  const cookie = await signIn()
  assert.deepEqual(await profile(cookie), {})
  state.account = { name: 'Ann Example' }
  state.time += 2 * 3_600_000
  assert.deepEqual(await profile(cookie), { name: 'Ann' })
  // Their own choice is kept, even when it's blank.
  state.googleName = 'Ann Example'
  for (const name of ['Annie Lou', '']) {
    await save(cookie, 'name', name)
    await signIn()
    state.time += 2 * 3_600_000
    assert.deepEqual(await profile(cookie), { name })
  }
  await save(cookie, 'icon', 'space-captain')
  assert.deepEqual(await profile(cookie), { name: '', icon: 'space-captain' })
})

test('every hero has a picture', async () => {
  const files = await readdir(new URL('../public/heroes', import.meta.url))
  assert.deepEqual(files.sort(), Object.keys(heroes).map((id) => id + '.svg').sort())
})

test('sign-in links are recognized', () => {
  assert.deepEqual(readArrival('#access_token=a.b&expires_in=3600'), { type: 'token', token: 'a.b' })
  assert.deepEqual(readArrival('#invite_token=abc'), { type: 'invite', token: 'abc' })
  assert.deepEqual(readArrival('#recovery_token=abc'), { type: 'recovery', token: 'abc' })
  const refused = readArrival('#error=access_denied&error_description=Signups+not+allowed+for+this+instance')
  assert.match(refused?.type === 'failed' ? refused.message : '', /hasn’t been invited/)
  for (const hash of ['', '#connect=abc', '#tv=abc']) assert.equal(readArrival(hash), undefined)
})

test('online, each device sends its own ZIP code and nothing is saved', async (t) => {
  const { router } = createStations({ file: null })
  const url = await serve(t, router)
  const list = (place?: object) =>
    fetch(url, { headers: place ? { 'X-Teleboom-Place': JSON.stringify(place) } : {} })
  const cbs = async (place: object) =>
    ((await (await list(place)).json()) as LocalStation[]).find((s) => s.network === 'CBS')!

  assert.deepEqual(await (await list()).json(), [])
  const nearest = await cbs({ zip: '10001', picks: {} })
  assert.equal(nearest.id, 'WCBS-DT')
  const other = nearest.options[1].id
  assert.equal((await cbs({ zip: '10001', picks: { CBS: other } })).id, other)
  assert.equal((await cbs({ zip: '10001', picks: { CBS: 'Nowhere' } })).id, 'WCBS-DT')
  assert.equal((await cbs({ zip: '60601' })).id, 'WBBM-DT')
  for (const zip of ['00000', '123', 'abcde']) assert.equal((await list({ zip })).status, 400)
  assert.deepEqual(await (await list()).json(), [])
  const saving = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Teleboom': 'tv' },
    body: '{"zip":"10001"}',
  })
  assert.equal(saving.status, 404)
})

test('station listings load only when games are split', async () => {
  const today = scheduleDates()[0]
  const event = (id: string, home: string) => ({
    id,
    date: '2026-12-27T18:00Z',
    status: { type: { state: 'pre' } },
    competitions: [
      {
        competitors: [
          { homeAway: 'home', team: { displayName: home } },
          { homeAway: 'away', team: { displayName: 'Visitors' + id } },
        ],
        geoBroadcasts: [
          { type: { shortName: 'TV' }, market: { type: 'National' }, media: { shortName: 'CBS' } },
        ],
      },
    ],
  })
  const list = async (homes: string[]) => {
    let lookups = 0
    const games = createSports(async (input) =>
      Response.json({
        events: String(input).includes(today) ? homes.map((home, i) => event(String(i), home)) : [],
      }),
    )
    const result = await games('nfl', async () => {
      lookups++
      return new Map([
        ['CBS', { station: 'WCBS-TV', shows: (_, game) => game.teams[1].name === 'Jets' }],
      ])
    })
    return { ...result, lookups }
  }
  const single = await list(['Jets'])
  assert.deepEqual([single.lookups, single.local, single.games.length], [0, false, 1])
  const split = await list(['Jets', 'Ravens'])
  assert.deepEqual([split.lookups, split.local, split.games.length], [1, true, 1])
  assert.equal(split.games[0].teams[1].name, 'Jets')
})

test('the Netlify function answers API requests', async (t) => {
  const saved = { ...process.env }
  t.after(() => void (process.env = saved))
  delete process.env.TMDB_API_KEY
  delete process.env.TMDB_READ_TOKEN
  const site = 'https://teleboom.example/api/'
  const open = (await import('../netlify/functions/api.ts')).default
  const call = async (path: string, options?: RequestInit) => {
    const res = await open(new Request(site + path, options))
    assert.equal(res.headers.get('cache-control'), 'private, no-store')
    return { status: res.status, body: await res.json() }
  }
  // Without a TMDB token there's only the sample catalog, which is open to all.
  assert.equal((await call('config')).body.localTV, false)
  const found = await call('catalog?query=severance&type=all')
  assert.equal(found.body.items[0].title, 'Severance')
  // TV pairing is only for a PC on the same network as the TV.
  assert.equal((await call('lg')).status, 404)
  assert.equal((await call('session')).status, 401)
  const post = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }
  assert.equal((await call('session/tv', post)).status, 403)

  process.env.TMDB_READ_TOKEN = 'simulated'
  // A different address loads a fresh copy that sees the token.
  const live = '../netlify/functions/api.ts?live'
  const closed = (await import(live)).default as typeof open
  for (const path of ['config', 'catalog?query=severance', 'sports/nfl', 'stations'])
    assert.equal((await closed(new Request(site + path))).status, 401)
})
