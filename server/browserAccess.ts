import { createHash, randomBytes, randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { RequestHandler } from 'express'

const cookie = 'teleboom_tv'
const cookieOptions = { httpOnly: true, sameSite: 'strict' as const, path: '/api/lg' }
const lifetime = 30 * 86400000
const expired = 'This QR code is no longer valid. Get a new one in Teleboom Settings on the PC.'
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
type Session = { hash: string; expires: number }

// The PC issues a short-lived code. Only a hash of the resulting browser
// token is stored. This never reads or returns the TV's pairing key.
export function browserAccess(
  origin: string,
  file = join(homedir(), '.teleboom', 'browsers.json'),
) {
  let code: { value: string; expires: number; attempts: number } | undefined
  let sessions: Session[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
  function save(next: Session[]) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 })
    renameSync(file + '.tmp', file)
    sessions = next
  }
  function revoke() {
    code = undefined
    save([])
  }

  const guard: RequestHandler = (req, res, next) => {
    const post = req.method === 'POST'
    sessions = sessions.filter((s) => s.expires > Date.now())
    if (!res.locals.homeClient) {
      if (post && req.path === '/code') {
        code = {
          value: String(randomInt(100000, 1000000)),
          expires: Date.now() + 300000,
          attempts: 5,
        }
        return res.json({ code: code.value, phones: sessions.length })
      }
      if (post && req.path === '/revoke') {
        revoke()
        return res.json({ ok: true })
      }
      return next()
    }

    const hash = digest(
      req.headers.cookie?.match(/(?:^|;\s*)teleboom_tv=([a-f0-9]{64})(?:;|$)/)?.[1] ?? '',
    )
    if (post && req.path === '/connect') {
      if (!code || code.expires <= Date.now() || code.attempts <= 0) {
        return res.status(403).json({ error: expired })
      }
      code.attempts--
      if (req.body?.code !== code.value)
        return res.status(403).json({ error: expired })
      code = undefined
      const token = randomBytes(32).toString('hex')
      save([
        ...sessions.filter((s) => s.hash !== hash).slice(-9),
        { hash: digest(token), expires: Date.now() + lifetime },
      ])
      res.cookie(cookie, token, { ...cookieOptions, maxAge: lifetime })
      return res.json({ ok: true })
    }
    const connected = !!res.locals.pairedTv || sessions.some((s) => s.hash === hash)
    if (req.method === 'GET' && req.path === '/') {
      if (!connected) return res.json({ remote: true, connected: false })
      return next()
    }
    if (!connected) return res.status(401).json({ error: 'Connect this browser to your PC again.' })
    if (post && req.path === '/disconnect') {
      save(sessions.filter((s) => s.hash !== hash))
      res.clearCookie(cookie, cookieOptions)
      return res.json({ ok: true })
    }
    if (post && (req.path === '/launch' || req.path === '/resolve')) return next()
    return res.status(403).json({ error: 'Manage the TV on the PC.' })
  }
  return { origin, guard, revoke, phones: () => sessions.length }
}
export type BrowserAccess = ReturnType<typeof browserAccess>
