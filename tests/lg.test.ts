import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import type WebSocket from 'ws'
import { api } from '../server/api.ts'
import { createTmdb } from '../server/tmdb.ts'
import { lgRouter, netflixId, parseNetflixLink } from '../server/lg.ts'
import { findTelevisions, isLocalTv } from '../server/discovery.ts'
import { webos } from '../server/webos.ts'
import { netflixPayload, ownLaunchPayload, type AppRequest } from '../src/tvApps.ts'
import { hasNetflix } from '../src/services.ts'

const address = '192.168.1.240'
const device = { address, clientKey: 'test-only', fingerprint: 'test-fingerprint' }

test('Find TV retries empty searches and stops after the first successful pass', async () => {
  for (const successOn of [1, 2, 3]) {
    let attempts = 0
    const TVs = [address, '192.168.1.241']
    const result = await findTelevisions(async () => (++attempts === successOn ? TVs : []))
    assert.deepEqual(result, TVs)
    assert.equal(attempts, successOn)
  }
})

test('Find TV stops after three unanswered searches', async () => {
  let attempts = 0
  const result = await findTelevisions(async () => {
    attempts++
    return []
  })
  assert.deepEqual(result, [])
  assert.equal(attempts, 3)
})

test('Netflix IDs require an exact link, numeric ID or a unique non-deprecated Wikidata match', async () => {
  assert.equal(parseNetflixLink('https://www.netflix.com/title/80057281?source=share'), '80057281')
  assert.equal(parseNetflixLink('https://netflix.com/us/watch/80057281'), '80057281')
  assert.equal(parseNetflixLink('https://netflix.com.example.org/title/80057281'), undefined)
  assert.equal(parseNetflixLink('javascript:alert(1)'), undefined)
  const resolve = (...values: string[]) =>
    netflixId('tv', { wikidata: 'Q19798734' }, async (url) => {
      const parsed = new URL(String(url))
      assert.equal(parsed.hostname, 'www.wikidata.org')
      assert.equal(parsed.searchParams.get('property'), 'P1874')
      return Response.json({
        claims: {
          P1874: values.map((v) => ({
            rank: v === '123456' ? 'deprecated' : 'normal',
            mainsnak: { datavalue: { value: v } },
          })),
        },
      })
    })
  assert.equal(await resolve('80057281', '123456'), '80057281')
  assert.equal(await resolve('80057281', '80057280'), undefined)
  assert.equal(await resolve(), undefined)
  assert.equal(hasNetflix([{ name: 'Netflix', kind: 'included' }]), true)
  assert.equal(hasNetflix([{ name: 'Netflix', kind: 'rent' }]), false)
  assert.equal(
    hasNetflix([{ name: 'Netflix Standard with Ads', providerId: 1796, kind: 'flatrate' }]),
    true,
  )
})

test('Watch on TV resolves Law & Order and C.I.D. by series ID, never by a movie ID', async (t) => {
  const server = express().use('/api', api()).listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const info = server.address()
  assert.ok(info && typeof info === 'object')
  const resolve = async (type: string, id: number) => {
    const response = await fetch('http://127.0.0.1:' + info.port + '/api/lg/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Teleboom': 'tv' },
      body: JSON.stringify({ type, id }),
    })
    return (await response.json()).netflixId
  }
  assert.equal(await resolve('tv', 549), '70155607')
  assert.equal(await resolve('tv', 15226), '80059132')
  assert.equal(await resolve('movie', 549), null)
})

test('TMDB Netflix homepage is sufficient even without a Wikidata ID', async () => {
  const client = createTmdb('test', undefined, async (url) => {
    const parsed = new URL(String(url))
    assert.equal(parsed.pathname, '/3/tv/4656')
    assert.equal(parsed.searchParams.get('append_to_response'), 'external_ids')
    return Response.json({
      homepage: 'https://www.netflix.com/us/title/81788927?source=tmdb',
      external_ids: { imdb_id: 'tt0185103' },
    })
  })
  const links = await client.titleLinks('tv', 4656)
  assert.equal(links.imdb, 'tt0185103')
  assert.equal(
    await netflixId('tv', links, async () => assert.fail('unnecessary lookup')),
    '81788927',
  )
  for (const homepage of [
    'https://www.netflix.com/watch/81788927',
    'https://netflix.com.example.com/title/81788927',
    '81788927',
  ]) {
    assert.equal(await netflixId('tv', { homepage }), undefined)
  }
})

test('Exact IMDb provider links fill gaps, tolerate one unavailable service and reject conflicting IDs', async () => {
  const links = { imdb: 'tt0413573', wikidata: 'Q438406' }
  const lookup = (ids: string[] | null, providerId = '70140391') =>
    netflixId('tv', links, async (url) => {
      if (String(url).startsWith('https://www.wikidata.org/')) {
        if (!ids) return new Response(null, { status: 429 })
        return Response.json({
          claims: {
            P1874: ids.map((value) => ({ rank: 'normal', mainsnak: { datavalue: { value } } })),
          },
        })
      }
      assert.equal(String(url), 'https://watchhub.strem.io/stream/series/tt0413573.json')
      return Response.json({
        streams: [
          { externalUrl: 'https://www.netflix.com/title/' + providerId },
          { externalUrl: 'https://www.netflix.com/watch/12345678' },
          { externalUrl: 'https://example.org/title/12345678' },
        ],
      })
    })
  assert.equal(await lookup([]), '70140391')
  assert.equal(await lookup(null), '70140391')
  assert.equal(await lookup(['70140391', '99999999']), '70140391')
  assert.equal(await lookup(['99999999']), undefined)
  assert.equal(await lookup([], 'invalid'), undefined)
  assert.equal(
    await netflixId('movie', { imdb: 'tt2709692' }, async (url) => {
      assert.equal(String(url), 'https://watchhub.strem.io/stream/movie/tt2709692.json')
      return Response.json({ streams: [{ externalUrl: 'https://www.netflix.com/title/80996790' }] })
    }),
    '80996790',
  )
})

test('webOS waits for pairing permission, pins the TV and sends Netflix the exact title ID', async () => {
  const messages: { type: string; uri?: string; payload: Record<string, unknown> }[] = []
  const connect = () => {
    const socket = Object.assign(new EventEmitter(), {
      close() {},
      send(raw: string) {
        messages.push(JSON.parse(raw))
      },
    })
    queueMicrotask(() => {
      socket.emit('upgrade', {
        socket: { getPeerCertificate: () => ({ fingerprint256: device.fingerprint }) },
      })
      socket.emit('open')
      socket.emit(
        'message',
        JSON.stringify({ type: 'response', payload: { pairingType: 'PROMPT' } }),
      )
      socket.emit(
        'message',
        JSON.stringify({ type: 'registered', payload: { 'client-key': device.clientKey } }),
      )
      socket.emit(
        'message',
        JSON.stringify({ id: 'launch', type: 'response', payload: { returnValue: true } }),
      )
    })
    return socket as unknown as WebSocket
  }
  assert.deepEqual(await webos(address, undefined, connect), device)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].payload['client-key'], undefined)
  await webos(device, '80057281', connect)
  assert.equal(messages[1].payload['client-key'], device.clientKey)
  assert.equal(messages[2].uri, 'ssap://system.launcher/launch')
  assert.equal(messages[2].payload.id, 'netflix')
  assert.match(
    decodeURIComponent(String(messages[2].payload.contentId)),
    /movies\/80057281&source_type=4$/,
  )
  assert.deepEqual(netflixPayload(), { id: 'netflix' })
  // The TV app sends the same title through the TV's own launcher.
  assert.deepEqual(ownLaunchPayload('80057281'), {
    id: 'netflix',
    params: { contentTarget: messages[2].payload.contentId },
  })
  assert.deepEqual(ownLaunchPayload(), { id: 'netflix' })
  assert.deepEqual(ownLaunchPayload({ app: 'prime', target: 'B0CN4HV16N' }), {
    id: 'amazon',
    params: { contentTarget: 'B0CN4HV16N' },
  })
  await assert.rejects(
    webos({ ...device, fingerprint: 'different' }, undefined, connect),
    /identity changed/,
  )
  assert.equal(messages.length, 3)
})

test('pairing stays local and launches only approved apps with server-resolved targets', async (t) => {
  for (const ip of ['10.0.0.1', '172.16.0.9', '172.31.2.3', '192.168.1.20'])
    assert.equal(isLocalTv(ip), true)
  for (const ip of [
    '127.0.0.1',
    'example.org',
    '169.254.169.254',
    '172.15.0.1',
    '172.32.0.1',
    '192.168.999.1',
    '10.0.0.01',
    '10.0.1',
    '10.0.0.1@host',
    '8.8.8.8',
    '192.168.1.2:4000',
    '',
  ])
    assert.equal(isLocalTv(ip), false)
  const dir = await mkdtemp(join(tmpdir(), 'teleboom-test-'))
  const attempts: (string | AppRequest | undefined)[] = []
  const router = lgRouter(async () => '80057281', {
    file: join(dir, 'lg.json'),
    discover: async () => [address],
    links: async () => ({
      prime: { url: 'https://www.amazon.com/dp/B0CN4HV16N', tvTarget: 'B0CN4HV16N' },
      hbo: {
        url: 'https://play.hbomax.com/video/watch/example',
        episode: true,
        tvTarget: 'linked',
      },
    }),
    episodes: async () => ({
      seasons: [1],
      episodes: [{ number: 1, title: 'Pilot', tvTarget: 'verified' }],
    }),
    command: async (target, id) => {
      if (typeof target !== 'string') {
        assert.deepEqual(target, device)
        attempts.push(id)
      }
      return device
    },
  })
  const server = express().use('/lg', router).listen(0, '127.0.0.1')
  t.after(async () => {
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const info = server.address()
  assert.ok(info && typeof info === 'object')
  const base = 'http://127.0.0.1:' + info.port
  const post = (method: string, body: object, origin = base) =>
    fetch(base + '/lg/' + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Teleboom': 'tv', Origin: origin },
      body: JSON.stringify(body),
    })
  const status = async () => (await fetch(base + '/lg')).json()
  assert.deepEqual(await status(), { address: null })
  assert.equal((await post('pair', { address }, 'https://other.example')).status, 403)
  assert.equal((await post('pair', { address: 'localhost' })).status, 400)
  assert.deepEqual(await (await post('discover', {})).json(), { addresses: [address] })
  assert.equal((await post('launch', { appOnly: true })).status, 409)
  assert.deepEqual(await (await post('pair', { address })).json(), { address })
  assert.deepEqual(await status(), { address })
  assert.deepEqual(await (await post('resolve', { type: 'tv', id: 66732 })).json(), {
    netflixId: '80057281',
  })
  assert.equal((await post('launch', { netflixId: 'http://example.org' })).status, 400)
  assert.equal((await post('launch', { netflixId: '80057281' })).status, 200)
  assert.equal((await post('launch', { appOnly: true })).status, 200)
  assert.deepEqual(attempts, ['80057281', undefined])
  const body = {
    type: 'tv',
    id: 106379,
    region: 'US',
    target: 'untrusted',
    url: 'https://example.org',
  }
  for (const service of ['__proto__', 'browser', 'constructor', 'amazon']) {
    assert.equal((await post('launch', { ...body, service, appOnly: true })).status, 400)
  }
  assert.equal((await post('launch', { ...body, service: 'disney' })).status, 409)
  assert.equal((await post('launch', { ...body, service: 'prime' })).status, 200)
  assert.equal((await post('launch', { service: 'apple-tv', appOnly: true })).status, 200)
  assert.deepEqual(attempts.slice(2), [{ app: 'prime', target: 'B0CN4HV16N' }, { app: 'apple-tv' }])
  const request = { ...body, service: 'hbo', season: 1, episode: 1 }
  assert.equal((await post('launch', { ...request, season: 0 })).status, 400)
  assert.equal((await post('launch', { ...request, episode: 2 })).status, 409)
  assert.equal((await post('launch', request)).status, 200)
  assert.equal((await post('launch', { ...body, service: 'hbo' })).status, 409)
  assert.equal((await post('launch', { ...body, service: 'hbo', linkedEpisode: true })).status, 200)
  assert.deepEqual(attempts.slice(4), [
    { app: 'hbo', target: 'verified' },
    { app: 'hbo', target: 'linked' },
  ])
  assert.equal((await post('forget', {})).status, 200)
  assert.deepEqual(await status(), { address: null })
})
