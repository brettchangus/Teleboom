import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import { browserAccess } from '../server/browserAccess.ts'
import { lgRouter } from '../server/lg.ts'
import { launchPayload } from '../server/webos.ts'

test('home browsers require a code and can launch an episode without managing the TV', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'teleboom-home-'))
  const devices = join(dir, 'browsers.json')
  const device = { address: '192.168.1.55', fingerprint: 'sample', clientKey: 'private-remote' }
  const pilot = '83eca32a-12d2-4e05-8245-e17855c9e390'
  const launched: unknown[] = []
  const app = express()
  const server = app.listen(0, '127.0.0.1')
  t.after(async () => {
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const info = server.address()
  assert.ok(info && typeof info === 'object')
  const origin = 'http://127.0.0.1:' + info.port
  const build = () =>
    lgRouter(async () => '80057281', {
      home: browserAccess(origin, devices),
      file: join(dir, 'tv.json'),
      command: async (tv, request) => {
        if (typeof tv !== 'string') launched.push(launchPayload(request))
        return device
      },
      episodes: async () => ({
        seasons: [1],
        episodes: [{ number: 1, title: 'Winter Is Coming', tvTarget: pilot }],
      }),
    })
  let router = build()
  app.use('/pc', (req, res, next) => router(req, res, next))
  app.use('/phone', (req, res, next) => {
    res.locals.homeClient = true
    router(req, res, next)
  })
  const post = (path: string, body: object = {}, cookie = '', source = origin) =>
    fetch(origin + '/' + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Teleboom': 'tv',
        Origin: source,
        Cookie: cookie,
      },
      body: JSON.stringify(body),
    })
  const status = async (cookie = '') =>
    (await fetch(origin + '/phone', { headers: { cookie } })).json()
  assert.equal((await post('pc/pair', { address: device.address })).status, 200)
  assert.deepEqual(await status(), { remote: true, connected: false })
  assert.equal((await post('phone/launch', { appOnly: true })).status, 401)
  assert.equal((await post('phone/code')).status, 401)
  const issue = async () => (await (await post('pc/code')).json()).code
  const expired = await issue()
  for (let i = 0; i < 5; i++)
    assert.equal((await post('phone/connect', { code: '000000' })).status, 403)
  assert.equal((await post('phone/connect', { code: expired })).status, 403)
  const code = await issue()
  assert.match(code, /^\d{6}$/)
  assert.equal((await post('phone/connect', { code }, '', 'https://other.example')).status, 403)
  const login = await post('phone/connect', { code })
  assert.equal(login.status, 200)
  const set = login.headers.get('set-cookie')!
  assert.match(set, /HttpOnly/)
  assert.match(set, /SameSite=Strict/)
  const cookie = set.split(';')[0]
  assert.equal((await post('phone/connect', { code })).status, 403)
  assert.equal((await readFile(devices, 'utf8')).includes(cookie.split('=')[1]), false)
  router = build()
  assert.deepEqual(await status(cookie), { remote: true, connected: true, address: device.address })
  const phones = async () => (await (await fetch(origin + '/pc')).json()).phones
  assert.equal(await phones(), 1)
  for (const action of ['pair', 'forget', 'discover', 'code', 'revoke'])
    assert.equal((await post('phone/' + action, {}, cookie)).status, 403)
  assert.equal(
    (await post('phone/launch', { appOnly: true }, cookie, 'https://other.example')).status,
    403,
  )
  const episode = {
    service: 'hbo',
    type: 'tv',
    id: 1399,
    region: 'US',
    season: 1,
    episode: 1,
    target: 'ignored',
  }
  assert.equal((await post('phone/launch', episode, cookie)).status, 200)
  assert.deepEqual(launched, [launchPayload({ app: 'hbo', target: pilot })])
  assert.equal((await post('phone/disconnect', {}, cookie)).status, 200)
  assert.equal((await post('phone/launch', episode, cookie)).status, 401)
  const again = await post('phone/connect', { code: await issue() })
  const second = again.headers.get('set-cookie')!.split(';')[0]
  assert.equal((await status(second)).connected, true)
  await post('pc/revoke')
  assert.equal((await status(second)).connected, false)
  assert.equal(await phones(), 0)
  assert.equal(launched.length, 1)
})

test('the PC manages the TV at its home network address without a code', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'teleboom-home-'))
  const host = '192.168.1.20:4173'
  const origin = 'http://' + host
  const app = express()
  const server = app.listen(0, '127.0.0.1')
  t.after(async () => {
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const info = server.address()
  assert.ok(info && typeof info === 'object')
  const router = lgRouter(async () => undefined, {
    home: browserAccess(origin, join(dir, 'browsers.json')),
    file: join(dir, 'tv.json'),
  })
  app.use('/pc', (req, res, next) => {
    res.locals.homeClient = false
    router(req, res, next)
  })
  app.use('/unmarked', router)
  // fetch cannot override the Host header.
  const send = async (path: string, method = 'GET', source = origin) => {
    const req = request({
      host: '127.0.0.1',
      port: info.port,
      path,
      method,
      headers: {
        Host: host,
        Origin: source,
        'Content-Type': 'application/json',
        'X-Teleboom': 'tv',
      },
    })
    req.end(method === 'POST' ? '{}' : undefined)
    const [res] = await once(req, 'response')
    let body = ''
    for await (const chunk of res) body += chunk
    return { status: res.statusCode, body: JSON.parse(body) }
  }
  assert.deepEqual((await send('/pc')).body, { address: null, homeUrl: origin, phones: 0 })
  assert.match((await send('/pc/code', 'POST')).body.code, /^\d{6}$/)
  assert.equal((await send('/pc/code', 'POST', 'https://other.example')).status, 403)
  assert.equal((await send('/unmarked')).status, 403)
})
