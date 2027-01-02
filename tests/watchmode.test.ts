import assert from 'node:assert/strict'
import { once } from 'node:events'
import test, { type TestContext } from 'node:test'
import express from 'express'
import { api } from '../server/api.ts'
import { nominees } from '../server/awards.ts'
import { createCatalogProvider } from '../server/providers.ts'
import { createWatchmode } from '../server/watchmode.ts'
import { watchmodeClient } from '../server/watchmodeClient.ts'
import { legacyIdLimit, parseTitleKey } from '../src/catalog.ts'

const show = { id: 42, type: 'tv_series', tmdb_type: 'tv', tmdb_id: 549 }
const movie = { id: 549, type: 'movie', tmdb_type: null, tmdb_id: null }
const movieId = legacyIdLimit + movie.id
const sources = [
  { id: 203, type: 'sub', name: 'Netflix', host_source_id: null },
  { id: 2, type: 'sub', name: 'Netflix', host_source_id: 24 },
  { id: 3, type: 'free', name: 'Tubi TV' },
  { id: 4, type: 'purchase', name: 'Rental store' },
  { id: 5, type: 'sub', name: 'Amazon Prime Video' },
]
const netflix = { source_id: 203, type: 'sub', name: 'Netflix', region: 'US', web_url: 'https://www.netflix.com/title/12345678?ref=abc' }
const listings = [
  netflix, { ...netflix, format: '4K' },
  { ...netflix, region: 'CA', web_url: 'https://www.netflix.com/title/87654321' },
  { ...netflix, source_id: 2, web_url: 'https://www.netflix.com/title/00000000' },
  { ...netflix, source_id: 999 },
  { ...netflix, source_id: 5, name: 'Amazon Prime Video' },
  { ...netflix, source_id: 3, name: 'Tubi', type: 'free', web_url: 'https://tubitv.com/series/123' },
  { ...netflix, source_id: 4, name: 'Rental store', type: 'rent' },
  { ...netflix, source_id: 4, name: 'Rental store', type: 'buy' },
  { ...netflix, type: 'tve' },
]
const series = {
  ...show, title: 'Example', year: 2008, release_date: '2008-01-01', genre_names: ['Drama'],
  user_rating: 8.7, content_ratings: { US: 'TV-14' }, poster: 'http://example.org/image.jpg',
  trailer: 'https://www.youtube.com/watch?v=abcdef12345', similar_titles: [549, 549, 42],
  sources: listings,
}
const film = {
  ...movie, title: 'Another', year: 2025, release_date: '2025-01-01', runtime_minutes: 116,
  user_rating: 7.8, sources: [],
}

type Handler = (params: URLSearchParams) => unknown
async function serve(t: TestContext, overrides: Record<string, Handler> = {}) {
  const calls: string[] = []
  const handlers: Record<string, Handler> = {
    regions: () => [
      { country: 'US', name: 'USA', plan_enabled: true },
      { country: 'GB', name: 'UK', plan_enabled: false },
    ],
    sources: () => sources,
    genres: () => [{ id: 7, name: 'Drama' }],
    search: (params) => ({ title_results: params.get('search_field') === 'name' ? [show, movie] : [show] }),
    'autocomplete-search': () => ({ results: [
      { ...show, result_type: 'title', name: 'Example', year: 2008 },
      { result_type: 'person', name: 'Example' },
    ] }),
    'list-titles': () => ({ titles: [show, movie], total_pages: 2 }),
    'title/42/details': () => series,
    'title/549/details': () => film,
    'title/42/cast-crew': () => [
      { type: 'Crew', full_name: 'Director' },
      { type: 'Cast', full_name: 'Actor', person_id: 18, order: 1 },
    ],
    'title/42/seasons': () => [{ number: 1, air_date: '2025-01-01', episode_count: 12 }],
    'title/549/cast-crew': () => [],
    'person/18': () => ({ id: 18, full_name: 'Actor' }),
    ...overrides,
  }
  const provider = createWatchmode('private-token', async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://api.watchmode.com')
    assert.equal(new Headers(init?.headers).get('X-API-Key'), 'private-token')
    assert.equal(init?.redirect, 'error')
    assert.ok(!url.href.includes('private-token'))
    const path = url.pathname.slice('/v1/'.length, -1)
    calls.push(path + url.search)
    assert.ok(handlers[path], path)
    const data = handlers[path](url.searchParams)
    return data instanceof Response ? data : Response.json(data)
  })
  const server = express().use('/api', api(provider)).listen(0, '127.0.0.1')
  t.after(() => { server.close() })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  async function call(path: string, status = 200, body?: object) {
    const response = await fetch(base + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Teleboom': 'tv' },
      body: JSON.stringify(body),
    })
    const result = await response.json()
    assert.equal(response.status, status, path + ' ' + JSON.stringify(result))
    assert.ok(!JSON.stringify(result).includes('private-token'))
    return result
  }
  return { calls, call }
}

test('Watchmode requires explicit selection and a server key, even with TMDB configured', () => {
  const env = { WATCHMODE_API_KEY: 'private-token', TMDB_API_KEY: 'tmdb-key' }
  assert.equal(createCatalogProvider(env).source.name, 'TMDB')
  assert.equal(createCatalogProvider({ WATCHMODE_API_KEY: 'key' }).sample, true)
  const selected = createCatalogProvider({ ...env, CATALOG_PROVIDER: 'watchmode' })
  assert.equal(selected.source.name, 'Watchmode')
  assert.equal(selected.sample, false)
  assert.throws(() => createCatalogProvider({ CATALOG_PROVIDER: 'watchmode', TMDB_API_KEY: 'key' }), /WATCHMODE_API_KEY/)
  assert.throws(() => createCatalogProvider({ CATALOG_PROVIDER: 'typo' }), /CATALOG_PROVIDER/)
})

test('search and autocomplete publish stable IDs and share cached data across preferences', async (t) => {
  const { call, calls } = await serve(t)
  const config = await call('config')
  assert.deepEqual(config.regions, [{ code: 'US', name: 'USA' }])
  assert.equal(config.source.availability, 'Watchmode')
  assert.equal(config.sample, false)
  const suggested = await call('suggestions?query=Ex')
  assert.equal(suggested.length, 1)
  assert.equal(suggested[0].id, 549)
  assert.equal(calls.length, 2)
  const { items, more } = await call('catalog?query=Example&subscriptions=netflix')
  assert.equal(more, false)
  assert.equal(items[0].id, 549)
  assert.equal(items[1].id, movieId)
  assert.equal(items[0].poster, 'https://example.org/image.jpg')
  assert.deepEqual(items[0].offers.map((o: { kind: string }) => o.kind),
    ['included', 'flatrate', 'flatrate', 'flatrate', 'rent', 'buy'])
  assert.equal(items[0].offers[1].service, null)
  assert.equal(items[0].offers[2].service, null)
  const second = await call('catalog?query=Example&includeFree=true')
  assert.equal(second.items[0].offers[0].kind, 'ads')
  assert.equal(second.items[0].offers[1].kind, 'flatrate')
  assert.equal(calls.filter((path) => path.startsWith('search?')).length, 1)
  assert.equal(calls.filter((path) => path.includes('/details')).length, 2)
  assert.deepEqual(await call('similar/tv/549').then((rows) => rows.map((r: { id: number }) => r.id)), [movieId])
  assert.equal(await call('imdb/tv/549'), null)
})

test('cold-start watchlists validate external IDs and retain regional playback in both clients', async (t) => {
  const { call, calls } = await serve(t)
  const details = await call('title/tv/549')
  assert.equal(calls[0], 'search?search_field=tmdb_tv_id&search_value=549')
  assert.ok(calls.includes('title/42/details?append_to_response=sources&regions=US'))
  assert.equal(details.id, 549)
  assert.equal(details.contentRating, 'TV-14')
  assert.equal(details.trailer, 'abcdef12345')
  assert.equal(details.seasons, 1)
  assert.equal(details.episodes, 12)
  assert.deepEqual(details.cast, [{ name: 'Actor', id: 18 }])
  assert.deepEqual(await call('person/18'), { name: 'Actor' })
  assert.equal((await call('title/movie/' + movieId)).title, 'Another')
  assert.deepEqual(await call('watch/tv/549'), { netflix: { url: 'https://www.netflix.com/title/12345678' } })
  assert.ok((await call('watch/tv/549?includeFree=true')).tubi)
  assert.deepEqual(await call('netflix/tv/549?region=CA'), { netflixId: '87654321' })
  for (const [region, netflixId] of [['US', '12345678'], ['CA', '87654321']])
    assert.deepEqual(await call('lg/resolve', 200, { type: 'tv', id: 549, region }), { netflixId })
  assert.equal(calls.filter((path) => path.startsWith('title/42/details')).length, 2)
})

test('browse maps filters, subscription IDs, returning series, and pagination', async (t) => {
  const { call, calls } = await serve(t)
  const results = await call('catalog?type=tv&genre=drama&subscriptions=netflix&free=true&collection=mine&minYear=2024&minRating=8')
  assert.equal(results.items.length, 1)
  assert.equal(results.items[0].latestSeasonDate, '2025-01-01')
  assert.equal(results.more, true)
  const params = new URLSearchParams(calls.find((p) => p.startsWith('list-titles?'))!.split('?')[1])
  assert.equal(params.get('genres'), '7')
  assert.equal(params.get('source_ids'), '203')
  assert.equal(params.get('user_rating_low'), '8')
  assert.equal(params.get('release_date_start'), null)
  assert.equal(params.get('types'), 'tv_series,tv_miniseries')
  assert.deepEqual(await call('catalog?page=2&type=movie&maxRuntime=90'), { items: [], more: false })
  assert.deepEqual(await call('catalog?free=true&collection=mine'), { items: [], more: false })
})

test('award paging resolves only selected legacy nominees and preserves award years', async (t) => {
  const [first] = nominees('oscars', 0, 'movie')
  const ref = parseTitleKey(first[0])!
  const mapped = { ...film, tmdb_type: 'movie', tmdb_id: ref.id }
  const { call, calls } = await serve(t, {
    search: (params) => ({ title_results: Number(params.get('search_value')) === ref.id ? [mapped] : [] }),
    'title/549/details': () => mapped,
  })
  const results = await call('catalog?award=oscars&type=movie')
  assert.equal(results.items.length, 1)
  assert.equal(results.items[0].id, ref.id)
  assert.equal(results.items[0].award.year, first[1])
  assert.equal(calls.filter((path) => path.startsWith('search?')).length, 8)
})

test('upcoming releases match the selected region and only direct plans are marked mine', async (t) => {
  const event = { id: 42, region: 'US', release_date: '2099-01-01', type: 'streaming_tv_season_release', provider_id: 203 }
  const { call } = await serve(t, {
    'title-release-dates': () => [event, event, { ...event, region: 'CA', id: 549 }, { ...event, provider_id: 2, id: 549 }],
  })
  const list = await call('coming-soon?subscriptions=netflix')
  assert.equal(list[0].upcoming.length, 1)
  assert.equal(list[0].upcoming[0].mine, true)
  assert.equal(list[1].upcoming[0].mine, false)
})

test('missing, ambiguous, and mismatched IDs cannot trigger playback', async (t) => {
  const { calls, call } = await serve(t, {
    search: () => ({ title_results: [show, { ...show, id: 81 }] }),
    'title/42/details': () => ({ ...series, id: 99 }),
  })
  await call('watch/tv/549', 404)
  await call('title/movie/549', 404)
  assert.deepEqual(await call('netflix/tv/549'), { netflixId: null })
  assert.ok(calls.every((p) => p.startsWith('search?')))
  await call('catalog?type=tv', 502)
  await call('watch/tv/549', 502)
})

test('missing cast and season feeds leave verified offers usable', async (t) => {
  const { call } = await serve(t, {
    'title/42/cast-crew': () => new Response('private-token', { status: 503 }),
    'title/42/seasons': () => new Response(null, { status: 404 }),
  })
  const data = await call('title/tv/549?subscriptions=netflix')
  assert.deepEqual(data.cast, [])
  assert.equal(data.seasons, undefined)
  assert.equal(data.offers[0].kind, 'included')
  assert.equal(data.offers[0].service, 'netflix')
})

test('the client coalesces requests, retries failures and backs off without leaking errors', async () => {
  let count = 0
  const get = watchmodeClient('secret', async () => {
    count++
    if (count === 1) return new Response('secret', { status: 401 })
    if (count === 2) return Response.json([{ id: 1 }])
    return new Response('secret', { status: 429, headers: { 'Retry-After': '30' } })
  })
  await assert.rejects(get('regions'), { status: 502, message: /^Watchmode denied access\.[^]*region\.$/ })
  await Promise.all([get('regions'), get('regions')])
  assert.equal(count, 2)
  await assert.rejects(get('sources'), { status: 429 })
  await assert.rejects(get('genres'), { status: 429 })
  assert.equal(count, 3)
})
