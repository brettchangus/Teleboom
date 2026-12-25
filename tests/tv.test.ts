import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import { browserAccess } from '../server/browserAccess.ts'
import { lgRouter } from '../server/lg.ts'
import { isTv, nextBox, type Box, type Direction } from '../src/tv.ts'

const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
})

test('remote arrows follow rows and never skip one', () => {
  // The Discover page, in the order: tab, search, last genre, then six tiles.
  const page = [
    box(705, 35, 97, 36),
    box(773, 360, 161, 68),
    box(1026, 466, 105, 43),
    ...[0, 1, 2, 3, 4, 5].map((n) => box(77 + n * 300, 685, 264, 540)),
  ]
  const go = (from: number, direction: Direction) => {
    const others = page.filter((_, i) => i !== from)
    const index = nextBox(page[from], others, direction)
    return index < 0 ? -1 : page.indexOf(others[index])
  }
  assert.equal(go(3, 'right'), 4)
  assert.equal(go(8, 'right'), -1)
  assert.equal(go(3, 'left'), -1)
  // The last tile is far from the genres, but they are still the next row.
  assert.equal(go(8, 'up'), 2)
  assert.equal(go(2, 'up'), 1)
  assert.equal(go(1, 'up'), 0)
  assert.equal(go(0, 'up'), -1)
  assert.equal(go(1, 'down'), 2)
  assert.equal(go(2, 'down'), 6)
  assert.equal(go(3, 'down'), -1)
})

test('sideways arrows reach something slightly above when the row ends', () => {
  const pill = box(910, 412, 102, 42)
  assert.equal(nextBox(pill, [box(1600, 326, 243, 40)], 'right'), 0)
  assert.equal(nextBox(pill, [box(1600, 35, 243, 40)], 'right'), -1)
  assert.equal(nextBox(pill, [box(1600, 326, 243, 40), box(1700, 412, 100, 42)], 'right'), 1)
  assert.equal(isTv, false)
})

test('only the paired TV opens its apps without a code', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'teleboom-tv-'))
  const file = join(dir, 'tv.json')
  const device = { address: '192.168.1.240', clientKey: 'test-only', fingerprint: 'test' }
  const launched: unknown[] = []
  const app = express()
  const server = app.listen(0, '127.0.0.1')
  t.after(async () => {
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const { port } = server.address() as { port: number }
  const origin = 'http://127.0.0.1:' + port
  const router = lgRouter(async () => undefined, {
    home: browserAccess(origin, join(dir, 'browsers.json')),
    file,
    command: async (_device, request) => {
      launched.push(request)
      return device
    },
  })
  app.use('/:from', (req, res, next) => {
    res.locals.homeClient = true
    Object.defineProperty(req.socket, 'remoteAddress', { value: req.params.from, configurable: true })
    router(req, res, next)
  })
  const post = async (path: string, source = origin) =>
    (
      await fetch(origin + '/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Teleboom': 'tv', Origin: source },
        body: JSON.stringify({ service: 'hbo', appOnly: true }),
      })
    ).status
  const status = async (from: string) => (await fetch(origin + '/' + from)).json()

  assert.deepEqual(await status(device.address), { remote: true, connected: false })
  await writeFile(file, JSON.stringify(device))
  assert.deepEqual(await status(device.address), {
    remote: true,
    connected: true,
    address: device.address,
  })
  assert.equal(await post(device.address + '/launch'), 200)
  assert.equal(launched.length, 1)
  assert.deepEqual(await status('192.168.1.99'), { remote: true, connected: false })
  assert.equal(await post('192.168.1.99/launch'), 401)
  assert.equal(await post(device.address + '/launch', 'https://other.example'), 403)
  for (const action of ['pair', 'forget', 'discover', 'code', 'revoke'])
    assert.equal(await post(device.address + '/' + action), 403)
  assert.equal(launched.length, 1)
})
