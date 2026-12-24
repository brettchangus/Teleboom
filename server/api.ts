import express from 'express'
import { lgRouter, netflixId } from './lg.ts'
import {
  contentGroups,
  freeFirst,
  hasReleased,
  matchesLimits,
  rankGenre,
  releaseYears,
  ratings,
  type Details,
  type Medium,
} from '../src/catalog.ts'
import { genreName, isGenre } from '../src/genres.ts'
import { ApiError, createTmdb, rankSuggestions, suggestionLimit, type Query } from './tmdb.ts'
import { preferences, offersFor, matchesCollection } from '../src/services.ts'
import examples from './sample.json' with { type: 'json' }

const sample = examples as Details[]
// Verified against the Netflix listings for these series. The external
// catalogs can omit shows where only selected seasons are licensed.
const verifiedNetflix: Record<string, string> = {
  'tv/549': '70155607', // Law & Order
  'tv/15226': '80059132', // C.I.D.
}
const sampleNetflix: Record<string, string> = {
  'tv/66732': '80057281',
  'tv/1396': '70143836',
  'tv/1402': '70177057',
  'movie/12477': '557010',
  'tv/93405': '81040344',
  'tv/60059': '80021955',
}
const normalize = (s: string) =>
  s
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
function sampleMatches(query: string) {
  const term = normalize(query)
  return sample.filter((t) => normalize(t.title).includes(term))
}
function sampleCatalog({ type, free, query, page, prefs, collection, genre, ...limits }: Query) {
  const today = new Date().toISOString().slice(0, 10)
  const matches = sampleMatches(query)
    .filter((t) => type === 'all' || t.type === type)
    .filter((t) => matchesLimits(t, limits, today))
    .filter(
      (t) =>
        !genre || (hasReleased(t.releaseDate, today) && t.genres.includes(genreName(genre, t.type))),
    )
    .map((t) => ({ ...t, offers: offersFor(t.offers, prefs) }))
    .filter((t) => !free || matchesCollection(t, collection))
  const items = genre ? rankGenre(matches) : query || free ? freeFirst(matches) : matches
  return { items: items.slice((page - 1) * 20, page * 20), more: page * 20 < items.length }
}

export function api(token?: string, apiKey?: string, { localTV = true } = {}) {
  const router = express.Router()
  const live = token || apiKey ? createTmdb(token, apiKey) : null
  if (localTV) {
    router.use(
      '/lg',
      lgRouter(async (type, id) => {
        const key = type + '/' + id
        if (verifiedNetflix[key]) return verifiedNetflix[key]
        return live ? netflixId(type, await live.titleLinks(type, id)) : sampleNetflix[key]
      }),
    )
  }
  router.get('/config', async (_req, res) => {
    const regions = live ? await live.regions() : [{ code: 'US', name: 'United States' }]
    res.json({ sample: !live, regions, localTV })
  })
  router.use((req, res, next) => {
    const region = String(req.query.region ?? 'US')
    if (!/^[A-Z]{2}$/.test(region) || (!live && region !== 'US')) {
      throw new ApiError(400, 'Invalid watch region.')
    }
    res.locals.region = region
    res.locals.prefs = preferences({
      subscriptions: String(req.query.subscriptions ?? '').split(','),
      includeFree: req.query.includeFree === 'true',
    })
    next()
  })
  router.get('/suggestions', async (req, res) => {
    const query = String(req.query.query ?? '').trim()
    if (query.length > 150) throw new ApiError(400, 'Invalid search parameters.')
    if (query.length < 2 || !normalize(query)) return res.json([])
    const { region, prefs } = res.locals
    const mineOnly = req.query.mineOnly === 'true'
    if (live) {
      return res.json(await live.suggestions(query, region, prefs, mineOnly, () => res.destroyed))
    }
    const matches = sampleMatches(query)
      .map((t) => ({ ...t, offers: offersFor(t.offers, prefs) }))
      .filter((t) => !mineOnly || matchesCollection(t, 'mine'))
    res.json(rankSuggestions(matches, query).slice(0, suggestionLimit))
  })
  router.get('/catalog', async (req, res) => {
    const type = req.query.type ?? 'all'
    const query = String(req.query.query ?? '').trim()
    const page = Number(req.query.page ?? 1)
    const genre = req.query.genre
    const minYear = req.query.minYear === undefined ? undefined : Number(req.query.minYear)
    const minRating = req.query.minRating === undefined ? undefined : Number(req.query.minRating)
    const contentRatings = req.query.contentRatings ? String(req.query.contentRatings).split(',') : []
    if (genre !== undefined && (typeof genre !== 'string' || !isGenre(genre) || query))
      throw new ApiError(400, 'Invalid genre filter.')
    if (
      (type !== 'movie' && type !== 'tv' && type !== 'all') ||
      (minYear !== undefined && !releaseYears.includes(minYear)) ||
      (minRating !== undefined && !ratings.includes(minRating)) ||
      contentRatings.some((id) => !contentGroups.some((group) => group.id === id)) ||
      query.length > 150 ||
      !Number.isInteger(page) ||
      page < 1 ||
      page > 500
    ) {
      throw new ApiError(400, 'Invalid search parameters.')
    }
    const options: Query = {
      type,
      trending: req.query.trending === 'true',
      minYear,
      minRating,
      contentRatings,
      genre,
      query,
      page,
      region: res.locals.region,
      free: req.query.free === 'true',
      prefs: res.locals.prefs,
      collection:
        req.query.collection === 'mine' || req.query.collection === 'public'
          ? req.query.collection
          : 'all',
    }
    res.json(live ? await live.catalog(options) : sampleCatalog(options))
  })
  router.get('/title/:type/:id', async (req, res) => {
    const { type, id } = req.params
    if (!['movie', 'tv'].includes(type) || !/^[1-9]\d{0,9}$/.test(id))
      throw new ApiError(400, 'Invalid title.')
    if (live) {
      res.json(await live.details(type as Medium, Number(id), res.locals.region, res.locals.prefs))
      return
    }
    const data = sample.find((t) => t.id === Number(id) && t.type === type)
    if (!data) throw new ApiError(404, 'This title is outside the sample catalog.')
    res.json({ ...data, offers: offersFor(data.offers, res.locals.prefs) })
  })
  router.use((_req, res) => {
    res.status(404).json({ error: 'Unknown request.' })
  })
  const handleError: express.ErrorRequestHandler = (error, _req, res, _next) => {
    const known = error instanceof ApiError
    res.status(known ? error.status : 502).json({
      error: known ? error.message : 'Could not reach TMDB. Check your connection and try again.',
    })
  }
  router.use(handleError)
  return router
}
