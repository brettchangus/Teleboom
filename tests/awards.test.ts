import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import express from 'express'
import { api } from '../server/api.ts'
import { nominees } from '../server/awards.ts'
import { createTmdb, type Query } from '../server/tmdb.ts'
import { defaults, preferences } from '../src/services.ts'
import { key, type Results } from '../src/catalog.ts'

const query: Query = {
  award: 'oscars',
  type: 'all',
  query: '',
  page: 1,
  region: 'US',
  free: false,
  prefs: defaults,
  collection: 'all',
}

// Answers title lookups. Overrides are keyed by TMDB path; null means removed from TMDB.
function client(titles: Record<string, object | null> = {}) {
  const requests: string[] = []
  const tmdb = createTmdb('test', undefined, async (input) => {
    const url = new URL(String(input))
    const path = url.pathname.replace('/3/', '')
    if (!/^(movie|tv)\/\d+$/.test(path)) return Response.json({ results: [], dates: {} })
    requests.push(path)
    if (titles[path] === null) return new Response(null, { status: 404 })
    return Response.json({
      id: Number(path.split('/')[1]),
      title: path,
      release_date: '2000-01-01',
      vote_average: 7,
      genres: [],
      'watch/providers': { results: { US: { link: '', rent: [{ provider_name: 'Store' }] } } },
      ...titles[path],
    })
  })
  return { ...tmdb, requests }
}

test('saved nominee lists are complete, unique and newest first', () => {
  for (const [award, minimum] of [
    ['oscars', 4500],
    ['emmys', 350],
  ] as const) {
    const list = nominees(award)
    assert.ok(list.length >= minimum)
    assert.equal(new Set(list.map(([path]) => path)).size, list.length)
    for (const [i, [path, year, won]] of list.entries()) {
      assert.match(path, /^(movie|tv)\/[1-9]\d*$/)
      assert.ok(won <= year && (i === 0 || year <= list[i - 1][1]), path)
    }
  }
})

test('award pages keep the saved order, mark winners and skip removed titles', async () => {
  const list = nominees('oscars')
  const removed = list[1][0]
  const { catalog } = client({ [removed]: null })
  const first = await catalog(query)
  assert.deepEqual(
    first.items.map(key),
    list.slice(0, 20).flatMap(([path]) => (path === removed ? [] : [path])),
  )
  const winner = first.items.find((t) => key(t) === list.find(([, , won]) => won)![0])!
  assert.ok(winner.award?.won)
  assert.equal(first.more, true)
  const second = await catalog({ ...query, page: 2 })
  assert.equal(key(second.items[0]), list[20][0])
  const last = await catalog({ ...query, page: Math.ceil(list.length / 20) })
  assert.equal(last.more, false)
})

test('award filters check more nominees and keep only matching titles', async () => {
  const list = nominees('oscars')
  const wanted = list[45][0]
  const flatrate = [{ provider_name: 'Netflix', provider_id: 8 }]
  const mine = client({ [wanted]: { 'watch/providers': { results: { US: { link: '', flatrate } } } } })
  const { items } = await mine.catalog({
    ...query,
    free: true,
    collection: 'mine',
    prefs: preferences({ subscriptions: ['netflix'] }),
  })
  assert.deepEqual(items.map(key), [wanted])
  assert.equal(mine.requests.length, 60)
  const rated = client({ [wanted]: { vote_average: 9 } })
  assert.deepEqual((await rated.catalog({ ...query, minRating: 9 })).items.map(key), [wanted])
  // A returning series qualifies by its latest season.
  const show = nominees('emmys').find(([path]) => path.startsWith('tv/'))![0]
  const seasons = [{ season_number: 2, air_date: '2024-05-01' }]
  const returning = client({ [show]: { first_air_date: '2010-01-01', seasons } })
  const recent = await returning.catalog({ ...query, award: 'emmys', minYear: 2024 })
  assert.deepEqual(
    recent.items.map((t) => [key(t), t.latestSeasonDate]),
    [[show, '2024-05-01']],
  )
})

test('an outage is reported instead of silently dropping nominees', async () => {
  const { catalog } = createTmdb('test', undefined, async () => new Response(null, { status: 503 }))
  await assert.rejects(catalog(query), /unavailable/)
})

test('the API lists sample nominees and rejects invalid award requests', async (t) => {
  const app = express()
  app.use('/api', api())
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const info = server.address()
  assert.ok(info && typeof info === 'object')
  const get = (params: string) => fetch('http://127.0.0.1:' + info.port + '/api/catalog?' + params)
  const oscars = (await (await get('award=oscars')).json()) as Results
  const titles = oscars.items.map((t) => t.title)
  assert.ok(titles.includes('Oppenheimer') && titles.includes('The Godfather'))
  assert.ok(titles.indexOf('Oppenheimer') < titles.indexOf('The Godfather'))
  assert.equal(oscars.items.find((t) => t.title === 'Oppenheimer')?.award?.won, 2024)
  const emmys = (await (await get('award=emmys')).json()) as Results
  assert.ok(emmys.items.some((t) => t.title === 'Breaking Bad' && t.award?.won === 2014))
  for (const params of ['award=golden', 'award=oscars&query=dune', 'award=oscars&genre=drama'])
    assert.equal((await get(params)).status, 400)
})
