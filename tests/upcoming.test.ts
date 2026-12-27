import assert from 'node:assert/strict'
import test from 'node:test'
import type { Kind } from '../src/catalog.ts'
import { nextUp, shortDate, upcomingFor } from '../src/upcoming.ts'
import { createTmdb } from '../server/tmdb.ts'

const prefs = { subscriptions: ['netflix', 'hbo'], includeFree: false }
const none = { streaming: [] as string[], any: false }
const today = '2026-12-27'
const release = (type: number, day: string, note = '') => ({
  type,
  release_date: day + 'T00:00:00.000Z',
  note,
})

test('upcoming dates name the service and put subscriptions first', () => {
  const found = upcomingFor(
    [
      release(3, '2026-12-30'),
      release(4, '2026-12-26'),
      release(4, '2026-12-29'),
      release(4, '2026-12-28'),
      release(4, '2027-01-02', 'Paramount+ '),
      release(6, '2027-01-30', 'HBO'),
      release(4, '2027-01-29', 'HBO Max'),
      release(6, '2027-01-04', 'NBC'),
      release(5, '2027-01-05', 'Blu-ray'),
    ],
    none,
    prefs,
    today,
  )
  assert.deepEqual(
    found.map((u) => [u.name, u.date, u.mine]),
    [
      ['HBO MAX', '2027-01-29', true],
      ['Digital', '2026-12-28', false],
      ['Paramount+', '2027-01-02', false],
    ],
  )
})

test('upcoming notes with several services or stores are understood', () => {
  const names = (note: string, listed = none) =>
    upcomingFor([release(4, '2026-12-27', note)], listed, prefs, today).map((u) => u.name)
  assert.deepEqual(names('Netflix (extended version)'), ['Netflix'])
  assert.deepEqual(names('Hulu / Netflix'), ['Netflix', 'Hulu'])
  assert.deepEqual(names('Hulu / ESPN app'), ['Hulu'])
  assert.deepEqual(names('Apple TV, YouTube & Prime Video'), ['Digital'])
  // Already available there, or already for rent.
  assert.deepEqual(names('Netflix', { streaming: ['Netflix Standard with Ads'], any: true }), [])
  assert.deepEqual(names('', { streaming: [], any: true }), [])
  assert.deepEqual(names('Peacock', { streaming: [], any: true }), ['Peacock'])
})

test('tiles show a date only when it adds something', () => {
  const next = (mine: boolean, ...kinds: Kind[]) =>
    !!nextUp({
      upcoming: [{ name: 'Test', date: today, mine }],
      offers: kinds.map((kind) => ({ kind, name: 'Other' })),
    })
  assert.equal(next(false), true)
  assert.equal(next(false, 'rent', 'buy'), true)
  assert.equal(next(false, 'flatrate'), false)
  assert.equal(next(true, 'flatrate'), true)
  assert.equal(next(true, 'included'), false)
  assert.equal(nextUp({ offers: [] }), undefined)
  const now = new Date('2026-12-27T23:00:00Z')
  assert.equal(shortDate('2027-01-22', now), 'Jan 22')
  assert.equal(shortDate('2027-12-20', now), 'Dec 20, 2027')
})

test('Coming soon lists dated movies, subscriptions first, and reaches details and tiles', async () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
  const movies: Record<number, { releases: object[]; offers?: object; poster?: null }> = {
    1: { releases: [release(4, day(5))] },
    2: { releases: [release(4, day(30), 'Netflix')], offers: { rent: [{ provider_name: 'Store' }] } },
    3: { releases: [release(4, day(9), 'Netflix')], offers: { flatrate: [{ provider_name: 'Netflix', provider_id: 8 }] } },
    4: { releases: [release(4, day(2), 'Hulu')] },
    5: { releases: [release(4, day(1), 'Hulu')], poster: null },
  }
  const item = (id: number) => ({
    id,
    title: 'Movie ' + id,
    release_date: day(-40),
    poster_path: movies[id].poster === null ? undefined : '/p.jpg',
    genres: [],
  })
  const providers = (id: number) => ({ results: { US: { link: '', ...movies[id].offers } } })
  const dates = (id: number) => ({ results: [{ iso_3166_1: 'US', release_dates: movies[id].releases }] })
  const paths: string[] = []
  const client = createTmdb('test', undefined, async (url) => {
    const u = new URL(String(url))
    paths.push(u.pathname + u.search)
    const id = Number(u.pathname.split('/')[3])
    if (u.pathname.endsWith('/discover/movie'))
      return Response.json({
        results: u.searchParams.get('page') === '1' ? [6, 1, 2, 3, 4, 5].map((id) => ({ id })) : [],
        total_pages: 1,
      })
    if (u.pathname.includes('/trending/'))
      return Response.json({ results: [1, 2, 3].map((id) => ({ ...item(id), media_type: 'movie' })), total_pages: 1 })
    if (id === 6) return new Response(null, { status: 503 })
    if (u.pathname.endsWith('/now_playing'))
      return Response.json({ dates: { minimum: day(-60), maximum: day(6) } })
    if (u.pathname.endsWith('/watch/providers')) return Response.json(providers(id))
    if (u.pathname.endsWith('/release_dates')) return Response.json(dates(id))
    return Response.json({ ...item(id), release_dates: dates(id), 'watch/providers': providers(id) })
  })
  const soon = await client.comingSoon(prefs)
  assert.deepEqual(
    soon.map((t) => t.id),
    [2, 4, 1],
  )
  assert.match(paths[0], /region=US.*with_release_type=4%7C6/)
  assert.equal((await client.details('movie', 1, 'US', prefs)).upcoming?.[0].name, 'Digital')
  assert.equal((await client.details('movie', 1, 'CA', prefs)).upcoming, undefined)
  const { items } = await client.catalog({
    type: 'all',
    region: 'US',
    page: 1,
    query: '',
    free: false,
    prefs,
    collection: 'all',
  })
  assert.deepEqual(
    items.map((t) => t.upcoming?.[0].name),
    ['Digital', 'Netflix', undefined],
  )
  // A movie already on a subscription isn't worth another request.
  assert.ok(!paths.some((p) => p.startsWith('/3/movie/3/release_dates')))
})
