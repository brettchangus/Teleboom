import {
  freeFirst, hasReleased, legacyIdLimit, matchesLimits, parseTitleKey, rankTitles, searchOrder,
  type Details, type Medium, type Title, type Upcoming,
} from '../src/catalog.ts'
import { genres, isHoliday, type Genre } from '../src/genres.ts'
import { matchesCollection, offersFor, type Preferences } from '../src/services.ts'
import { bySoonest } from '../src/upcoming.ts'
import { ApiError } from './apiError.ts'
import { awardFor, nominees } from './awards.ts'
import type { CatalogProvider, Query } from './catalogProvider.ts'
import { rankSuggestions, suggestionLimit } from './suggestions.ts'
import { watchmodeTitleIds, type WatchmodeBinding } from './titleIds.ts'
import { watchmodeClient } from './watchmodeClient.ts'
import {
  artwork, directory, listings, subscriptionIds, type Listing, type WatchmodeSource,
} from './watchmodeSources.ts'

type Match = {
  id: number
  type: string
  tmdb_id: number | null
  tmdb_type: string | null
}
type Suggestion = Match & {
  result_type: string
  name: string
  year?: number
  image_url?: string
  relevance?: number
}
type RecordDetails = Match & {
  title: string
  year?: number
  release_date?: string
  plot_overview?: string
  runtime_minutes?: number
  genre_names?: string[]
  popularity_percentile?: number
  user_rating?: number
  us_rating?: string
  content_ratings?: Record<string, string>
  poster?: string
  posterMedium?: string
  backdrop?: string
  trailer?: string
  similar_titles?: number[]
  sources: Listing[]
}
type Region = { country: string; name: string; plan_enabled: boolean }
type Cast = { type: string; person_id: number; full_name: string; order: number }
type Season = { number: number; air_date?: string; episode_count?: number }
type Release = { id: number; region: string; type: string; release_date: string; provider_id: number }

// List and search results lack streaming offers. Keep enrichment bounded even
// when a broad search returns hundreds of matches.
const pageSize = 8
const movieTypes = ['movie', 'short_film', 'tv_movie', 'tv_special']
const tvTypes = ['tv_series', 'tv_miniseries']
const validId = (id: number) => Number.isSafeInteger(id) && id > 0 && id < legacyIdLimit
const invalid = () => new ApiError(502, 'Watchmode returned inconsistent title information.')

function binding(row: Match): WatchmodeBinding {
  const type = movieTypes.includes(row.type) ? 'movie' : tvTypes.includes(row.type) ? 'tv' : undefined
  if (!type || !validId(row.id)) throw invalid()
  if (row.tmdb_id === null) return { type, id: row.id, tmdb: null }
  if (!validId(row.tmdb_id) || row.tmdb_type !== type) throw invalid()
  return { type, id: row.id, tmdb: { type, id: row.tmdb_id } }
}

function trailer(raw?: string) {
  if (!raw || !URL.canParse(raw)) return
  const url = new URL(raw)
  const id = url.hostname === 'youtu.be' ? url.pathname.slice(1)
    : /^(www\.)?youtube\.com$/.test(url.hostname) ? url.searchParams.get('v') : null
  if (id && /^[\w-]{11}$/.test(id)) return id
}

async function available<T>(load: () => Promise<T>): Promise<T[]> {
  try {
    return [await load()]
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return []
    throw error
  }
}

export function createWatchmode(apiKey: string, request = fetch): CatalogProvider {
  const get = watchmodeClient(apiKey, request)
  const titleIds = watchmodeTitleIds([])
  const today = () => new Date().toISOString().slice(0, 10)

  function remember(row: Match) {
    const match = binding(row)
    try {
      titleIds.register(match)
    } catch {
      throw invalid()
    }
    return match.type
  }

  async function sources(region: string) {
    return directory(await get<WatchmodeSource[]>('sources', { regions: region }), region)
  }

  async function record(id: number, region: string, expected?: Medium) {
    if (!validId(id)) throw invalid()
    const data = await get<RecordDetails>('title/' + id + '/details', {
      append_to_response: 'sources', regions: region,
    })
    if (data.id !== id || !data.title || !Array.isArray(data.sources)) throw invalid()
    const type = remember(data)
    if (expected && expected !== type) throw invalid()
    return { type, data }
  }

  // A watchlist or shared URL can be the first request on a new server.
  // Verify both directions before using an external ID, even for playback.
  async function resolve(type: Medium, id: number, region: string) {
    const known = titleIds.toProvider(type, id)
    if (known !== undefined) return known
    const [native] = await available(async () => {
      if (id > legacyIdLimit) {
        await record(id - legacyIdLimit, region)
      } else {
        const result = await get<{ title_results: Match[] }>('search', {
          search_field: 'tmdb_' + type + '_id', search_value: id,
        })
        const matches = result.title_results.filter((row) => row.tmdb_id === id && row.tmdb_type === type)
        if (matches.length !== 1) return
        remember(matches[0])
      }
      return titleIds.toProvider(type, id)
    })
    return native
  }
  titleIds.resolve = resolve

  async function seasons(id: number) {
    const [rows = []] = await available(() => get<Season[]>('title/' + id + '/seasons'))
    const aired = rows.filter((s) => s.number > 0 && hasReleased(s.air_date, today()))
    return {
      seasons: aired.length || undefined,
      episodes: aired.reduce((sum, s) => sum + (s.episode_count ?? 0), 0) || undefined,
      latestSeasonDate: aired.map((s) => s.air_date!).sort().at(-1),
    }
  }

  async function title(id: number, region: string, prefs: Preferences, expected?: Medium): Promise<Details> {
    const { type, data } = await record(id, region, expected)
    const { offers } = listings(data.sources, await sources(region), type, region, prefs.includeFree)
    return {
      type, id, title: data.title, overview: data.plot_overview ?? '', link: '',
      year: data.year?.toString(), releaseDate: data.release_date ?? undefined,
      rating: data.user_rating ?? undefined, popularity: data.popularity_percentile ?? undefined,
      runtime: data.runtime_minutes ?? undefined, contentRating: data.content_ratings?.US ?? data.us_rating ?? undefined,
      poster: artwork(data.posterMedium || data.poster), backdrop: artwork(data.backdrop),
      trailer: trailer(data.trailer), genres: data.genre_names ?? [], cast: [],
      offers: offersFor(offers, prefs),
    }
  }

  async function details(type: Medium, id: number, region: string, prefs: Preferences) {
    const item = await title(id, region, prefs, type)
    // An incomplete cast or season feed must not hide the confirmed offers.
    const [cast, series] = await Promise.allSettled([
      get<Cast[]>('title/' + id + '/cast-crew'),
      type === 'tv' ? seasons(id) : undefined,
    ])
    if (cast.status === 'fulfilled' && Array.isArray(cast.value)) {
      item.cast = cast.value.filter((c) => c.type === 'Cast' && c.full_name)
        .sort((a, b) => a.order - b.order).slice(0, 12)
        .map((c) => ({ name: c.full_name, id: validId(c.person_id) ? c.person_id : undefined }))
    }
    if (series.status === 'fulfilled') Object.assign(item, series.value)
    return item
  }

  async function genreId(genre: Genre) {
    const names = genre === 'sci-fi' ? ['sci-fi', 'science fiction'] : [genres[genre].toLowerCase()]
    const rows = await get<{ id: number; name: string }[]>('genres')
    const match = rows.find((row) => names.includes(row.name.toLowerCase()))
    if (!match) throw new ApiError(502, 'This genre is unavailable on Watchmode.')
    return match.id
  }

  async function page(q: Query) {
    const start = (q.page - 1) * pageSize
    const { region, type, genre, award } = q
    if (award) {
      const list = nominees(award, q.minYear, type)
      const items = await Promise.all(list.slice(start, start + pageSize).map(async (nominee) => {
        const ref = parseTitleKey(nominee[0])!
        const id = await resolve(ref.type, ref.id, region)
        return id === undefined ? [] : [{ id, award: awardFor(nominee) }]
      }))
      return { items: items.flat(), more: start + pageSize < list.length }
    }
    if (q.query || (genre && isHoliday(genre))) {
      const result = await get<{ title_results: Match[] }>('search', {
        search_field: 'name', search_value: q.query || genres[genre!], types: type === 'all' ? 'movie,tv' : type,
      })
      const matches = result.title_results.filter((row) => type === 'all' || binding(row).type === type)
      const items = matches.slice(start, start + pageSize)
      items.forEach(remember)
      return { items, more: start + pageSize < matches.length }
    }
    const mine = q.free && q.collection === 'mine'
    const ids = mine ? subscriptionIds(await sources(region), q.prefs.subscriptions) : undefined
    if (ids?.length === 0 || (q.free && q.collection === 'public' && !q.prefs.includeFree))
      return { items: [], more: false }
    const result = await get<{ titles: Match[]; total_pages: number }>('list-titles', {
      types: type === 'all' ? undefined : (type === 'movie' ? movieTypes : tvTypes).join(','),
      regions: region, page: q.page, limit: pageSize, person_id: q.person,
      source_ids: ids?.join(','),
      source_types: mine ? 'sub' : q.free && q.collection === 'public' ? 'free' : undefined,
      genres: genre ? await genreId(genre) : undefined,
      user_rating_low: q.minRating,
      release_date_start: type === 'movie' && q.minYear ? q.minYear + '-01-01' : undefined,
      release_date_end: today(),
      sort_by: q.person ? 'relevance_desc' : q.sort === 'date' ? 'release_date_desc' : 'popularity_desc',
    })
    const items = result.titles.slice(0, pageSize)
    items.forEach(remember)
    return { items, more: q.page < result.total_pages }
  }

  async function catalog(q: Query) {
    const { items, more } = await page(q)
    const rows = await Promise.all(items.map((row) => available(async () => {
      const item = await title(row.id, q.region, q.prefs)
      if ('award' in row) item.award = row.award
      if (q.minYear && item.type === 'tv' && Number(item.year ?? 0) < q.minYear)
        Object.assign(item, await seasons(row.id))
      return item
    })))
    const matches = rows.flat().filter((item) =>
      (q.type === 'all' || q.type === item.type) && matchesLimits(item, q, today()) &&
      (!q.free || matchesCollection(item, q.collection)),
    )
    return { items: q.query ? searchOrder(matches, q.query) : q.sort ? rankTitles(matches, q.sort) : matches, more }
  }

  async function comingSoon(prefs: Preferences, region: string) {
    const rows = await get<Release[]>('title-release-dates', { regions: region })
    const providers = await sources(region)
    const dates = new Map<number, Upcoming[]>()
    for (const row of rows.filter((r) => r.region === region && r.release_date >= today())
      .sort((a, b) => a.release_date.localeCompare(b.release_date))) {
      const source = providers.get(row.provider_id)
      if (!source || (source.type === 'free' && !prefs.includeFree) || source.type === 'tve') continue
      if (!['streaming_movie_release', 'streaming_tv_season_release'].includes(row.type)) continue
      const list = dates.get(row.id) ?? []
      if (list.some((d) => d.name === source.name)) continue
      const service = source.service ?? undefined
      list.push({ date: row.release_date, name: source.name, service, mine: !!service && prefs.subscriptions.includes(service) })
      dates.set(row.id, list)
    }
    for (const list of dates.values()) list.sort(bySoonest)
    const next = [...dates].sort(([, a], [, b]) => bySoonest(a[0], b[0])).slice(0, pageSize)
    const items = await Promise.all(next.map(([id, upcoming]) =>
      available(async () => ({ ...await title(id, region, prefs), upcoming })),
    ))
    return items.flat()
  }

  async function watchLinks(type: Medium, id: number, region: string, includeFree: boolean) {
    const { data } = await record(id, region, type)
    return listings(data.sources, await sources(region), type, region, includeFree).links
  }

  return {
    sample: false, titleIds, catalog, details, comingSoon, watchLinks,
    source: {
      name: 'Watchmode', availability: 'Watchmode',
      url: 'https://www.watchmode.com/', availabilityUrl: 'https://www.watchmode.com/',
    },
    async regions() {
      const rows = await get<Region[]>('regions')
      return rows.filter((r) => r.plan_enabled && /^[A-Z]{2}$/.test(r.country))
        .map((r) => ({ code: r.country, name: r.name }))
    },
    async suggestions(query) {
      const data = await get<{ results: Suggestion[] }>('autocomplete-search', {
        search_value: query, search_type: 2,
      })
      const items = data.results.filter((row) => row.result_type === 'title').map((row) => ({
        type: remember(row), id: row.id, title: row.name, year: row.year?.toString(),
        poster: artwork(row.image_url), popularity: row.relevance, overview: '', offers: [], link: '',
      }))
      return rankSuggestions(items, query).slice(0, suggestionLimit)
    },
    async similar(type, id, region, prefs) {
      const { data } = await record(id, region, type)
      const ids = [...new Set(data.similar_titles ?? [])].filter((n) => n !== id && validId(n))
      const items = await Promise.all(ids.slice(0, pageSize).map((n) => available(() => title(n, region, prefs))))
      return freeFirst(items.flat())
    },
    async personName(id) {
      const person = await get<{ id: number; full_name: string }>('person/' + id)
      if (person.id !== id || !person.full_name) throw invalid()
      return { name: person.full_name }
    },
    async netflixId(type, id, region) {
      const links = await watchLinks(type, id, region, false)
      return links.netflix?.url.split('/').at(-1)
    },
  }
}
