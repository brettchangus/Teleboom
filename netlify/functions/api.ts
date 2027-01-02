import { getStore } from '@netlify/blobs'
import { admin, AuthError } from '@netlify/identity'
import express, { type ErrorRequestHandler } from 'express'
import serverless from 'serverless-http'
import { accounts, type Identity, type Store } from '../../server/accounts.ts'
import { api } from '../../server/api.ts'
import { createCatalogProvider } from '../../server/providers.ts'

// Netlify only allows its storage to be opened during a request.
const blobs = () => getStore({ name: 'accounts', consistency: 'strong' })
const store: Store = {
  get: (key) => blobs().get(key, { type: 'json' }),
  set: async (key, value) => void (await blobs().setJSON(key, value)),
  delete: (key) => blobs().delete(key),
}

const ask = (path: string, token?: string) =>
  fetch(new URL('/.netlify/identity/' + path, process.env.URL), {
    headers: token ? { Authorization: 'Bearer ' + token } : {},
    signal: AbortSignal.timeout(8000),
  })
const identity: Identity = {
  async inviteOnly() {
    const res = await ask('settings')
    if (!res.ok) throw new Error('Identity settings: ' + res.status)
    return (await res.json()).disable_signup === true
  },
  async verify(token) {
    const res = await ask('user', token)
    if (res.status >= 500) throw new Error('Identity user: ' + res.status)
    if (!res.ok) return
    const { id, email, user_metadata } = await res.json()
    return id && email ? { id, email, name: user_metadata?.full_name } : undefined
  },
  async find(id) {
    try {
      return await admin.getUser(id)
    } catch (error) {
      if (error instanceof AuthError && error.status === 404) return null
      console.warn('Couldn’t check an account:', error instanceof Error ? error.message : error)
    }
  },
}

const provider = createCatalogProvider()
const { router, required } = accounts(store, identity)
const app = express()
app.disable('x-powered-by')
app.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})
app.use('/api/session', router)
// The sample catalog is open to everyone.
if (!provider.sample) app.use('/api', required)
app.use('/api', api(provider, { localTV: false }))
const failed: ErrorRequestHandler = (error, _req, res, _next) => {
  console.error(error)
  res.status(502).json({ error: 'Sign-in is unavailable. Try again shortly.' })
}
app.use(failed)
const run = serverless(app)

type Reply = { statusCode: number; headers: Record<string, string>; cookies: string[]; body: string }

export default async (request: Request) => {
  const url = new URL(request.url)
  const event = {
    version: '2.0',
    rawPath: url.pathname,
    rawQueryString: url.search.slice(1),
    headers: Object.fromEntries(request.headers),
    body: await request.text(),
    isBase64Encoded: false,
    requestContext: { http: { method: request.method, sourceIp: '' } },
  }
  const reply = (await run(event, {})) as Reply
  const headers = new Headers(reply.headers)
  for (const value of reply.cookies) headers.append('Set-Cookie', value)
  return new Response(reply.body || null, { status: reply.statusCode, headers })
}

export const config = { path: '/api/*' }
