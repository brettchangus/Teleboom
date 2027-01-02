import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import express from 'express'
import { api } from '../server/api.ts'
import { createTmdb, convert, tmdbPlans } from '../server/tmdb.ts'
import type { Query } from '../server/catalogProvider.ts'
import {
  key,
  isFree,
  freeFirst,
  merge,
  offerGroups,
  posterTag,
  rankTitles,
  searchOrder,
  type Kind,
  type Title,
  type Results,
  type Sort,
} from '../src/catalog.ts'
import sample from '../server/sample.json' with { type: 'json' }

import {
  defaults,
  initialPreferences,
  offersFor,
  preferences,
  serviceCount,
  services,
} from '../src/services.ts'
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

test('theatre pills require a current regional cinema release and no home viewing options', async () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
  const release = (type: number, offset = -1) => ({ type, release_date: day(offset) + 'T00:00:00Z' })
  const dates: Record<number, ReturnType<typeof release>[]> = {
    1: [release(3), release(4, 14)],
    2: [release(2)],
    3: [release(3, 2)],
    4: [release(3, -120)],
    5: [release(1)],
    6: [release(3), release(4)],
  }
  const providers: Record<number, object> = {
    7: { rent: [subscription] },
    8: { free: [free] },
    9: { buy: [subscription] },
    10: { flatrate: [subscription] },
  }
  const lookups: number[] = []
  const client = createTmdb('test', undefined, async (url) => {
    const path = new URL(String(url)).pathname
    const id = Number(path.split('/')[3])
    if (path.endsWith('/search/multi'))
      return Response.json({
        results: Array.from({ length: 13 }, (_, i) => ({
          id: i + 1,
          media_type: i === 12 ? 'tv' : 'movie',
        })),
        total_pages: 1,
      })
    if (path.endsWith('/watch/providers'))
      return id === 11
        ? new Response(null, { status: 503 })
        : Response.json({ results: providers[id] ? { US: providers[id] } : {} })
    if (path.endsWith('/now_playing'))
      return Response.json({ dates: { minimum: day(-35), maximum: day(6) } })
    if (path.endsWith('/release_dates')) {
      lookups.push(id)
      if (id === 12) return new Response(null, { status: 503 })
      return Response.json({ results: [{ iso_3166_1: 'US', release_dates: dates[id] ?? [release(3)] }] })
    }
    return Response.json({ id, title: 'Test', genres: [] })
  })
  const { items } = await client.catalog({ ...query, prefs: defaults })
  assert.deepEqual(items.filter((item) => posterTag(item) === 'theatre').map(key), [
    'movie/1',
    'movie/2',
  ])
  assert.equal(posterTag(items.find((item) => item.id === 7)!), 'rent')
  assert.equal(items.find((item) => item.id === 11)?.unavailable, true)
  assert.equal((await client.details('movie', 1, 'US')).theatreOnly, true)
  assert.equal((await client.details('movie', 1, 'CA')).theatreOnly, false)
  assert.deepEqual(
    lookups.sort((a, b) => a - b),
    [1, 2, 3, 4, 5, 6, 12],
  )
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

test('search pins the most popular exact title, then shows free options first', () => {
  const title = (id: number, title: string, kind: Kind, popularity = 1): Title => ({
    ...convert({ id, title, popularity }, 'movie', 'US'),
    offers: [{ kind, name: 'Test' }],
  })
  const items = [
    title(1, 'The Matrix Reloaded', 'rent'),
    title(2, 'A Glitch in the Matrix', 'free'),
    title(3, 'The Matrix', 'ads', 1),
    title(4, 'The Matrix', 'rent', 90),
  ]
  const ids = (query: string) => searchOrder(items, query).map((t) => t.id)
  assert.deepEqual(ids('the matrix!'), [4, 2, 3, 1])
  assert.deepEqual(ids('matrix'), [2, 3, 1, 4])
  assert.deepEqual(ids('...'), [2, 3, 1, 4])
})

test('tiers and add-on channels count as one service', () => {
  const count = (...names: string[]) =>
    serviceCount(names.map((name) => ({ kind: 'flatrate' as const, name })))
  assert.equal(count('Netflix', 'Netflix Standard with Ads'), 1)
  assert.equal(count('HBO MAX', 'HBO Max Amazon Channel'), 1)
  assert.equal(count('Disney+', 'Disney Plus'), 1)
  assert.equal(count('Amazon Prime', 'Amazon Prime Video with Ads', 'Amazon Prime Video Free with Ads'), 1)
  assert.equal(
    count(
      'Paramount Plus Premium',
      'Paramount Plus Essential',
      'Paramount+ Roku Premium Channel',
      'Paramount Plus Apple TV channel',
    ),
    1,
  )
  assert.equal(count('Peacock Premium', 'Peacock Premium Plus'), 1)
  assert.equal(count('YouTube', 'YouTube TV', 'Apple TV', 'Apple TV Store', 'Amazon Video'), 5)
})

test('rent and buy merge into one list and mark stores that offer only one', () => {
  const offer = (kind: Kind, name: string) => ({ kind, name })
  const groups = offerGroups([
    offer('flatrate', 'Netflix'),
    offer('rent', 'Apple TV Store'),
    offer('rent', 'Plex'),
    offer('buy', 'Apple TV Store'),
    offer('buy', 'YouTube'),
  ])
  assert.deepEqual(
    groups.map((g) => [g.label, ...g.offers.map((o) => (o.name + ' ' + o.note).trim())]),
    [
      ['Subscription', 'Netflix'],
      ['Rent or buy', 'Apple TV Store', 'Plex Rent only', 'YouTube Buy only'],
    ],
  )
  assert.deepEqual(
    offerGroups([offer('buy', 'YouTube')]).map((g) => g.label),
    ['Buy'],
  )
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
  const matches = await client.suggestions('night', 'US')
  assert.deepEqual(matches.map(key), ['movie/7', 'tv/6', 'movie/5', 'movie/6', 'tv/4'])
  assert.deepEqual(calls, ['/3/search/multi'])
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
    assert.equal(u.searchParams.get('append_to_response'), 'credits,videos,content_ratings')
    return Response.json({
      id: 1,
      name: 'Night Show',
      genres: [{ name: 'Mystery' }],
      credits: { cast: [{ id: 7, name: 'Test Actor' }] },
      number_of_seasons: 2,
    })
  })
  const results = await client.catalog(query)
  assert.deepEqual(results.items.map(key), ['movie/4', 'tv/1'])
  assert.equal(results.more, true)
  assert.deepEqual((await client.catalog({ ...query, free: true })).items.map(key), ['tv/1'])
  const show = await client.details('tv', 1, 'US', optional)
  assert.deepEqual(show.cast, [{ id: 7, name: 'Test Actor' }])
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

test('multi-select applies either US certification, checks actual ratings and preserves region', async () => {
  const requests: URL[] = []
  const client = createTmdb('test', undefined, async (url) => {
    const u = new URL(String(url))
    requests.push(u)
    if (u.pathname.includes('/discover/'))
      return Response.json({
        results: [1, 2, 3, 4].map((id) => ({ id, vote_average: 8 })),
        total_pages: 1,
      })
    const id = Number(u.pathname.split('/')[3])
    if (u.pathname.endsWith('/watch/providers'))
      return Response.json({ results: { CA: { link, rent: [subscription] } } })
    if (u.pathname.endsWith('/release_dates'))
      return Response.json({
        results: [
          { iso_3166_1: 'CA', release_dates: [{ type: 3, certification: 'R' }] },
          {
            iso_3166_1: 'US',
            release_dates: [
              { type: 4, certification: 'PG' },
              { type: 3, certification: ['PG-13', 'R', 'G', 'NR'][id - 1] },
            ],
          },
        ],
      })
    return Response.json({
      results: [
        { iso_3166_1: 'CA', rating: 'TV-MA' },
        { iso_3166_1: 'US', rating: ['TV-14', 'TV-MA', 'TV-Y7-FV', ''][id - 1] },
      ],
    })
  })
  const filters = { ...query, query: '', region: 'CA', minRating: 8, contentRatings: ['r', 'pg13'] }
  const results = await client.catalog(filters)
  assert.deepEqual(
    results.items.map((t) => t.contentRating),
    ['PG-13', 'TV-14', 'R', 'TV-MA'],
  )
  assert.ok(results.items.every((t) => posterTag(t) === 'rent'))
  const discovery = requests.filter((u) => u.pathname.includes('/discover/'))
  assert.deepEqual(
    discovery.map((u) => u.searchParams.get('certification')),
    ['PG-13|R', 'TV-14|TV-MA'],
  )
  assert.ok(
    discovery.every(
      (u) =>
        u.searchParams.get('certification_country') === 'US' &&
        u.searchParams.get('watch_region') === 'CA',
    ),
  )
  assert.equal(requests.filter((u) => u.pathname.includes('/watch/providers')).length, 4)
  const kids = await client.catalog({ ...filters, contentRatings: ['kids'] })
  assert.deepEqual(kids.items.map(key), ['tv/3'])
})

test('search uses content groups only when selected and details include the US rating', async () => {
  const releases = {
    results: [{ iso_3166_1: 'US', release_dates: [{ type: 3, certification: 'PG-13' }] }],
  }
  const client = createTmdb('test', undefined, async (url) => {
    const u = new URL(String(url))
    if (u.pathname.endsWith('/search/multi'))
      return Response.json({
        results: [
          { media_type: 'movie', id: 1 },
          { media_type: 'tv', id: 2 },
        ],
        total_pages: 1,
      })
    if (u.pathname.endsWith('/watch/providers')) return Response.json(listing)
    if (u.pathname.endsWith('/release_dates')) return Response.json(releases)
    if (u.pathname.endsWith('/content_ratings')) return Response.json({ results: [] })
    return Response.json({ id: 1, genres: [], release_dates: releases })
  })
  assert.equal((await client.catalog(query)).items.length, 2)
  assert.deepEqual((await client.catalog({ ...query, contentRatings: ['pg13', 'r'] })).items.map(key), [
    'movie/1',
  ])
  assert.equal((await client.details('movie', 1, 'US')).contentRating, 'PG-13')
})

test('catalog limits use inclusive ratings and actual movie or regular season premieres', async () => {
  const calls: string[] = []
  const client = createTmdb('test', undefined, async (url) => {
    const path = new URL(String(url)).pathname
    calls.push(path)
    if (path === '/3/search/multi')
      return Response.json({
        results: [
          { id: 1, media_type: 'movie', release_date: '2024-01-01', vote_average: 8 },
          { id: 2, media_type: 'movie', release_date: '2023-12-31', vote_average: 9 },
          { id: 3, media_type: 'tv', first_air_date: '2010-09-01', vote_average: 8.3 },
          { id: 4, media_type: 'tv', first_air_date: '2019-09-01', vote_average: 9 },
          { id: 5, media_type: 'tv', first_air_date: '2024-04-01', vote_average: 7.999 },
          { id: 6, media_type: 'tv', first_air_date: '2024-04-01', vote_average: 10 },
          { id: 7, media_type: 'movie', release_date: '2999-04-01', vote_average: 10 },
        ],
        total_pages: 1,
      })
    if (path.endsWith('/watch/providers')) return Response.json(listing)
    return Response.json({
      id: Number(path.split('/').at(-1)),
      genres: [],
      seasons: [
        { season_number: 3, air_date: '2999-01-01' },
        { season_number: 2, air_date: path.endsWith('/3') ? '2024-01-01' : '2023-01-02' },
        { season_number: 1, air_date: '2020-01-02' },
        { season_number: 0, air_date: '2025-01-01' },
        { season_number: 4, air_date: null },
      ],
    })
  })
  const filters = { ...query, minYear: 2024, minRating: 8 }
  const results = await client.catalog(filters)
  assert.deepEqual(results.items.map(key), ['movie/1', 'tv/3', 'tv/6'])
  assert.equal(results.items[1].latestSeasonDate, '2024-01-01')
  assert.ok(!calls.includes('/3/tv/6'))
  assert.equal(calls.filter((path) => path.endsWith('/watch/providers')).length, 3)
  assert.deepEqual((await client.catalog({ ...filters, minRating: 10 })).items.map(key), ['tv/6'])
  assert.equal((await client.details('tv', 3, 'US')).latestSeasonDate, '2024-01-01')
})

test('filtered discovery forwards limits without excluding returning shows by original year', async () => {
  const urls: URL[] = []
  const client = createTmdb('test', undefined, async (url) => {
    urls.push(new URL(String(url)))
    return Response.json({ results: [], total_pages: 0 })
  })
  await client.catalog({ ...query, query: '', genre: 'crime', page: 2, minYear: 2025, minRating: 7 })
  assert.equal(urls.length, 2)
  const [movie, tv] = urls.map((url) => url.searchParams)
  assert.equal(movie.get('primary_release_date.gte'), '2025-01-01')
  assert.equal(tv.get('air_date.gte'), '2025-01-01')
  assert.equal(tv.has('first_air_date.gte'), false)
  for (const params of [movie, tv]) {
    assert.equal(params.get('vote_average.gte'), '7')
    assert.equal(params.get('page'), '2')
    assert.equal(params.get('with_genres'), '80')
  }
})

test('genre scoring rewards each signal and discounts ratings based on few votes', () => {
  const base = { ...convert({ id: 1 }, 'movie', 'US'), rating: 7, voteCount: 1000, popularity: 100 }
  for (const change of [{ rating: 8 }, { voteCount: 3000 }, { popularity: 150 }]) {
    const better = { ...base, ...change, id: 2 }
    assert.deepEqual(rankTitles([base, better]).map(key), ['movie/2', 'movie/1'])
  }
  const unproven = { ...base, id: 3, voteCount: 1, rating: 10, popularity: 120 }
  const popular = { ...base, id: 4, rating: 4, popularity: 180 }
  const nextPage = { ...base, id: 5, rating: 9, voteCount: 5000, popularity: 90 }
  const combined = merge([base, unproven, popular], [nextPage])
  assert.deepEqual(rankTitles(combined).map(key), ['movie/5', 'movie/1', 'movie/4', 'movie/3'])
})

test('titles sort by popularity, rating or newest release', () => {
  const title = (id: number, rating: number, voteCount: number, releaseDate?: string) => ({
    ...convert({ id }, 'movie', 'US'),
    ...{ rating, voteCount, releaseDate, popularity: 50 },
  })
  const list = [title(1, 7, 9000, '2024-05-01'), title(2, 9, 400), title(3, 7, 500, '2026-01-02')]
  const ids = (sort?: Sort) => rankTitles(list, sort).map((t) => t.id)
  assert.deepEqual(ids(), ids('popularity'))
  assert.deepEqual(ids('rating'), [2, 1, 3])
  assert.deepEqual(ids('date'), [3, 1, 2])
})

test('sorting looks through the whole catalog, not just this week’s trending titles', async () => {
  const urls: URL[] = []
  const client = createTmdb('test', undefined, async (url) => {
    urls.push(new URL(String(url)))
    return Response.json({ results: [], total_pages: 0 })
  })
  const today = new Date().toISOString().slice(0, 10)
  const ask = async (options: Partial<Query>) => {
    urls.length = 0
    await client.catalog({ ...query, query: '', ...options })
    return urls.map((url) => [url.pathname.slice(2), Object.fromEntries(url.searchParams)] as const)
  }
  assert.equal((await ask({ type: 'tv' }))[0][0], '/trending/tv/week')
  const [[path, rated]] = await ask({ type: 'tv', sort: 'rating' })
  assert.equal(path, '/discover/tv')
  assert.equal(rated.sort_by, 'vote_average.desc')
  assert.equal(rated['vote_count.gte'], '300')
  const [[, movies], [, shows]] = await ask({ genre: 'crime', sort: 'date', minYear: 2025 })
  assert.equal(movies.sort_by, 'primary_release_date.desc')
  assert.equal(movies['primary_release_date.gte'], '2025-01-01')
  assert.equal(movies['primary_release_date.lte'], today)
  assert.equal(shows.sort_by, 'first_air_date.desc')
  assert.equal(shows['first_air_date.lte'], today)
  assert.equal(shows.with_genres, '80')
})

test('genre discovery ranks released titles across media and skips undated and future releases', async () => {
  const calls: URL[] = []
  const providers: string[] = []
  const today = new Date().toISOString().slice(0, 10)
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  const client = createTmdb('example', undefined, async (url) => {
    const u = new URL(String(url))
    if (u.pathname.includes('/discover/')) {
      calls.push(u)
      const tv = u.pathname.endsWith('/tv')
      const field = tv ? 'first_air_date' : 'release_date'
      return Response.json({
        results: [
          {
            id: 9,
            popularity: tv ? 90 : 100,
            vote_count: tv ? 3500 : 8,
            vote_average: tv ? 8 : 6,
            [field]: today,
          },
          { id: 10, adult: true, [field]: today },
          { id: 11, [field]: tomorrow, popularity: 1000 },
          { id: 12, [field]: '' },
          { id: 13 },
        ],
        total_pages: tv ? 3 : 2,
      })
    }
    providers.push(u.pathname)
    return Response.json({
      results: { US: { link, flatrate: [{ provider_id: 8, provider_name: 'Netflix' }] } },
    })
  })
  const options: Query = { ...query, query: '', genre: 'sci-fi', page: 2 }
  const all = await client.catalog(options)
  assert.deepEqual(all.items.map(key), ['tv/9', 'movie/9'])
  assert.equal(all.items[0].voteCount, 3500)
  assert.equal(all.items[0].releaseDate, today)
  assert.deepEqual(providers.sort(), ['/3/movie/9/watch/providers', '/3/tv/9/watch/providers'])
  assert.equal(calls[0].searchParams.get('primary_release_date.lte'), today)
  assert.equal(calls[1].searchParams.get('first_air_date.lte'), today)
  assert.equal(all.more, true)
  assert.deepEqual(
    calls.map((u) => [u.pathname, u.searchParams.get('with_genres')]),
    [
      ['/3/discover/movie', '878'],
      ['/3/discover/tv', '10765'],
    ],
  )
  for (const url of calls) {
    assert.equal(url.searchParams.get('sort_by'), 'popularity.desc')
    assert.equal(url.searchParams.get('page'), '2')
    assert.equal(url.searchParams.has('with_watch_providers'), false)
    assert.equal(url.searchParams.has('with_watch_monetization_types'), false)
  }
  const mine = await client.catalog({
    ...options,
    type: 'movie',
    genre: 'fantasy',
    free: true,
    collection: 'mine',
    prefs: { subscriptions: ['netflix'], includeFree: true },
  })
  assert.deepEqual(mine.items.map(key), ['movie/9'])
  assert.equal(mine.more, false)
  assert.equal(calls.length, 3)
  assert.equal(calls[2].searchParams.get('with_genres'), '14')
  assert.equal(calls[2].searchParams.get('watch_region'), 'US')
  assert.equal(calls[2].searchParams.get('with_watch_providers'), '8|175|1796')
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

test('hosted API serves the catalog without registering home TV routes', async (t) => {
  const app = express().use('/api', api(undefined, { localTV: false }))
  const server = app.listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  assert.equal((await (await fetch(base + 'config')).json()).localTV, false)
  assert.equal((await fetch(base + 'catalog?query=Severance')).status, 200)
  assert.equal((await fetch(base + 'lg')).status, 404)
  assert.equal((await fetch(base + 'lg/launch', { method: 'POST' })).status, 404)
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
  assert.equal((await (await call('config')).json()).localTV, true)
  const suggest = async (params: string): Promise<Results['items']> =>
    (await call('suggestions?' + params)).json()
  assert.deepEqual(
    (await suggest('query=Dune')).map((t) => t.title),
    ['Dune', 'Dune: Part Two'],
  )
  assert.deepEqual(
    (await suggest('query=Severance&subscriptions=netflix')).map((t) => t.title),
    ['Severance'],
  )
  assert.deepEqual(await suggest('query=d'), [])
  assert.equal((await call('suggestions?query=' + 'x'.repeat(151))).status, 400)
  const catalog = async (params: string): Promise<Results> => (await call('catalog?' + params)).json()
  const newest = (await catalog('type=movie&sort=date')).items.map((t) => t.releaseDate ?? '')
  assert.deepEqual(newest, newest.toSorted().reverse())
  assert.equal((await call('catalog?sort=random')).status, 400)
  const returning = await catalog('query=Stranger&type=tv&minYear=2025&minRating=8')
  const both = await catalog('contentRatings=r,pg13&type=tv&minYear=2025&minRating=8')
  assert.deepEqual([...new Set(both.items.map((t) => t.contentRating))].sort(), ['TV-14', 'TV-MA'])
  assert.equal((await catalog('query=Stranger&contentRatings=r')).items.length, 0)
  assert.deepEqual(
    returning.items.map((t) => t.title),
    ['Stranger Things'],
  )
  assert.equal((await catalog('query=Stranger&minYear=2026')).items.length, 0)
  assert.equal((await catalog('query=Stranger&minRating=9')).items.length, 0)
  for (const [genre, movie, tv] of [
    ['sci-fi', 'Science Fiction', 'Sci-Fi & Fantasy'],
    ['fantasy', 'Fantasy', 'Sci-Fi & Fantasy'],
    ['drama', 'Drama', 'Drama'],
    ['crime', 'Crime', 'Crime'],
    ['comedy', 'Comedy', 'Comedy'],
    ['action', 'Action', 'Action & Adventure'],
  ]) {
    const results = await catalog('genre=' + genre)
    const expected = sample.filter((item) => item.genres.includes(item.type === 'movie' ? movie : tv))
    assert.deepEqual(results.items.map(key), rankTitles(expected as Results['items']).map(key))
  }
  const crime = await catalog('genre=crime&type=tv&free=true&collection=mine&subscriptions=netflix')
  assert.deepEqual(
    crime.items.map((t) => t.title),
    ['Breaking Bad', 'Better Call Saul'],
  )
  const all = merge((await catalog('')).items, (await catalog('page=2')).items)
  const apple = await catalog('free=true&collection=mine&subscriptions=apple-tv')
  assert.deepEqual(apple.items.map((t) => t.title).sort(), ['Interstellar', 'Severance'])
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
    'catalog?genre=unknown',
    'catalog?minYear=2001',
    'catalog?minRating=11',
    'catalog?contentRatings=pg13,invalid',
    'catalog?genre=crime&query=night',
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
    const flatrate = tmdbPlans[service.key].map((provider_id) => ({
      provider_id,
      provider_name: 'Regional name',
    }))
    const tiers = convert({ id: 1 }, 'tv', 'US', { results: { US: { link, flatrate } } }).offers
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
test('Apple TV includes the direct subscription and excludes the store and add-on channels', () => {
  const prefs = preferences({ subscriptions: ['apple-tv'] })
  const offers = offersFor(
    [
      { kind: 'flatrate', name: 'Apple TV Amazon Channel', providerId: 2243 },
      { kind: 'flatrate', name: 'AMC Plus Apple TV channel' },
      { kind: 'rent', name: 'Apple TV Store', providerId: 2 },
      { kind: 'buy', name: 'Apple TV Store', providerId: 2 },
      { kind: 'flatrate', name: 'Apple TV', providerId: 350 },
    ],
    prefs,
  )
  assert.deepEqual(offers.map((o) => o.kind), ['included', 'flatrate', 'flatrate', 'rent', 'buy'])
  assert.equal(offers[0].providerId, 350)
  assert.equal(offersFor([{ kind: 'flatrate', name: 'Apple TV+' }], prefs)[0].kind, 'included')
})

test('YouTube TV comes last among the subscriptions', () => {
  const names = (keys: string[]) =>
    offersFor(
      ['YouTube TV', 'Hulu', 'HBO Max', 'Disney Plus'].map((name) => ({ kind: 'flatrate', name })),
      { ...defaults, subscriptions: keys },
    ).map((o) => o.name)
  assert.deepEqual(names(['youtube-tv', 'hbo', 'disney']), ['HBO MAX', 'Disney+', 'YouTube TV', 'Hulu'])
  assert.deepEqual(names(['youtube-tv']), ['YouTube TV', 'Hulu', 'HBO Max', 'Disney Plus'])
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

test('subscriptions start on and free services off unless an older save chose otherwise', () => {
  const all = { subscriptions: services.map((s) => s.key), includeFree: false }
  assert.deepEqual(initialPreferences(null), all)
  assert.deepEqual(initialPreferences({ subscriptions: [], includeFree: false }), all)
  assert.deepEqual(initialPreferences({ subscriptions: [], includeFree: true }), {
    ...all,
    includeFree: true,
  })
  assert.deepEqual(initialPreferences({ subscriptions: ['hbo'], includeFree: false }), {
    subscriptions: ['hbo'],
    includeFree: false,
  })
})
