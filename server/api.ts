import express from 'express'
import { lgRouter } from './lg.ts'
import {
  contentGroups, isSort, isTitleId, parseTitleKey, releaseYears, ratings, runtimes,
  type Medium, type Title,
} from '../src/catalog.ts'
import { isAward, isGenre } from '../src/genres.ts'
import { preferences, type WatchLinks } from '../src/services.ts'
import { ApiError } from './apiError.ts'
import type { CatalogProvider, Query } from './catalogProvider.ts'
import { sampleProvider } from './sample.ts'
import { normalize } from './suggestions.ts'
import { normalizeDisney } from './watch.ts'
import { createEpisodeLookup, seriesId } from './episodes.ts'
import { createSports } from './sports.ts'
import { createStations } from './stations.ts'
import { isSport } from '../src/sports.ts'
import type { BrowserAccess } from './browserAccess.ts'

function requestedTitle({ type, id }: { type: string; id: string }) {
  const title = parseTitleKey(type + '/' + id)
  if (!title) throw new ApiError(400, 'Invalid title.')
  return title
}

export function api(
  provider: CatalogProvider = sampleProvider,
  { localTV = true, home }: { localTV?: boolean; home?: BrowserAccess } = {},
) {
  const router = express.Router()
  const { sample, source, titleIds } = provider
  async function resolveId(type: Medium, id: number, region: string) {
    return titleIds.toProvider(type, id) ?? titleIds.resolve?.(type, id, region)
  }
  async function providerId(type: Medium, id: number, region: string) {
    const native = await resolveId(type, id, region)
    if (native === undefined) throw new ApiError(404, 'This title is unavailable in the current catalog.')
    return native
  }
  function publish<T extends Title>(title: T): T {
    const id = titleIds.toTeleboom(title.type, title.id)
    if (!isTitleId(id) || titleIds.toProvider(title.type, id) !== title.id)
      throw new ApiError(502, 'The catalog returned an unknown title.')
    return id === title.id ? title : { ...title, id }
  }
  const lookup = createEpisodeLookup()
  const stations = createStations(localTV ? {} : { file: null })
  const games = createSports()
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
    const native = await providerId(type, id, region)
    const result = { ...(await provider.watchLinks(type, native, region, includeFree)) }
    if (!sample && region === 'US') {
      if (result.disney) result.disney = await normalizeDisney(type, result.disney)
      if (type === 'tv') {
        for (const service of ['disney', 'hbo']) {
          const link = result[service]
          if (link && seriesId(service, link.url)) result[service] = { ...link, episodePicker: true }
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
    if (sample || region !== 'US' || !['disney', 'hbo'].includes(service))
      throw new ApiError(404, 'No TV episode list for this service.')
    const link = (await links('tv', id, region))[service]
    if (!link?.episodePicker) throw new ApiError(404, 'No episode list for this show.')
    try {
      return await lookup(service, link.url, season)
    } catch {
      throw new ApiError(502, 'Couldn’t load episodes. Try again or open the app.')
    }
  }
  async function findNetflix(type: Medium, id: number, region = 'US') {
    const native = await resolveId(type, id, region)
    if (native !== undefined) return provider.netflixId(type, native, region)
  }
  router.use('/stations', stations.router)
  if (localTV) {
    router.use('/lg', lgRouter(findNetflix, { links, episodes, home }))
  }
  router.get('/config', async (_req, res) => {
    const regions = await provider.regions()
    if (!regions.length) throw new ApiError(502, 'No watch regions are available. Try again later.')
    res.json({ sample, source, regions, localTV })
  })
  router.use((req, res, next) => {
    const region = String(req.query.region ?? 'US')
    if (!/^[A-Z]{2}$/.test(region) || (sample && region !== 'US')) {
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
    res.json((await provider.suggestions(query, region, prefs)).map(publish))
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
    const sort = req.query.sort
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
    if (
      (type !== 'movie' && type !== 'tv' && type !== 'all') ||
      (minYear !== undefined && !releaseYears.includes(minYear)) ||
      (minRating !== undefined && !ratings.includes(minRating)) ||
      (maxRuntime !== undefined && !runtimes.includes(maxRuntime)) ||
      (sort !== undefined && (typeof sort !== 'string' || !isSort(sort))) ||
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
      sort,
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
    const results = await provider.catalog(options)
    res.json({ ...results, items: results.items.map(publish) })
  })
  router.get('/coming-soon', async (_req, res) => {
    const { region, prefs } = res.locals
    res.json((await provider.comingSoon(prefs, region)).map(publish))
  })
  router.get('/episodes/:id/:service/:season', async (req, res) => {
    const { id, service, season } = req.params
    const series = parseTitleKey('tv/' + id)
    if (!series || !/^[1-9]\d{0,2}$/.test(season))
      throw new ApiError(400, 'Invalid series or season.')
    res.json(await episodes(series.id, service, res.locals.region, Number(season)))
  })
  router.get('/watch/:type/:id', async (req, res) => {
    const { type, id } = requestedTitle(req.params)
    res.json(await links(type, id, res.locals.region, res.locals.prefs.includeFree))
  })
  router.get('/netflix/:type/:id', async (req, res) => {
    const { type, id } = requestedTitle(req.params)
    try {
      res.json({ netflixId: (await findNetflix(type, id, res.locals.region)) ?? null })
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
    res.json(await provider.personName(Number(id)))
  })
  router.get('/similar/:type/:id', async (req, res) => {
    const { type, id } = requestedTitle(req.params)
    const { region, prefs } = res.locals
    res.json((await provider.similar(type, await providerId(type, id, region), region, prefs)).map(publish))
  })
  router.get('/imdb/:type/:id', async (req, res) => {
    const { type, id } = requestedTitle(req.params)
    if (!provider.imdbRating) return res.json(null)
    const native = await resolveId(type, id, res.locals.region)
    res.json(native === undefined ? null : (await provider.imdbRating?.(type, native)) ?? null)
  })
  router.get('/title/:type/:id', async (req, res) => {
    const { type, id } = requestedTitle(req.params)
    const { region, prefs } = res.locals
    const native = await providerId(type, id, region)
    const title = publish(await provider.details(type, native, region, prefs))
    if (title.type !== type || title.id !== id)
      throw new ApiError(502, 'The catalog returned a different title.')
    res.json(title)
  })
  router.use((_req, res) => {
    res.status(404).json({ error: 'Unknown request.' })
  })
  const handleError: express.ErrorRequestHandler = (error, _req, res, _next) => {
    const known = error instanceof ApiError
    res.status(known ? error.status : 502).json({
      error: known
        ? error.message
        : 'Could not reach ' + source.name + '. Check your connection and try again.',
    })
  }
  router.use(handleError)
  return router
}
