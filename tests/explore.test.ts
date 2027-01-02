import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import express from 'express'
import { api } from '../server/api.ts'
import { createTmdb, knownFor, pickTrailer } from '../server/tmdb.ts'
import type { Query } from '../server/catalogProvider.ts'
import { duration, key, matchesLimits } from '../src/catalog.ts'
import { defaults, preferences } from '../src/services.ts'

const query: Query = {
  prefs: defaults,
  collection: 'all',
  type: 'all',
  query: '',
  page: 1,
  region: 'US',
  free: false,
}
const netflix = { results: { US: { link: '', flatrate: [{ provider_id: 8, provider_name: 'Netflix' }] } } }

test('trailers prefer the original official YouTube trailer', () => {
  const video = (key: string, type: string, official: boolean, year: number, site = 'YouTube') => ({
    key,
    type,
    official,
    site,
    published_at: year + '-01-01T00:00:00.000Z',
  })
  const videos = [
    video('teaser', 'Teaser', true, 2015),
    video('fan', 'Trailer', false, 2014),
    video('season-2', 'Trailer', true, 2018),
    video('season-1', 'Trailer', true, 2016),
    video('vimeo', 'Trailer', true, 2010, 'Vimeo'),
    video('clip', 'Clip', true, 2010),
    video('bad"key', 'Trailer', true, 2010),
  ]
  assert.equal(pickTrailer(videos), 'season-1')
  assert.equal(pickTrailer(videos.slice(0, 1)), 'teaser')
  assert.equal(pickTrailer(videos.slice(4)), undefined)
  assert.equal(pickTrailer(), undefined)
})

test('actor credits put known roles first, guest spots last and skip talk shows', () => {
  const credits = [
    { id: 1, media_type: 'tv' as const, vote_count: 9000, episode_count: 1, character: 'Guest' },
    { id: 1, media_type: 'movie' as const, vote_count: 10, character: 'Lead' },
    { id: 2, media_type: 'movie' as const, vote_count: 500, character: 'Selfridge' },
    { id: 3, media_type: 'tv' as const, vote_count: 800, episode_count: 5, character: 'Self - Guest' },
    // Several small roles in one show add up.
    { id: 4, media_type: 'tv' as const, vote_count: 700, episode_count: 2, character: 'A' },
    { id: 4, media_type: 'tv' as const, vote_count: 700, episode_count: 2, character: 'B' },
  ]
  const paths = (type: 'all' | 'movie' | 'tv') => knownFor(credits, type).map((c) => c.path)
  assert.deepEqual(paths('all'), ['tv/4', 'movie/2', 'movie/1', 'tv/1'])
  assert.deepEqual(paths('movie'), ['movie/2', 'movie/1'])
  assert.deepEqual(paths('tv'), ['tv/4', 'tv/1'])
})

test('actor pages apply subscriptions and filters to the credits', async () => {
  const client = createTmdb('test', undefined, async (url) => {
    const path = new URL(String(url)).pathname.slice(2)
    if (path === '/person/7')
      return Response.json({
        name: 'Test Actor',
        combined_credits: {
          cast: [1, 2, 3].map((id) => ({ id, media_type: 'movie', vote_count: 10 - id })),
        },
      })
    const id = Number(path.split('/')[2])
    return Response.json({
      id,
      title: 'Movie ' + id,
      runtime: id * 60,
      genres: [],
      'watch/providers': id === 1 ? { results: {} } : netflix,
      results: [],
      dates: { minimum: '', maximum: '' },
    })
  })
  const ids = async (options: Partial<Query>) =>
    (await client.catalog({ ...query, person: 7, ...options })).items.map((t) => t.id)
  assert.deepEqual(await client.personName(7), { name: 'Test Actor' })
  assert.deepEqual(await ids({}), [1, 2, 3])
  assert.deepEqual(await ids({ maxRuntime: 120 }), [1, 2])
  const prefs = preferences({ subscriptions: ['netflix'], includeFree: false })
  assert.deepEqual(await ids({ free: true, collection: 'mine', prefs }), [2, 3])
})

test('movie length limits movies only and excludes unknown lengths', () => {
  const fits = (type: 'movie' | 'tv', runtime?: number) =>
    matchesLimits({ type, runtime }, { maxRuntime: 120 }, '2026-01-01')
  assert.deepEqual([fits('movie', 120), fits('movie', 121), fits('movie', 0), fits('movie')], [
    true,
    false,
    false,
    false,
  ])
  assert.equal(fits('tv'), true)
  assert.deepEqual([45, 60, 90, 167].map(duration), ['45m', '1h', '1h 30m', '2h 47m'])
})

test('movie length is sent to discovery and checked for search results', async () => {
  const discover: URL[] = []
  const client = createTmdb('test', undefined, async (input) => {
    const url = new URL(String(input))
    if (url.pathname.includes('/discover/')) discover.push(url)
    if (url.pathname.endsWith('/search/multi'))
      return Response.json({
        results: [1, 2, 3].map((id) => ({ id, media_type: id === 3 ? 'tv' : 'movie', title: 'T' + id })),
        total_pages: 1,
      })
    if (/\/movie\/\d+$/.test(url.pathname))
      return Response.json({ runtime: url.pathname.endsWith('/1') ? 80 : 180 })
    return Response.json(url.pathname.endsWith('/providers') ? netflix : { results: [], total_pages: 1 })
  })
  const found = await client.catalog({ ...query, query: 'test', maxRuntime: 90 })
  assert.deepEqual(found.items.map(key).sort(), ['movie/1', 'tv/3'])
  await client.catalog({ ...query, maxRuntime: 90 })
  const limit = (medium: string) =>
    discover.find((u) => u.pathname.endsWith(medium))!.searchParams.get('with_runtime.lte')
  assert.equal(limit('movie'), '90')
  assert.equal(limit('tv'), null)
})

test('similar titles put subscriptions first', async () => {
  const client = createTmdb('test', undefined, async (input) => {
    const { pathname } = new URL(String(input))
    if (pathname.endsWith('/tv/9/recommendations'))
      return Response.json({ results: [1, 2].map((id) => ({ id, media_type: 'tv', name: 'S' + id })) })
    return Response.json(pathname.includes('/tv/2/') ? netflix : { results: {} })
  })
  const prefs = preferences({ subscriptions: ['netflix'], includeFree: false })
  assert.deepEqual((await client.similar('tv', 9, 'US', prefs)).map((t) => t.id), [2, 1])
})

test('the sample catalog offers similar titles and movie length but no actor pages', async (t) => {
  const app = express().use('/api', api())
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const { port } = server.address() as { port: number }
  const load = async (path: string) => {
    const res = await fetch('http://127.0.0.1:' + port + '/api/' + path)
    return { status: res.status, data: await res.json() }
  }
  const similar = await load('similar/movie/693134')
  assert.ok(similar.data.length)
  assert.ok(similar.data.every((t: { type: string; id: number }) => t.type === 'movie' && t.id !== 693134))
  const { data } = await load('catalog?type=movie&maxRuntime=120')
  assert.ok(data.items.length)
  assert.ok(data.items.every((t: { runtime: number }) => t.runtime <= 120))
  assert.deepEqual((await load('title/movie/693134')).data.cast[1], { name: 'Zendaya' })
  assert.equal((await load('catalog?maxRuntime=7')).status, 400)
  assert.equal((await load('catalog?person=1x')).status, 400)
  assert.equal((await load('catalog?person=1&genre=crime')).status, 400)
  assert.equal((await load('person/17419')).status, 404)
  assert.equal((await load('similar/person/1')).status, 400)
})
