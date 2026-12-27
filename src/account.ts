// Signing in when Teleboom runs online. Netlify Identity checks the password or
// Google account, and Teleboom swaps the result for this device's own session.
const identity = '/.netlify/identity/'

type Reply = Record<string, unknown>

async function send(url: string, init: RequestInit = {}): Promise<Reply> {
  const res = await fetch(url, init)
  const data: Reply = await res.json().catch(() => ({}))
  if (res.ok) return data
  const reason = data.error_description ?? data.msg ?? (res.status < 500 && data.error) ?? ''
  throw new Error(
    typeof reason === 'string' && reason
      ? reason
      : typeof data.error === 'string'
        ? data.error
        : 'Sign-in is unavailable. Try again shortly.',
  )
}
const json = (method: string, body: object, headers = {}): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
})
const session = (path = '', body = {}, headers = {}, method = 'POST') =>
  send('/api/session' + path, json(method, body, { 'X-Teleboom': 'account', ...headers }))
const bearer = (token: unknown) => ({ Authorization: 'Bearer ' + token })

export const start = (token: unknown) => session('', {}, bearer(token))
export const signOut = () => session('', {}, {}, 'DELETE')
export async function signIn(email: string, password: string) {
  const body = new URLSearchParams({ grant_type: 'password', username: email, password })
  await start((await send(identity + 'token', { method: 'POST', body })).access_token)
}
export async function confirmEmail(token: string) {
  await start((await send(identity + 'verify', json('POST', { token, type: 'signup' }))).access_token)
}
export async function acceptInvite(token: string, password: string) {
  const body = { token, password, type: 'signup' }
  const reply = await send(identity + 'verify', json('POST', body)).catch((e) => {
    throw e instanceof Error && /not found|expired/i.test(e.message)
      ? new Error('That invite was already used or has expired. Try signing in, or ask for a new one.')
      : e
  })
  await start(reply.access_token)
}
// A reset link only works once, so keep its result in case the new password is refused.
export async function openReset(token: string) {
  return (await send(identity + 'verify', json('POST', { token, type: 'recovery' }))).access_token
}
export async function resetPassword(access: unknown, password: string) {
  await send(identity + 'user', json('PUT', { password }, bearer(access)))
  await start(access)
}
export const requestReset = (email: string) => send(identity + 'recover', json('POST', { email }))
export async function hasGoogle() {
  const { external } = (await send(identity + 'settings')) as { external?: { google?: boolean } }
  return !!external?.google
}
export function google(invite?: string) {
  const token = invite ? '&invite_token=' + encodeURIComponent(invite) : ''
  location.assign(identity + 'authorize?provider=google' + token)
}

// What a link from an email, Google or a TV's QR code asks for. These arrive in
// the URL fragment, which browsers don't send to the server.
export type Arrival =
  | { type: 'token' | 'confirm' | 'invite' | 'recovery'; token: string }
  | { type: 'failed'; message: string }
export function readArrival(hash: string): Arrival | undefined {
  const params = new URLSearchParams(hash.slice(1))
  const names = {
    access_token: 'token',
    confirmation_token: 'confirm',
    invite_token: 'invite',
    recovery_token: 'recovery',
  } as const
  for (const [name, type] of Object.entries(names)) {
    const token = params.get(name)
    if (token) return { type, token }
  }
  const message = params.get('error_description')
  if (!message) return
  return {
    type: 'failed',
    message: /signups? not allowed|invite/i.test(message)
      ? 'That account hasn’t been invited to this Teleboom.'
      : 'Google sign-in didn’t finish. Try again.',
  }
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '')
export async function newTvLink() {
  const secret = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  return { secret, id: base64url(new Uint8Array(digest)) }
}
export const claimTv = async (secret: string) => !!(await session('/tv/claim', { secret })).ready
export const approveTv = (id: string) => session('/tv', { id })
// Shown on both screens so people can tell they're approving their own TV.
export const tvCode = (id: string) => id.replace(/[-_]/g, '').slice(0, 6).toUpperCase()

// Signing in with Google leaves the page, so the TV's request waits here.
const tvKey = 'teleboom.tv-link'
export const tvLink = {
  get() {
    try {
      return sessionStorage.getItem(tvKey) ?? ''
    } catch {
      return ''
    }
  },
  set(id: string) {
    try {
      if (id) sessionStorage.setItem(tvKey, id)
      else sessionStorage.removeItem(tvKey)
    } catch {
      // Only needed for Google.
    }
  },
}
