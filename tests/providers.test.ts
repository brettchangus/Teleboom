import assert from 'node:assert/strict'
import { once } from 'node:events'
import test, { type TestContext } from 'node:test'
import { gzipSync } from 'node:zlib'
import express from 'express'
import { api } from '../server/api.ts'
import { ApiError } from '../server/apiError.ts'
import type { CatalogProvider } from '../server/catalogProvider.ts'
import { createCatalogProvider } from '../server/providers.ts'
import { convert, createTmdb } from '../server/tmdb.ts'
import { watchRegion, type Details } from '../src/catalog.ts'
import { offersFor, serviceCount, watchProvider } from '../src/services.ts'

async function serve(t: TestContext, provider: CatalogProvider) {
  const server = express().use('/api', api(provider, { localTV: false })).listen(0, '127.0.0.1')
  t.after(() => { server.close() })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return async (path: string, status = 200) => {
    const response = await fetch('http://127.0.0.1:' + address.port + '/api/' + path)
    assert.equal(response.status, status, path)
    return response.json()
  }
}

test('all servers select sample only when neither TMDB credential is configured', () => {
  assert.equal(createCatalogProvider({}).sample, true)
  assert.equal(createCatalogProvider({ TMDB_READ_TOKEN: ' ', TMDB_API_KEY: '' }).sample, true)
  for (const env of [{ TMDB_READ_TOKEN: 'token' }, { TMDB_API_KEY: 'key' }]) {
    const provider = createCatalogProvider(env)
    assert.equal(provider.sample, false)
    assert.equal(provider.source.name, 'TMDB')
  }
})

test('a different catalog controls all title routes, including IDs also used by TMDB', async (t) => {
  const title: Details = {
    type: 'tv', id: 549, title: 'Example', overview: '', link: 'https://example.org/title',
    cast: [], genres: [], offers: [],
  }
  const prefs = { includeFree: true, subscriptions: ['prime'] }
  const regions = [{ code: 'CA', name: 'Canada' }]
  const source = {
    name: 'Example',
    availability: 'Listings',
    url: 'https://example.org',
    availabilityUrl: 'https://example.org/listings',
    notice: 'Example notice',
    credits: [{ text: 'Example credit' }],
  }
  const call = await serve(t, {
    source,
    sample: false,
    regions: async () => regions,
    async catalog(options) {
      assert.equal(options.genre, 'drama')
      assert.equal(options.region, 'CA')
      assert.deepEqual(options.prefs, prefs)
      return { items: [title], more: true }
    },
    async suggestions(query, region, selected) {
      assert.deepEqual([query, region, selected], ['Ex', 'CA', prefs])
      return [title]
    },
    async details(type, id, region, selected) {
      assert.deepEqual([type, id, region, selected], ['tv', 549, 'CA', prefs])
      return title
    },
    async similar(type, id, region, selected) {
      assert.deepEqual([type, id, region, selected], ['tv', 549, 'CA', prefs])
      return [title]
    },
    async comingSoon(selected, region) {
      assert.deepEqual([selected, region], [prefs, 'CA'])
      return [title]
    },
    async personName(id) {
      if (id === 2) throw new ApiError(404, 'Missing person.')
      if (id === 3) throw new Error('private upstream failure')
      return { name: 'Actor ' + id }
    },
    async watchLinks(type, id, region, includeFree) {
      assert.deepEqual([type, id, region], ['tv', 549, 'CA'])
      return includeFree ? { tubi: { url: 'https://tubitv.com/series/123' } } : {}
    },
    netflixId: async () => undefined,
  })
  const params = '?region=CA&includeFree=true&subscriptions=prime'
  assert.deepEqual(await call('config'), { sample: false, source, regions, localTV: false })
  assert.deepEqual(await call('catalog' + params + '&genre=drama'), { items: [title], more: true })
  assert.deepEqual(await call('suggestions' + params + '&query=Ex'), [title])
  assert.deepEqual(await call('title/tv/549' + params), title)
  assert.deepEqual(await call('similar/tv/549' + params), [title])
  assert.deepEqual(await call('coming-soon' + params), [title])
  assert.deepEqual(await call('person/1'), { name: 'Actor 1' })
  assert.deepEqual(await call('person/2', 404), { error: 'Missing person.' })
  assert.deepEqual(await call('person/3', 502), {
    error: 'Could not reach Example. Check your connection and try again.',
  })
  assert.equal(await call('imdb/tv/549'), null)
  assert.deepEqual(await call('netflix/tv/549'), { netflixId: null })
  assert.equal((await call('watch/tv/549' + params)).tubi.url, 'https://tubitv.com/series/123')
  assert.deepEqual(await call('watch/tv/549?region=CA'), {})
})

test('live TMDB keeps its regional offers and verified playback overrides', async (t) => {
  const provider = createTmdb('test', undefined, async (input) => {
    const url = new URL(String(input))
    if (url.hostname === 'datasets.imdbws.com') {
      return new Response(gzipSync('tconst\taverageRating\tnumVotes\ntt0098844\t7.8\t12345\n'))
    }
    const path = url.pathname
    if (url.searchParams.get('append_to_response') === 'external_ids')
      return Response.json({ external_ids: { imdb_id: 'tt0098844' } })
    if (path === '/3/tv/549') return Response.json({ id: 549, name: 'Law & Order', genres: [] })
    assert.equal(path, '/3/tv/549/watch/providers')
    const flatrate = [{ provider_id: 8, provider_name: 'Local name' }]
    return Response.json({ results: { US: { flatrate } } })
  })
  const call = await serve(t, provider)
  const details = await call('title/tv/549?subscriptions=netflix')
  assert.equal((await call('imdb/tv/549')).rating, 7.8)
  assert.equal(details.offers[0].kind, 'included')
  assert.equal(details.offers[0].service, 'netflix')
  assert.equal((await call('watch/tv/549')).netflix.url, 'https://www.netflix.com/title/70155607')
  assert.deepEqual(await call('watch/tv/549?region=CA'), {})
  assert.deepEqual(await call('netflix/tv/549'), { netflixId: '70155607' })
  assert.deepEqual(await call('coming-soon?region=CA'), [])
})

test('subscription matching uses normalized plan keys and rejects misleading names', () => {
  const prefs = { includeFree: false, subscriptions: ['netflix'] }
  const flatrate = [{ provider_id: 999999, provider_name: 'Netflix' }]
  const data = { results: { US: { link: '', flatrate } } }
  const [unknown] = convert({ id: 1 }, 'tv', 'US', data, prefs).offers
  assert.equal(unknown.kind, 'flatrate')
  assert.equal(watchProvider(unknown), undefined)
  const [other] = offersFor([{ ...unknown, providerId: 8, service: 'prime' }], prefs)
  assert.equal(other.kind, 'flatrate')
  assert.equal(watchProvider(other), 'prime')
})

test('free and ad-supported playback only falls back to names when a key is omitted', () => {
  for (const kind of ['free', 'ads'] as const) {
    assert.equal(watchProvider({ kind, service: 'tubi', name: 'Tubi US' }), 'tubi')
    assert.equal(watchProvider({ kind, service: 'pluto', name: 'Tubi TV' }), 'pluto')
    assert.equal(watchProvider({ kind, service: null, name: 'Tubi' }), undefined)
    assert.equal(watchProvider({ kind, service: 'unknown', name: 'Kanopy' }), undefined)
    assert.equal(watchProvider({ kind, name: 'Pluto TV' }), 'pluto')
  }
})

test('TMDB maps free service IDs separately from paid plans and ignores lookalikes', () => {
  const free = [{ provider_id: 191, provider_name: 'Library' }]
  const ads = [
    { provider_id: 73, provider_name: 'Tubi US' },
    { provider_id: 300, provider_name: 'Regional name' },
    { provider_id: 999999, provider_name: 'Tubi TV' },
    { provider_id: 8, provider_name: 'Kanopy' },
  ]
  const data = { results: { US: { link: '', free, ads } } }
  const { offers } = convert({ id: 1 }, 'movie', 'US', data, { subscriptions: [], includeFree: true })
  assert.deepEqual(offers.map(watchProvider), ['kanopy', 'tubi', 'pluto', undefined, undefined])
  assert.deepEqual(convert({ id: 1 }, 'movie', 'US', data).offers, [])
})

test('service counts prefer keys and still group name-only tiers and add-ons', () => {
  assert.equal(serviceCount([
    { kind: 'flatrate', name: 'Regional name', service: 'prime' },
    { kind: 'flatrate', name: 'Amazon Prime', service: 'prime' },
    { kind: 'flatrate', name: 'Prime Video' },
    { kind: 'flatrate', name: 'Regional name', service: 'hbo' },
    { kind: 'flatrate', name: 'HBO Max Amazon Channel', service: null },
    { kind: 'ads', name: 'Regional name', service: 'pluto' },
    { kind: 'free', name: 'Pluto TV' },
  ]), 3)
})

test('watch region prefers a supported selection, then US, then the first listed region', () => {
  const ca = { code: 'CA', name: 'Canada' }
  const us = { code: 'US', name: 'United States' }
  const uk = { code: 'GB', name: 'United Kingdom' }
  assert.equal(watchRegion([us, ca], 'CA'), 'CA')
  assert.equal(watchRegion([ca, us], 'GB'), 'US')
  assert.equal(watchRegion([ca, uk], 'US'), 'CA')
})

test('a catalog without watch regions returns a retryable configuration error', async (t) => {
  const call = await serve(t, { ...createCatalogProvider({}), regions: async () => [] })
  assert.match((await call('config', 502)).error, /No watch regions/)
})

test('the bundled and live catalogs publish the same TMDB credits', async (t) => {
  const sample = await serve(t, createCatalogProvider({}))
  const { source } = await sample('config')
  assert.deepEqual(source, createCatalogProvider({ TMDB_API_KEY: 'test' }).source)
  assert.equal(source.logo, '/tmdb.svg')
  assert.equal(source.availabilityUrl, 'https://www.justwatch.com')
  assert.ok(source.notice)
  assert.match(source.notice, /not endorsed or certified by TMDB/)
  assert.equal(source.credits?.[0]?.url, 'https://www.imdb.com')
})
