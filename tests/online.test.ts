import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import test, { type TestContext } from 'node:test'
import express, { type RequestHandler } from 'express'
import { requireCode } from '../server/access.ts'
import { createSports, scheduleDates } from '../server/sports.ts'
import { createStations } from '../server/stations.ts'
import type { LocalStation } from '../src/sports.ts'

async function serve(t: TestContext, ...handlers: RequestHandler[]) {
  const server = express().use(...handlers).listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  t.after(() => server.close())
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port
}

test('an online copy needs its access code', async (t) => {
  const ok: RequestHandler = (_req, res) => void res.json({ ok: true })
  const status = async (url: string, code?: string) =>
    (await fetch(url, { headers: code ? { 'X-Teleboom-Code': encodeURIComponent(code) } : {} })).status
  const url = await serve(t, requireCode('blue café 42', true), ok)
  assert.equal(await status(url), 401)
  assert.equal(await status(url, 'blue cafe 42'), 401)
  assert.equal(await status(url, 'blue café 42'), 200)
  // Live data is never open to everyone by accident. The sample catalog can be.
  assert.equal(await status(await serve(t, requireCode(undefined, true), ok), 'any'), 503)
  assert.equal(await status(await serve(t, requireCode(undefined, false), ok)), 200)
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
  delete process.env.TMDB_READ_TOKEN
  delete process.env.TMDB_API_KEY
  process.env.TELEBOOM_ACCESS_CODE = 'open sesame'
  const { handler } = await import('../netlify/functions/api.ts')
  const call = async (path: string, headers = {}, queryStringParameters = {}) => {
    const event = { httpMethod: 'GET', path, headers, queryStringParameters, body: null, isBase64Encoded: false }
    const { statusCode, body } = (await handler(event, {})) as { statusCode: number; body: string }
    return { statusCode, body: JSON.parse(body) }
  }
  const code = { 'x-teleboom-code': 'open%20sesame' }
  assert.equal((await call('/api/config')).statusCode, 401)
  assert.deepEqual((await call('/api/config', code)).body.localTV, false)
  const found = await call('/api/catalog', code, { query: 'severance', type: 'all' })
  assert.equal(found.body.items[0].title, 'Severance')
  // TV pairing is only for a PC on the same network as the TV.
  assert.equal((await call('/api/lg', code)).statusCode, 404)
})
