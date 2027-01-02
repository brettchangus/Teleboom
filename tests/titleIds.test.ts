import assert from 'node:assert/strict'
import test from 'node:test'
import { nominees } from '../server/awards.ts'
import { changeProfile } from '../server/profile.ts'
import { tmdbTitleIds, watchmodeTitleIds, type WatchmodeBinding } from '../server/titleIds.ts'
import { key, legacyIdLimit, parseTitleKey, type Title } from '../src/catalog.ts'

const bindings: WatchmodeBinding[] = [
  { type: 'movie', id: 7, tmdb: { type: 'movie', id: 549 } },
  { type: 'tv', id: 42, tmdb: { type: 'tv', id: 549 } },
  { type: 'tv', id: 549, tmdb: null },
]

test('title keys are stable across reloads, row order, duplicate rows and media types', () => {
  for (const rows of [bindings, [...bindings, ...bindings].reverse()]) {
    const ids = watchmodeTitleIds(rows)
    assert.equal(ids.toTeleboom('movie', 7), 549)
    assert.equal(ids.toProvider('movie', 549), 7)
    assert.equal(ids.toTeleboom('tv', 42), 549)
    assert.equal(ids.toProvider('tv', 549), 42)
    assert.equal(ids.toTeleboom('tv', 549), 10_000_000_549)
    assert.equal(ids.toProvider('tv', 10_000_000_549), 549)
    assert.equal(ids.toTeleboom('movie', 549), undefined)
    assert.equal(ids.toProvider('tv', 42), undefined)
    assert.equal(ids.toProvider('tv', legacyIdLimit + 42), undefined)
  }
  assert.equal(tmdbTitleIds.toProvider('tv', 549), 549)
  assert.equal(tmdbTitleIds.toProvider('tv', legacyIdLimit + 549), undefined)
})

test('reject conflicting matches, reassignment of published IDs and malformed bindings', () => {
  const movie = bindings[0]
  for (const conflict of [
    { ...movie, id: 8 },
    { ...movie, tmdb: null },
    { ...movie, tmdb: { type: 'movie' as const, id: 1 } },
    { ...bindings[1], id: 549, tmdb: { type: 'tv' as const, id: 1 } },
  ]) {
    assert.throws(() => watchmodeTitleIds([...bindings, conflict]), /Conflicting/)
  }
  assert.throws(() => watchmodeTitleIds([{ ...movie, tmdb: bindings[1].tmdb }]), /Invalid TMDB/)
  for (const id of [0, -1, 1.5, NaN, legacyIdLimit]) {
    assert.throws(() => watchmodeTitleIds([{ ...movie, id }]), /Invalid Watchmode/)
    assert.throws(() => watchmodeTitleIds([{ ...movie, tmdb: { type: 'movie', id } }]), /Invalid TMDB/)
  }
})

test('watchlist edits preserve independent legacy, movie and Watchmode-only entries', () => {
  const old: Title = { type: 'tv', id: 549, title: 'Old', overview: '', link: '', offers: [] }
  const movie: Title = { ...old, type: 'movie' }
  const fresh = { ...old, id: legacyIdLimit + 549, title: 'New' }
  const profile = { watchlist: [old, movie] }
  const add = { name: 'watchlist', key: key(fresh), value: fresh }
  const added = changeProfile(profile, add)!
  assert.deepEqual(added.watchlist, [fresh, old, movie])
  const update = { ...old, title: 'Updated' }
  const updated = changeProfile(added, { ...add, key: key(old), value: update })!
  assert.deepEqual(updated.watchlist, [update, fresh, movie])
  assert.deepEqual(changeProfile(updated, { ...add, value: null })?.watchlist, [update, movie])
  assert.equal(changeProfile(profile, { ...add, value: old }), undefined)
  assert.equal(changeProfile(profile, { ...add, value: { ...fresh, id: String(fresh.id) } }), undefined)
})

test('accept only canonical title keys in allocated numeric ranges', () => {
  for (const id of [1, legacyIdLimit - 1, legacyIdLimit + 1, 2 * legacyIdLimit - 1])
    assert.deepEqual(parseTitleKey('movie/' + id), { type: 'movie', id })
  for (const path of ['tv/0', 'tv/01', 'tv/1/', 'tv/1e2', 'movie/1.2', 'person/1', 'tv/10000000000', 'tv/20000000000'])
    assert.equal(parseTitleKey(path), undefined)
})

test('award lists translate only matched titles and retain order, nomination and win years', () => {
  const [first, second] = nominees('oscars', 0, 'movie')
  const ids = watchmodeTitleIds([
    { type: 'movie', id: 12, tmdb: parseTitleKey(second[0])! },
    { type: 'movie', id: 34, tmdb: parseTitleKey(first[0])! },
    { type: 'movie', id: 56, tmdb: null },
  ])
  assert.deepEqual(nominees('oscars', 0, 'movie', ids), [
    ['movie/34', first[1], first[2]],
    ['movie/12', second[1], second[2]],
  ])
  assert.deepEqual(nominees('oscars', first[1] + 1, 'movie', ids), [])
})
