import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkTv, isLocalTv } from '../src/tvConnection.ts'

const ip = '192.168.1.20'
function mock() {
  const sent: string[] = []
  const urls: string[] = []
  let closed = false
  const socket = {
    close: () => {
      closed = true
    },
    send: (data: string) => sent.push(data),
  } as unknown as WebSocket
  return {
    socket,
    urls,
    sent,
    closed: () => closed,
    connect: (url: string) => {
      urls.push(url)
      return socket
    },
    open: () => socket.onopen?.call(socket, new Event('open')),
    reply: (data: string) => socket.onmessage?.call(socket, new MessageEvent('message', { data })),
  }
}

test('a TV test requires a canonical private IPv4 address before opening either socket', () => {
  for (const ip of ['10.0.0.1', '172.16.0.9', '172.31.2.3', '192.168.1.20']) assert.ok(isLocalTv(ip))
  const tv = mock()
  for (const value of [
    '127.0.0.1',
    '169.254.169.254',
    '172.15.0.1',
    '172.32.0.1',
    '192.168.999.1',
    '10.0.0.01',
    '10.0.1',
    '10.0.0.1:3000',
    '10.0.0.1@host',
    '8.8.8.8',
    'tv.local',
    '',
  ]) {
    assert.throws(() => checkTv(value, 3001, new AbortController().signal, tv.connect), /private IPv4/)
  }
  assert.deepEqual(tv.urls, [])
})

test('each browser test sends exactly one greeting and closes without pairing', async () => {
  for (const port of [3000, 3001] as const) {
    const tv = mock()
    const result = checkTv(ip, port, new AbortController().signal, tv.connect)
    assert.deepEqual(tv.urls, [(port === 3001 ? 'wss://' : 'ws://') + ip + ':' + port + '/'])
    tv.open()
    assert.deepEqual(
      tv.sent.map((s) => JSON.parse(s)),
      [{ id: 'hello', type: 'hello', payload: {} }],
    )
    tv.reply(JSON.stringify({ type: 'hello', payload: { deviceOSReleaseVersion: '8' } }))
    assert.equal(await result, 'confirmed')
    assert.equal(tv.closed(), true)
    assert.equal(tv.sent.length, 1)
  }
})

test('the test distinguishes browser restrictions, failed connections, and unconfirmed sockets', async () => {
  const signal = new AbortController().signal
  assert.equal(
    await checkTv(ip, 3000, signal, () => {
      throw new DOMException('Blocked', 'SecurityError')
    }),
    'blocked',
  )
  const tv = mock()
  const failed = checkTv(ip, 3001, signal, tv.connect)
  tv.socket.onerror?.call(tv.socket, new Event('error'))
  assert.equal(await failed, 'failed')
  for (const data of ['not JSON', '{}', '{"type":"error"}']) {
    const tv = mock()
    const result = checkTv(ip, 3001, signal, tv.connect)
    tv.open()
    tv.reply(data)
    assert.equal(await result, 'open')
    assert.ok(tv.closed())
  }
})

test('cancel and timeout close pending checks and ignore late replies', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const mode of ['cancelled', 'timeout', 'open'] as const) {
    const controller = new AbortController()
    const tv = mock()
    const result = checkTv(ip, 3001, controller.signal, tv.connect)
    if (mode === 'open') tv.open()
    if (mode === 'cancelled') controller.abort()
    t.mock.timers.tick(10000)
    tv.reply('{"type":"hello","payload":{}}')
    assert.equal(await result, mode)
    assert.ok(tv.closed())
  }
})
