import express from 'express'
import { lgRouter, netflixId } from './lg.ts'
import {
  contentGroups,
  freeFirst,
  hasReleased,
  matchesLimits,
  rankTitles,
  releaseYears,
  searchOrder,
  ratings,
  runtimes,
  type Details,
  type Medium,
} from '../src/catalog.ts'
import { isAward, isGenre, tmdbGenre } from '../src/genres.ts'
import { createImdb } from './imdb.ts'
import { awardFor, nominees } from './awards.ts'
import { ApiError, createTmdb, rankSuggestions, suggestionLimit, type Query } from './tmdb.ts'
import {
  preferences,
  offersFor,
  matchesCollection,
  watchProvider,
  type WatchLinks,
} from '../src/services.ts'
import {
  destination,
  normalizeDisney,
  sampleDestinations,
  seriesPages,
  watchLinks,
} from './watch.ts'
import { createEpisodeLookup, seriesId } from './episodes.ts'
import { createSports } from './sports.ts'
import { createStations } from './stations.ts'
import { isSport } from '../src/sports.ts'
import type { BrowserAccess } from './browserAccess.ts'
import examples from './sample.json' with { type: 'json' }

const sample: Details[] = (examples as (Omit<Details, 'cast'> & { cast: string[] })[]).map((t) => ({
  ...t,
  cast: t.cast.map((name) => ({ name })),
}))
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
function sampleCatalog({
  type,
  free,
  query,
  page,
  prefs,
  collection,
  genre,
  award,
  ...limits
}: Query) {
  const today = new Date().toISOString().slice(0, 10)
  const titles = award
    ? nominees(award).flatMap((nominee) =>
        sample
          .filter((t) => t.type + '/' + t.id === nominee[0])
          .map((t) => ({ ...t, award: awardFor(nominee) })),
      )
    : sampleMatches(query)
  const matches = titles
    .filter((t) => type === 'all' || t.type === type)
    .filter((t) => matchesLimits(t, limits, today))
    .filter(
      (t) =>
        !genre ||
        (hasReleased(t.releaseDate, today) && t.genres.includes(tmdbGenre(genre, t.type))),
    )
    .map((t) => ({ ...t, offers: offersFor(t.offers, prefs) }))
    .filter((t) => !free || matchesCollection(t, collection))
  const items = genre
    ? rankTitles(matches)
    : query
      ? searchOrder(matches, query)
      : free && !award
        ? freeFirst(matches)
        : matches
  return { items: items.slice((page - 1) * 20, page * 20), more: page * 20 < items.length }
}

function sampleSimilar(type: Medium, id: number, prefs: Query['prefs']) {
  const source = sample.find((t) => t.type === type && t.id === id)
  const shared = (t: Details) => t.genres.filter((genre) => source?.genres.includes(genre)).length
  const items = sample
    .filter((t) => t !== source && t.type === type && shared(t))
    .sort((a, b) => shared(b) - shared(a))
    .slice(0, 12)
  return freeFirst(items.map((t) => ({ ...t, offers: offersFor(t.offers, prefs) })))
}

export function api(
  token?: string,
  apiKey?: string,
  { localTV = true, home }: { localTV?: boolean; home?: BrowserAccess } = {},
) {
  const router = express.Router()
  const live = token || apiKey ? createTmdb(token, apiKey) : null
  const lookup = createEpisodeLookup()
  const stations = createStations(localTV ? {} : { file: null })
  const games = createSports()
  const imdb = createImdb()
  const watchCache = new Map<string, { expires: number; value: WatchLinks }>()
  async function links(
    type: Medium,
    id: number,
    region: string,
    includeFree = false,
  ): Promise<WatchLinks> {
    const key = type + '/' + id
    const cacheKey = [key, region, includeFree].join(':')
    const cached = watchCache.get(cacheKey)
    if (cached && cached.expires > Date.now()) return cached.value
    const prefs = { subscriptions: [], includeFree }
    const offers = live
      ? (await live.details(type, id, region, prefs)).offers
      : offersFor(sample.find((t) => t.type === type && t.id === id)?.offers ?? [], prefs)
    const wanted = new Set(offers.map(watchProvider).filter((key): key is string => !!key))
    const result: WatchLinks = {}
    const netflix = verifiedNetflix[key] ?? sampleNetflix[key]
    if (wanted.has('netflix') && netflix) {
      result.netflix = { url: 'https://www.netflix.com/title/' + netflix }
      wanted.delete('netflix')
    }
    if (region === 'US') {
      const verified = live && seriesPages[key] ? [seriesPages[key]] : []
      for (const url of [...verified, ...(sampleDestinations[key] ?? [])]) {
        const match = destination(type, url)
        if (live && type === 'tv' && match?.[0] === 'apple-tv') continue
        if (match && wanted.delete(match[0])) result[match[0]] = match[1]
      }
    }
    if (live && wanted.size) {
      Object.assign(result, await watchLinks(type, await live.titleLinks(type, id), wanted, region))
    }
    if (live && region === 'US') {
      if (result.disney) result.disney = await normalizeDisney(type, result.disney)
      if (type === 'tv') {
        for (const service of ['disney', 'hbo']) {
          const link = result[service]
          if (link && seriesId(service, link.url)) link.episodePicker = true
        }
      }
    }
    if (Object.keys(result).length) {
      if (watchCache.size >= 300) watchCache.delete(watchCache.keys().next().value!)
      watchCache.set(cacheKey, { expires: Date.now() + 900_000, value: result })
    }
    return result
  }
  async function episodes(id: number, service: string, region: string, season: number) {
    if (!live || region !== 'US' || !['disney', 'hbo'].includes(service))
      throw new ApiError(404, 'No TV episode list for this service.')
    const link = (await links('tv', id, region))[service]
    if (!link?.episodePicker) throw new ApiError(404, 'No episode list for this show.')
    try {
      return await lookup(service, link.url, season)
    } catch {
      throw new ApiError(502, 'Couldn’t load episodes. Try again or open the app.')
    }
  }
  async function findNetflix(type: Medium, id: number) {
    const key = type + '/' + id
    if (verifiedNetflix[key]) return verifiedNetflix[key]
    return live ? netflixId(type, await live.titleLinks(type, id)) : sampleNetflix[key]
  }
  router.use('/stations', stations.router)
  if (localTV) {
    router.use(
      '/lg',
      lgRouter(
        findNetflix,
        { links, episodes, home },
      ),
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
    const award = req.query.award
    const minYear = req.query.minYear === undefined ? undefined : Number(req.query.minYear)
    const minRating = req.query.minRating === undefined ? undefined : Number(req.query.minRating)
    const maxRuntime = req.query.maxRuntime === undefined ? undefined : Number(req.query.maxRuntime)
    const person = req.query.person
    const contentRatings = req.query.contentRatings
      ? String(req.query.contentRatings).split(',')
      : []
    if (genre !== undefined && (typeof genre !== 'string' || !isGenre(genre) || query))
      throw new ApiError(400, 'Invalid genre filter.')
    if (award !== undefined && (typeof award !== 'string' || !isAward(award) || query || genre))
      throw new ApiError(400, 'Invalid award filter.')
    if (
      person !== undefined &&
      (typeof person !== 'string' || !/^[1-9]\d{0,9}$/.test(person) || query || genre || award)
    )
      throw new ApiError(400, 'Invalid person.')
    if (person && !live) throw new ApiError(404, 'The sample catalog has no actor pages.')
    if (
      (type !== 'movie' && type !== 'tv' && type !== 'all') ||
      (minYear !== undefined && !releaseYears.includes(minYear)) ||
      (minRating !== undefined && !ratings.includes(minRating)) ||
      (maxRuntime !== undefined && !runtimes.includes(maxRuntime)) ||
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
      maxRuntime,
      genre,
      award,
      person: person ? Number(person) : undefined,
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
  router.get('/coming-soon', async (_req, res) => {
    const { region, prefs } = res.locals
    res.json(live && region === 'US' ? await live.comingSoon(prefs) : [])
  })
  router.get('/episodes/:id/:service/:season', async (req, res) => {
    const { id, service, season } = req.params
    if (!/^[1-9]\d{0,9}$/.test(id) || !/^[1-9]\d{0,2}$/.test(season))
      throw new ApiError(400, 'Invalid series or season.')
    res.json(await episodes(Number(id), service, res.locals.region, Number(season)))
  })
  router.get('/watch/:type/:id', async (req, res) => {
    const { type, id } = req.params
    if (!['movie', 'tv'].includes(type) || !/^[1-9]\d{0,9}$/.test(id))
      throw new ApiError(400, 'Invalid title.')
    res.json(
      await links(type as Medium, Number(id), res.locals.region, res.locals.prefs.includeFree),
    )
  })
  router.get('/netflix/:type/:id', async (req, res) => {
    const { type, id } = req.params
    if (!['movie', 'tv'].includes(type) || !/^[1-9]\d{0,9}$/.test(id))
      throw new ApiError(400, 'Invalid title.')
    try {
      res.json({ netflixId: (await findNetflix(type as Medium, Number(id))) ?? null })
    } catch {
      throw new ApiError(502, 'Netflix title lookup is temporarily unavailable.')
    }
  })
  router.get('/sports/:sport', async (req, res) => {
    const { sport } = req.params
    if (!isSport(sport)) throw new ApiError(404, 'Unknown sport.')
    res.json(await games(sport, () => stations.local(req), await stations.places(req)))
  })
  router.get('/person/:id', async (req, res) => {
    const { id } = req.params
    if (!/^[1-9]\d{0,9}$/.test(id)) throw new ApiError(400, 'Invalid person.')
    if (!live) throw new ApiError(404, 'The sample catalog has no actor pages.')
    res.json(await live.personName(Number(id)))
  })
  router.get('/similar/:type/:id', async (req, res) => {
    const { type, id } = req.params
    if (!['movie', 'tv'].includes(type) || !/^[1-9]\d{0,9}$/.test(id))
      throw new ApiError(400, 'Invalid title.')
    const { region, prefs } = res.locals
    res.json(
      live
        ? await live.similar(type as Medium, Number(id), region, prefs)
        : sampleSimilar(type as Medium, Number(id), prefs),
    )
  })
  router.get('/imdb/:type/:id', async (req, res) => {
    const { type, id } = req.params
    if (!['movie', 'tv'].includes(type) || !/^[1-9]\d{0,9}$/.test(id))
      throw new ApiError(400, 'Invalid title.')
    if (!live) return res.json(null)
    const links = await live.titleLinks(type as Medium, Number(id))
    try {
      res.json(await imdb(links.imdb))
    } catch {
      throw new ApiError(502, 'IMDb ratings are temporarily unavailable.')
    }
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
