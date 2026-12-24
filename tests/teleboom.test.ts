import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import express from 'express'
import { api } from '../server/api.ts'
import { createTmdb, convert, type Query } from '../server/tmdb.ts'
import { key, isFree, freeFirst, merge, posterTag, type Kind, type Results } from '../src/catalog.ts'
import sample from '../server/sample.json' with { type: 'json' }

import { defaults, offersFor, preferences, services } from '../src/services.ts'
const optional = { ...defaults, includeFree: true }
const query: Query = {
  prefs: optional,
  collection: 'all',
  type: 'all',
  query: 'night',
  page: 1,
  region: 'US',
  free: false,
}
const free = { provider_name: 'Library' }
const ads = { provider_name: 'Ad supported' }
const subscription = { provider_name: 'Subscription with ads' }
const link = 'https://www.themoviedb.org/tv/1/watch?locale=US'
const listing = {
  results: {
    US: {
      link,
      flatrate: [subscription],
      ads: [ads],
      free: [free],
      buy: [subscription],
      rent: [subscription],
    },
  },
}

test('poster badges show Rent only when there is no streaming option', () => {
  const tag = (...kinds: Kind[]) => posterTag({ offers: kinds.map((kind) => ({ kind, name: 'Test' })) })
  assert.equal(tag('rent'), 'rent')
  assert.equal(tag('buy', 'rent'), 'rent')
  assert.equal(tag('rent', 'included'), undefined)
  assert.equal(tag('included'), undefined)
  assert.equal(tag('flatrate', 'rent'), undefined)
  assert.equal(tag('rent', 'free'), 'free')
  assert.equal(tag('ads', 'rent'), 'ads')
  assert.equal(tag('buy'), undefined)
  assert.equal(tag(), undefined)
})

test('offers order, region isolation and unavailable state', () => {
  const tv = convert({ id: 1, name: 'Test' }, 'tv', 'US', listing, optional)
  assert.equal(tv.title, 'Test')
  assert.equal(tv.link, link)
  assert.deepEqual(
    tv.offers.map((o) => o.kind),
    ['free', 'ads', 'flatrate', 'rent', 'buy'],
  )
  assert.equal(isFree(tv), true)
  const empty = convert({ id: 1 }, 'tv', 'CA', listing)
  assert.equal(empty.offers.length, 0)
  assert.equal(empty.unavailable, false)
  assert.equal(convert({ id: 1 }, 'tv', 'US').unavailable, true)
})

test('free titles in later pages rise above subscriptions, movie and TV IDs are distinct', () => {
  const movie = convert({ id: 1 }, 'movie', 'US', {
    results: { US: { link, flatrate: [subscription] } },
  })
  const tv = convert({ id: 1 }, 'tv', 'US', listing, optional)
  assert.equal(isFree(movie), false)
  assert.deepEqual(freeFirst(merge([movie], [movie, tv])).map(key), ['tv/1', 'movie/1'])
})

test('autocomplete ranks exact titles, prefixes and word matches by popularity without provider lookups', async () => {
  const calls: string[] = []
  const client = createTmdb('example', undefined, async (url) => {
    calls.push(new URL(String(url)).pathname)
    return Response.json({
      results: [
        { id: 1, media_type: 'person', name: 'Night' },
        { id: 2, media_type: 'movie', title: 'Night', adult: true },
        { id: 3, media_type: 'movie', title: 'Midnight', popularity: 200 },
        { id: 4, media_type: 'tv', name: 'The Night Manager', popularity: 120 },
        { id: 5, media_type: 'movie', title: 'Night School', popularity: 12 },
        { id: 6, media_type: 'tv', name: 'Night Watch', popularity: 90 },
        { id: 6, media_type: 'tv', name: 'Night Watch', popularity: 90 },
        { id: 6, media_type: 'movie', title: 'NIGHT!', popularity: 1 },
        { id: 7, media_type: 'movie', title: 'Night', popularity: 8 },
      ],
      total_pages: 1,
    })
  })
  const matches = await client.suggestions('night', 'US', defaults, false)
  assert.deepEqual(matches.map(key), ['movie/7', 'tv/6', 'movie/5', 'movie/6', 'tv/4'])
  assert.deepEqual(calls, ['/3/search/multi'])
})

test('autocomplete checks subscriptions by region and continues past ineligible titles', async () => {
  let calls = 0
  const client = createTmdb('example', undefined, async (url) => {
    calls++
    const path = new URL(String(url)).pathname
    if (path.includes('/search/'))
      return Response.json({
        results: Array.from({ length: 6 }, (_, id) => ({
          id: id + 1,
          media_type: 'movie',
          title: 'Night ' + id,
        })),
        total_pages: 1,
      })
    const netflix = { provider_id: 8, provider_name: 'Netflix' }
    return Response.json({
      results: {
        US: {
          link,
          free: [free],
          rent: [netflix],
          flatrate: path.includes('/6/') ? [netflix] : [subscription],
        },
        CA: { link, flatrate: [netflix] },
      },
    })
  })
  const prefs = { subscriptions: ['netflix'], includeFree: true }
  assert.deepEqual(await client.suggestions('night', 'US', defaults, true), [])
  assert.equal(calls, 0)
  assert.deepEqual((await client.suggestions('night', 'US', prefs, true)).map(key), ['movie/6'])
  assert.equal((await client.suggestions('night', 'CA', prefs, true)).length, 5)
  assert.equal(calls, 7)
})

test('cancelled suggestions skip provider lookups and failures do not look like no matches', async () => {
  let attempts = 0
  const client = createTmdb('example', undefined, async (url) => {
    if (String(url).includes('/search/'))
      return Response.json({ results: [{ id: 1, media_type: 'tv', name: 'Night' }], total_pages: 1 })
    attempts++
    return new Response(null, { status: 503 })
  })
  const prefs = { subscriptions: ['netflix'], includeFree: false }
  await client.suggestions('night', 'US', prefs, true, () => true)
  assert.equal(attempts, 0)
  await assert.rejects(client.suggestions('night', 'US', prefs, true), /verify subscriptions/)
  assert.equal(attempts, 1)
})

test('live search uses TMDB, excludes people, caches requests and merges credits', async () => {
  const calls: string[] = []
  const client = createTmdb('example', undefined, async (url, options) => {
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer example')
    const u = new URL(String(url))
    assert.equal(u.hostname, 'api.themoviedb.org')
    calls.push(u.pathname)
    if (u.pathname === '/3/search/multi') {
      assert.equal(u.searchParams.get('query'), 'night')
      return Response.json({
        results: [
          { id: 2, media_type: 'person' },
          { id: 4, media_type: 'movie', title: 'Night' },
          { id: 1, media_type: 'tv', name: 'Night Show' },
          { id: 5, media_type: 'tv', adult: true },
        ],
        total_pages: 2,
      })
    }
    if (u.pathname === '/3/movie/4/watch/providers')
      return Response.json({ results: { US: { link, flatrate: [subscription] } } })
    if (u.pathname === '/3/tv/1/watch/providers') return Response.json(listing)
    assert.equal(u.pathname, '/3/tv/1')
    assert.equal(u.searchParams.get('append_to_response'), 'credits')
    return Response.json({
      id: 1,
      name: 'Night Show',
      genres: [{ name: 'Mystery' }],
      credits: { cast: [{ name: 'Test Actor' }] },
      number_of_seasons: 2,
    })
  })
  const results = await client.catalog(query)
  assert.deepEqual(results.items.map(key), ['tv/1', 'movie/4'])
  assert.equal(results.more, true)
  assert.deepEqual((await client.catalog({ ...query, free: true })).items.map(key), ['tv/1'])
  const show = await client.details('tv', 1, 'US', optional)
  assert.deepEqual(show.cast, ['Test Actor'])
  assert.equal(show.seasons, 2)
  assert.equal(show.offers.length, 5)
  assert.equal(calls.length, 4)
})

test('My Subscriptions search requires a selected plan even with free services enabled', async () => {
  const client = createTmdb('example', undefined, async (url) => {
    const path = new URL(String(url)).pathname
    if (path === '/3/search/multi')
      return Response.json({
        results: [1, 2, 3, 4].map((id) => ({ id, media_type: 'movie' })),
        total_pages: 1,
      })
    const offers: Record<string, object> = {
      '/3/movie/1/watch/providers': { free: [free] },
      '/3/movie/2/watch/providers': { ads: [ads], flatrate: [subscription] },
      '/3/movie/3/watch/providers': { rent: [subscription], buy: [subscription] },
      '/3/movie/4/watch/providers': {
        flatrate: [{ provider_id: 8, provider_name: 'Netflix' }],
        free: [free],
      },
    }
    return Response.json({ results: { US: { link, ...offers[path] } } })
  })
  const mine: Query = {
    ...query,
    free: true,
    collection: 'mine',
    prefs: { subscriptions: ['netflix'], includeFree: true },
  }
  assert.deepEqual((await client.catalog(mine)).items.map(key), ['movie/4'])
  assert.deepEqual((await client.catalog({ ...mine, prefs: optional })).items, [])
})

test('free discovery requests the selected region for each medium and checks actual providers', async () => {
  const client = createTmdb(undefined, 'example', async (url) => {
    const u = new URL(String(url))
    assert.equal(u.searchParams.get('api_key'), 'example')
    if (u.pathname.startsWith('/3/discover/')) {
      assert.equal(u.searchParams.get('with_watch_monetization_types'), 'free|ads')
      assert.equal(u.searchParams.get('watch_region'), 'CA')
      return Response.json({ results: [{ id: 1 }], total_pages: 1 })
    }
    return Response.json({ results: { CA: { link, ads: u.pathname.includes('/tv/') ? [ads] : [] } } })
  })
  const results = await client.catalog({ ...query, region: 'CA', query: '', free: true })
  assert.deepEqual(results.items.map(key), ['tv/1'])
})

test('invalid credential errors are sanitized and failed requests can retry', async () => {
  let count = 0
  const client = createTmdb('sample-secret', undefined, async () =>
    ++count === 1
      ? new Response('sample-secret', { status: 401 })
      : Response.json({ results: [], total_pages: 0 }),
  )
  await assert.rejects(client.catalog(query), /rejected the server credential/)
  assert.equal((await client.catalog(query)).items.length, 0)
})

test('sample API supports search, filtering, pagination, detail pages and input validation', async (t) => {
  const server = express().use('/api', api()).listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const call = (path: string) => fetch('http://127.0.0.1:' + address.port + '/api/' + path)
  assert.equal((await (await call('config')).json()).sample, true)
  const suggest = async (params: string): Promise<Results['items']> =>
    (await call('suggestions?' + params)).json()
  assert.deepEqual(
    (await suggest('query=Dune')).map((t) => t.title),
    ['Dune', 'Dune: Part Two'],
  )
  assert.deepEqual(
    (await suggest('query=the&mineOnly=true&subscriptions=netflix')).map((t) => t.title),
    ['The Walking Dead', 'Grave of the Fireflies'],
  )
  assert.deepEqual(await suggest('query=d'), [])
  assert.equal((await call('suggestions?query=' + 'x'.repeat(151))).status, 400)
  const catalog = async (params: string): Promise<Results> => (await call('catalog?' + params)).json()
  const all = merge((await catalog('')).items, (await catalog('page=2')).items)
  assert.equal(all.length, 34)
  assert.equal((await catalog('free=true')).items.length, 0)
  assert.ok(all.every((t) => !isFree(t)))
  const mine = (await catalog('free=true&subscriptions=netflix')).items
  assert.ok(
    mine.length && mine.every((t) => t.offers[0].kind === 'included' && t.offers[0].name === 'Netflix'),
  )
  const mixed = await (await call('title/movie/141?subscriptions=prime')).json()
  assert.equal(mixed.offers[0].kind, 'included')
  assert.ok(mixed.offers.some((o: { kind: string }) => o.kind === 'flatrate'))
  assert.ok(!mixed.offers.some((o: { name: string }) => o.name === 'Kanopy'))
  const publicOnly = await catalog('free=true&collection=public&subscriptions=netflix&includeFree=true')
  assert.ok(
    publicOnly.items.length &&
      publicOnly.items.every((t) => t.offers.some((o) => ['ads', 'free'].includes(o.kind))),
  )
  const results = (await catalog('query=the&includeFree=true')).items
  assert.ok(isFree(results[0]) && !isFree(results.at(-1)!))
  assert.ok((await catalog('query=the&free=true&includeFree=true')).items.every(isFree))
  assert.equal((await catalog('query=Dune&type=tv')).items.length, 0)
  assert.equal((await catalog('query=DUne&type=movie')).items.length, 2)
  assert.equal((await (await call('title/movie/141?includeFree=true')).json()).offers[0].kind, 'free')
  for (const path of [
    'catalog?region=CA',
    'catalog?type=people',
    'catalog?page=-2',
    'title/movie/abc',
  ]) {
    assert.equal((await call(path)).status, 400)
  }
})

test('sample artwork and provider icons exist locally', () => {
  for (const t of sample) {
    assert.ok(t.overview && t.year && t.title && t.cast.length)
    assert.ok(t.link.startsWith('https://www.themoviedb.org/'))
    for (const path of [t.poster, t.backdrop, ...t.offers.map((o) => o.logo)])
      assert.ok(existsSync('public' + path), path)
  }
})

test('each subscription matches only its direct TMDB tiers and respects the offer type', () => {
  for (const service of services) {
    const prefs = { subscriptions: [service.key], includeFree: false }
    const flat = { kind: 'flatrate' as const, name: service.name }
    assert.deepEqual(offersFor([flat], defaults), [flat])
    assert.equal(offersFor([flat], prefs)[0].kind, 'included')
    const tiers = service.ids.map((providerId) => ({ ...flat, name: 'Regional name', providerId }))
    const included = offersFor(tiers, prefs)
    assert.equal(included.length, 1)
    assert.equal(included[0].name, service.name)
    for (const kind of ['rent', 'buy'] as const) {
      assert.equal(offersFor([{ ...tiers[0], kind }], prefs)[0].kind, kind)
    }
  }
  const all = { subscriptions: services.map((s) => s.key), includeFree: false }
  const other = [
    'YouTube Premium',
    'YouTube',
    'HBO Max Amazon Channel',
    'Starz Amazon Channel',
    'Amazon Video',
    'DisneyNOW',
  ].map((name) => ({ kind: 'flatrate' as const, name }))
  assert.deepEqual(offersFor(other, all), other)
  assert.deepEqual(preferences({ subscriptions: ['prime', 'prime', 'unrecognised'] }), {
    subscriptions: ['prime'],
    includeFree: false,
  })
})
test('mixed offers respect opt-in and never change the cached TMDB result', () => {
  const data = {
    results: {
      US: {
        link,
        free: [{ provider_name: 'Kanopy' }],
        ads: [ads],
        flatrate: [
          { provider_id: 1899, provider_name: 'HBO Max' },
          { provider_id: 8, provider_name: 'Netflix' },
          { provider_id: 1796, provider_name: 'Netflix Standard with Ads' },
        ],
        rent: [subscription],
      },
    },
  }
  const selected = { subscriptions: ['netflix'], includeFree: true }
  const details = convert({ id: 91 }, 'tv', 'US', data, selected)
  assert.deepEqual(
    details.offers.map((o) => o.kind),
    ['included', 'free', 'ads', 'flatrate', 'rent'],
  )
  assert.equal(details.offers[3].name, 'HBO Max')
  const hidden = convert({ id: 91 }, 'tv', 'US', data)
  assert.deepEqual(
    hidden.offers.map((o) => o.kind),
    ['flatrate', 'flatrate', 'flatrate', 'rent'],
  )
  assert.equal(isFree(hidden), false)
  assert.equal(isFree(details), true)
})
test('discover uses selected provider IDs and merges optional public listings without duplicates', async () => {
  const client = createTmdb('test', undefined, async (url) => {
    const u = new URL(String(url))
    if (u.pathname.includes('/discover/')) {
      const isPlan = u.searchParams.get('with_watch_monetization_types') === 'flatrate'
      if (isPlan) assert.equal(u.searchParams.get('with_watch_providers'), '2528')
      else assert.equal(u.searchParams.get('with_watch_providers'), null)
      return Response.json({
        results: isPlan ? [{ id: 1 }, { id: 2 }] : [{ id: 1 }, { id: 3 }],
        total_pages: 1,
      })
    }
    const offer = u.pathname.includes('/1/')
      ? { flatrate: [{ provider_id: 2528, provider_name: 'YouTube TV' }], ads: [ads] }
      : u.pathname.includes('/2/')
        ? { flatrate: [subscription] }
        : { free: [free] }
    return Response.json({ results: { US: { link, ...offer } } })
  })
  const q: Query = {
    ...query,
    type: 'tv',
    query: '',
    free: true,
    prefs: { subscriptions: ['youtube-tv'], includeFree: true },
  }
  assert.deepEqual((await client.catalog(q)).items.map(key), ['tv/1', 'tv/3'])
  assert.deepEqual((await client.catalog({ ...q, collection: 'mine' })).items.map(key), ['tv/1'])
  assert.deepEqual((await client.catalog({ ...q, prefs: defaults })).items, [])
})
