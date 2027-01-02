import { ApiError } from './apiError.ts'
import { createImdb } from './imdb.ts'
import type { Query, TitleLinks } from './catalogProvider.ts'
import { rankSuggestions, suggestionLimit } from './suggestions.ts'
import { tmdbPlayback } from './tmdbPlayback.ts'
import { tmdbSource } from './tmdbSource.ts'
import { tmdbTitleIds } from './titleIds.ts'
import {
  certificationsFor,
  freeFirst,
  hasReleased,
  matchesLimits,
  rankTitles,
  searchOrder,
  key,
  offerKinds,
  type Title,
  type Medium,
  type Filter,
  type Details,
  type Results,
  type Sort,
} from '../src/catalog.ts'
import { isHoliday, type Genre } from '../src/genres.ts'
import { bySoonest, nextUp, upcomingFor } from '../src/upcoming.ts'
import { awardFor, nominees } from './awards.ts'

import { defaults, matchesCollection, offersFor, type Preferences } from '../src/services.ts'

// Only direct subscription plans count, never stores or add-on channels.
export const tmdbPlans: Record<string, number[]> = {
  netflix: [8, 175, 1796],
  'youtube-tv': [2528],
  hbo: [1899, 384],
  prime: [9, 119, 2100],
  disney: [337],
  'apple-tv': [350],
}

const planKeys = new Map(
  Object.entries(tmdbPlans).flatMap(([key, ids]) => ids.map((id) => [id, key] as const)),
)

const freeKeys = new Map([
  [73, 'tubi'],
  [191, 'kanopy'],
  [300, 'pluto'],
])

function serviceKey(kind: (typeof offerKinds)[number], id?: number) {
  if (id == null) return undefined
  const keys = kind === 'free' || kind === 'ads' ? freeKeys : planKeys
  return keys.get(id) ?? null
}

const genres: Record<Genre, Record<Medium, number>> = {
  // TMDB has no holiday genres, so these are keyword IDs.
  halloween: { movie: 3335, tv: 3335 },
  christmas: { movie: 207317, tv: 207317 },
  'sci-fi': { movie: 878, tv: 10765 },
  drama: { movie: 18, tv: 18 },
  fantasy: { movie: 14, tv: 10765 },
  crime: { movie: 80, tv: 80 },
  comedy: { movie: 35, tv: 35 },
  action: { movie: 28, tv: 10759 },
}

type Listing = {
  id: number
  media_type?: Medium | 'person'
  adult?: boolean
  title?: string
  name?: string
  popularity?: number
  poster_path?: string
  backdrop_path?: string
  overview?: string
  release_date?: string
  first_air_date?: string
  vote_average?: number
  vote_count?: number
}
type Page = { results: Listing[]; total_pages: number }
type Provider = { provider_id?: number; provider_name: string; logo_path?: string }
type Availability = { link: string } & Partial<Record<(typeof offerKinds)[number], Provider[]>>
type Regional = { results: Record<string, Availability> }
type NowPlaying = { dates: { minimum: string; maximum: string } }
type MovieRelease = { type: number; release_date: string; certification?: string; note?: string }
type ReleaseDates = { results: { iso_3166_1: string; release_dates: MovieRelease[] }[] }
type ContentRatings = { results: { iso_3166_1: string; rating: string }[] }
type Video = { key: string; site: string; type: string; official?: boolean; published_at?: string }
type Credit = Listing & { character?: string; episode_count?: number }
type PersonCredits = { name: string; combined_credits: { cast: Credit[] } }
type Full = Listing & {
  release_dates?: ReleaseDates
  content_ratings?: ContentRatings
  seasons?: { season_number: number; air_date: string | null }[]
  genres: { name: string }[]
  credits?: { cast: { id: number; name: string }[] }
  videos?: { results: Video[] }
  runtime?: number
  number_of_episodes?: number
  number_of_seasons?: number
}
type RegionData = { results: { iso_3166_1: string; english_name: string }[] }

const art = (path?: string, size = 'w342') =>
  path ? 'https://image.tmdb.org/t/p/' + size + path : undefined

// A few votes can make a perfect score, and the newest titles include many that
// nobody has rated, so each order needs some votes.
const discoverOrder = (sort: Sort, medium: Filter): Record<string, string> =>
  sort === 'rating'
    ? { sort_by: 'vote_average.desc', 'vote_count.gte': '300' }
    : sort === 'date'
      ? {
          sort_by: (medium === 'movie' ? 'primary_release_date' : 'first_air_date') + '.desc',
          'vote_count.gte': '5',
        }
      : { sort_by: 'popularity.desc' }

// These groups use US classifications regardless of the streaming region.
export function usMovieRating(data?: ReleaseDates) {
  const releases = data?.results.find((r) => r.iso_3166_1 === 'US')?.release_dates ?? []
  // Prefer the theatrical cut over alternate home releases.
  for (const type of [3, 2, 4, 5, 6, 1]) {
    const code = releases.find((r) => r.type === type && r.certification?.trim())?.certification
    if (code) return code.trim().toUpperCase()
  }
}

export function usTvRating(data?: ContentRatings) {
  return data?.results
    .find((r) => r.iso_3166_1 === 'US' && r.rating?.trim())
    ?.rating.trim()
    .toUpperCase()
}

// Prefer official trailers, then the oldest. That is the original trailer for a
// movie and the first season's for a show, which avoids spoilers.
export function pickTrailer(videos: Video[] = []) {
  const score = (v: Video) => (v.type === 'Trailer' ? 2 : 0) + (v.official ? 1 : 0)
  return videos
    .filter((v) => v.site === 'YouTube' && ['Trailer', 'Teaser'].includes(v.type) && /^[\w-]+$/.test(v.key))
    .sort(
      (a, b) => score(b) - score(a) || (a.published_at ?? '').localeCompare(b.published_at ?? ''),
    )[0]?.key
}

// Best known titles first. Skip appearances as themselves, such as talk shows,
// and put brief guest roles after everything else.
export function knownFor(credits: Credit[], type: Filter) {
  const found = new Map<string, { path: string; votes: number; episodes: number; medium: Medium }>()
  for (const credit of credits) {
    const medium = credit.media_type
    if ((medium !== 'movie' && medium !== 'tv') || (type !== 'all' && type !== medium)) continue
    if (credit.adult || /^(self|himself|herself|themselves)\b/i.test(credit.character ?? '')) continue
    const path = key({ type: medium, id: credit.id })
    const episodes = (found.get(path)?.episodes ?? 0) + (credit.episode_count ?? 0)
    found.set(path, { path, votes: credit.vote_count ?? 0, episodes, medium })
  }
  const guest = (c: { medium: Medium; episodes: number }) => Number(c.medium === 'tv' && c.episodes < 3)
  return [...found.values()].sort((a, b) => guest(a) - guest(b) || b.votes - a.votes)
}

function releaseDate(item: Listing, type: Medium) {
  return type === 'movie' ? item.release_date : item.first_air_date
}

function latestSeasonDate(show: Pick<Full, 'seasons'>, today: string) {
  let latest: string | undefined
  for (const { season_number, air_date } of show.seasons ?? []) {
    if (season_number > 0 && air_date && hasReleased(air_date, today) && (!latest || air_date > latest))
      latest = air_date
  }
  return latest
}

export function convert(
  item: Listing,
  type: Medium,
  region: string,
  data?: Regional,
  prefs: Preferences = defaults,
): Title {
  const info = data?.results[region]
  const date = releaseDate(item, type)
  return {
    type,
    id: item.id,
    title: item.title || item.name || 'Untitled',
    overview: item.overview || '',
    year: date?.slice(0, 4),
    releaseDate: date,
    poster: art(item.poster_path),
    backdrop: art(item.backdrop_path, 'w1280'),
    rating: item.vote_average,
    voteCount: item.vote_count,
    popularity: item.popularity,
    link: info?.link || 'https://www.themoviedb.org/' + type + '/' + item.id + '/watch?locale=' + region,
    unavailable: !data,
    offers: offersFor(
      offerKinds.flatMap((kind) =>
        (info?.[kind] ?? []).map((p) => ({
          kind,
          name: p.provider_name,
          providerId: p.provider_id,
          service: serviceKey(kind, p.provider_id),
          logo: art(p.logo_path, 'w92'),
        })),
      ),
      prefs,
    ),
  }
}

export function createTmdb(token?: string, apiKey?: string, request = fetch) {
  // Coalesce simultaneous requests. One provider response serves every region.
  const cache = new Map<string, { expires: number; value: Promise<unknown> }>()
  let nextStart = 0
  async function load(url: URL) {
    const start = Math.max(Date.now(), nextStart)
    nextStart = start + 45
    if (start > Date.now()) await new Promise((resolve) => setTimeout(resolve, start - Date.now()))
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (token) headers.Authorization = 'Bearer ' + token
    else if (apiKey) url.searchParams.set('api_key', apiKey)
    const res = await request(url, { headers, signal: AbortSignal.timeout(9000) })
    if (res.status === 401 || res.status === 403)
      throw new ApiError(
        502,
        'TMDB rejected the server credential. Check .env.local and restart Teleboom.',
      )
    if (res.status === 404) throw new ApiError(404, 'This title is no longer available.')
    if (res.status === 429) throw new ApiError(429, 'TMDB is busy. Please try again in a moment.')
    if (!res.ok) throw new ApiError(502, 'TMDB is unavailable. Try again shortly.')
    return res.json()
  }
  function get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const url = new URL('https://api.themoviedb.org/3/' + path)
    url.search = new URLSearchParams(params).toString()
    const id = url.href
    const cached = cache.get(id)
    if (cached && cached.expires > Date.now()) return cached.value as Promise<T>
    if (cache.size >= 600) cache.delete(cache.keys().next().value!)
    const value = load(url).catch((error) => {
      cache.delete(id)
      throw error
    })
    cache.set(id, { expires: Date.now() + 900_000, value })
    return value as Promise<T>
  }
  async function regions() {
    const data = await get<RegionData>('watch/providers/regions')
    return data.results
      .map((r) => ({ code: r.iso_3166_1, name: r.english_name }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }
  function availability(path: string) {
    return get<Regional>(path + '/watch/providers').catch(() => undefined)
  }
  async function inTheatres({ results }: ReleaseDates, region: string) {
    // TMDB's Now Playing window can extend into next week. Check the
    // actual regional dates for limited (2) or wide (3) theatrical releases.
    const { dates } = await get<NowPlaying>('movie/now_playing', { region })
    const releases = results.find((r) => r.iso_3166_1 === region)?.release_dates ?? []
    const today = new Date().toISOString().slice(0, 10)
    let theatrical = false
    for (const release of releases) {
      const day = release.release_date.slice(0, 10)
      if (day > today) continue
      // An existing digital, physical, or TV release rules out exclusivity.
      if ([4, 5, 6].includes(release.type)) return false
      if ((release.type === 2 || release.type === 3) && day >= dates.minimum && day <= dates.maximum)
        theatrical = true
    }
    return theatrical
  }
  async function withAvailability(
    item: Listing,
    type: Medium,
    region: string,
    data: Regional | undefined,
    prefs: Preferences,
    releases?: ReleaseDates,
  ) {
    const title = convert(item, type, region, data, prefs)
    if (type !== 'movie' || !data) return title
    // Use the unfiltered providers so a hidden free service still counts.
    const listed = (...kinds: (typeof offerKinds)[number][]) =>
      kinds.flatMap((kind) => data.results[region]?.[kind] ?? []).map((p) => p.provider_name)
    const any = listed(...offerKinds).length > 0
    const streaming = listed('free', 'ads', 'flatrate')
    // Upcoming dates are rare, so look them up only for recent movies to rent or buy.
    const lastYear = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10)
    const recent = region === 'US' && !streaming.length && (item.release_date ?? '') >= lastYear
    if (!releases && (!any || recent))
      releases = await get<ReleaseDates>('movie/' + item.id + '/release_dates').catch(() => undefined)
    if (!releases) return title
    if (!any) title.theatreOnly = await inTheatres(releases, region).catch(() => false)
    if (region === 'US') {
      const dates = releases.results.find((r) => r.iso_3166_1 === 'US')?.release_dates ?? []
      const today = new Date().toISOString().slice(0, 10)
      const upcoming = upcomingFor(dates, { streaming, any }, prefs, today)
      if (upcoming.length) title.upcoming = upcoming
    }
    return title
  }
  // Popular movies with a streaming or digital date in the next 90 days.
  async function comingSoon(prefs: Preferences, region = 'US'): Promise<Title[]> {
    if (region !== 'US') return []
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
    const pages = await Promise.all(
      [1, 2, 3].map((page) =>
        get<Page>('discover/movie', {
          region: 'US',
          with_release_type: '4|6',
          'release_date.gte': day(0),
          'release_date.lte': day(90),
          sort_by: 'popularity.desc',
          include_adult: 'false',
          page: String(page),
        }),
      ),
    )
    const movies = new Map(
      pages.flatMap((p) => titles(p, 'movie')).map(({ item }) => [item.id, item] as const),
    )
    const items = await Promise.all(
      [...movies.values()].map(async (movie) => {
        // One request for both, and the full movie has the same fields as the list.
        const item = await get<Full & { 'watch/providers'?: Regional }>('movie/' + movie.id, {
          append_to_response: 'watch/providers,release_dates',
        }).catch(() => undefined)
        if (!item?.poster_path) return
        return withAvailability(item, 'movie', 'US', item['watch/providers'], prefs, item.release_dates)
      }),
    )
    return items
      .filter((t): t is Title => !!t && !!nextUp(t))
      .sort((a, b) => bySoonest(nextUp(a)!, nextUp(b)!))
      .slice(0, 20)
  }
  function search(query: string, medium: Filter, page: number) {
    return get<Page>('search/' + (medium === 'all' ? 'multi' : medium), {
      page: String(page),
      query,
      include_adult: 'false',
    })
  }
  function titles(data: Page, medium: Filter) {
    return data.results.flatMap((item) => {
      const media = item.media_type ?? medium
      if (item.adult || (media !== 'tv' && media !== 'movie')) return []
      return [{ item, type: media as Medium }]
    })
  }
  async function suggestions(query: string, region: string) {
    const candidates = titles(await search(query, 'all', 1), 'all')
      .filter(({ item }) => item.title || item.name)
      .map(({ item, type }) => ({
        item,
        type,
        id: item.id,
        title: item.title || item.name!,
        popularity: item.popularity,
      }))
    const unique = new Map(candidates.map((candidate) => [key(candidate), candidate]))
    const ranked = rankSuggestions([...unique.values()], query)
    return ranked.slice(0, suggestionLimit).map(({ item, type }) => convert(item, type, region))
  }
  async function details(
    type: Medium,
    id: number,
    region: string,
    prefs: Preferences = defaults,
  ): Promise<Details> {
    const path = key({ type, id })
    const [item, data] = await Promise.all([
      get<Full>(path, {
        append_to_response: 
          'credits,videos,' + (type === 'movie' ? 'release_dates' : 'content_ratings'),
      }),
      availability(path),
    ])
    return {
      ...(await withAvailability(item, type, region, data, prefs, item.release_dates)),
      contentRating:
        type === 'movie' ? usMovieRating(item.release_dates) : usTvRating(item.content_ratings),
      genres: item.genres.map((g) => g.name),
      cast: item.credits?.cast.slice(0, 5).map(({ id, name }) => ({ id, name })) ?? [],
      trailer: pickTrailer(item.videos?.results),
      runtime: item.runtime,
      episodes: item.number_of_episodes,
      seasons: item.number_of_seasons,
      latestSeasonDate:
        type === 'tv' ? latestSeasonDate(item, new Date().toISOString().slice(0, 10)) : undefined,
    }
  }
  function person(id: number) {
    return get<PersonCredits>('person/' + id, { append_to_response: 'combined_credits' })
  }
  async function personName(id: number) {
    return { name: (await person(id)).name }
  }
  async function similar(type: Medium, id: number, region: string, prefs: Preferences) {
    const data = await get<Page>(key({ type, id }) + '/recommendations')
    const items = await Promise.all(
      titles(data, type)
        .slice(0, 12)
        .map(async ({ item, type }) =>
          withAvailability(item, type, region, await availability(key({ type, id: item.id })), prefs),
        ),
    )
    return freeFirst(items)
  }
  // Awards and a person's credits aren't TMDB filters, so look up each listed
  // title in order.
  async function listed(
    list: { path: string; award?: Title['award'] }[],
    options: Query,
  ): Promise<Results> {
    const { region, page, free, prefs, collection, minYear, minRating, contentRatings, maxRuntime } =
      options
    const limits = { minYear, minRating, contentRatings, maxRuntime }
    // Filters can rule out most titles, so check more of them at a time.
    const size = free || minRating || maxRuntime || contentRatings?.length ? 60 : 20
    const today = new Date().toISOString().slice(0, 10)
    const items = await Promise.all(
      list.slice((page - 1) * size, page * size).map(async ({ path, award }): Promise<Title | undefined> => {
        const type: Medium = path.startsWith('tv/') ? 'tv' : 'movie'
        const item = await get<Full & { 'watch/providers'?: Regional }>(path, {
          append_to_response:
            'watch/providers,' + (type === 'movie' ? 'release_dates' : 'content_ratings'),
        }).catch((error) => {
          // TMDB can remove or merge an entry after the list was saved.
          if (error instanceof ApiError && error.status === 404) return
          throw error
        })
        if (!item) return
        const data = item['watch/providers']
        const title = convert(item, type, region, data, prefs)
        const contentRating =
          type === 'movie' ? usMovieRating(item.release_dates) : usTvRating(item.content_ratings)
        const seasonDate = type === 'tv' ? latestSeasonDate(item, today) : undefined
        const { runtime } = item
        const facts = { ...title, contentRating, runtime, latestSeasonDate: seasonDate }
        if (!matchesLimits(facts, limits, today)) return
        if (free && !matchesCollection(title, collection)) return
        const bySeason = minYear && !matchesLimits(title, { minYear }, today)
        return {
          ...(await withAvailability(item, type, region, data, prefs, item.release_dates)),
          award,
          contentRating,
          latestSeasonDate: bySeason ? seasonDate : undefined,
        }
      }),
    )
    return { items: items.filter((t) => !!t), more: page * size < list.length }
  }
  async function catalog(options: Query): Promise<Results> {
    const { award, person: id, minYear, type } = options
    if (award) {
      const list = nominees(award, minYear, type)
      return listed(list.map((nominee) => ({ path: nominee[0], award: awardFor(nominee) })), options)
    }
    if (id) return listed(knownFor((await person(id)).combined_credits.cast, type), options)
    return browse(options)
  }
  async function browse({
    genre,
    type,
    region,
    page,
    query,
    free,
    prefs,
    collection,
    minYear,
    minRating,
    contentRatings = [],
    maxRuntime,
    trending,
    sort,
  }: Query): Promise<Results> {
    const byRating = contentRatings.length > 0
    const codes = {
      movie: certificationsFor('movie', contentRatings),
      tv: certificationsFor('tv', contentRatings),
    }
    const limited = !!(minYear || minRating || byRating || maxRuntime)
    const discover = !query && (free || !!genre || !!sort || (!trending && limited))
    const today = new Date().toISOString().slice(0, 10)
    const types: Filter[] = discover && type === 'all' ? ['movie', 'tv'] : [type]
    // Separate discover calls express an OR between selected subscriptions and
    // free services. Combining both filters in one TMDB request would require both.
    const sources: Record<string, string>[] = []
    const ids = Object.entries(tmdbPlans)
      .filter(([key]) => prefs.subscriptions.includes(key))
      .flatMap(([, plans]) => plans)
    if (ids.length && collection !== 'public')
      sources.push({ with_watch_monetization_types: 'flatrate', with_watch_providers: ids.join('|') })
    if (prefs.includeFree && collection !== 'mine')
      sources.push({ with_watch_monetization_types: 'free|ads' })
    if (free && !sources.length) return { items: [], more: false }
    const pages = await Promise.all(
      types
        .filter((medium) => !byRating || medium === 'all' || codes[medium].length)
        .flatMap((medium) =>
          (discover && free ? sources : [{}]).map(async (source) => {
            const params = { page: String(page) }
            const data = query
              ? await search(query, medium, page)
              : discover
                ? await get<Page>('discover/' + medium, {
                    ...params,
                    watch_region: region,
                    ...(byRating && medium !== 'all'
                      ? { certification_country: 'US', certification: codes[medium].join('|') }
                      : {}),
                    ...(minRating ? { 'vote_average.gte': String(minRating) } : {}),
                    // An unknown length is 0.
                    ...(maxRuntime && medium === 'movie'
                      ? { 'with_runtime.gte': '1', 'with_runtime.lte': String(maxRuntime) }
                      : {}),
                    ...(minYear && medium === 'movie'
                      ? {
                          'primary_release_date.gte': minYear + '-01-01',
                          'primary_release_date.lte': today,
                        }
                      : {}),
                    ...(minYear && medium === 'tv'
                      ? { 'air_date.gte': minYear + '-01-01', 'air_date.lte': today }
                      : {}),
                    ...(genre && medium !== 'all'
                      ? {
                          [isHoliday(genre) ? 'with_keywords' : 'with_genres']: String(
                            genres[genre][medium],
                          ),
                        }
                      : {}),
                    ...(genre || sort
                      ? {
                          ...discoverOrder(sort ?? 'popularity', medium),
                          [medium === 'movie' ? 'primary_release_date.lte' : 'first_air_date.lte']:
                            today,
                        }
                      : {}),
                    ...source,
                    include_adult: 'false',
                  })
                : await get<Page>('trending/' + medium + '/week', params)
            const matches = titles(data, medium).filter(({ item, type }) => {
              if (minRating && (item.vote_average ?? 0) < minRating) return false
              return !(genre || sort) || hasReleased(releaseDate(item, type), today)
            })
            return { matches, more: page < Math.min(data.total_pages, 500) }
          }),
        ),
    )
    // Interleave movie and TV discovery, skipping duplicates across sources.
    const byTitle = new Map<string, { item: Listing; type: Medium }>()
    const longest = Math.max(...pages.map((p) => p.matches.length))
    for (let i = 0; i < longest; i++) {
      for (const p of pages) {
        const match = p.matches[i]
        if (match) byTitle.set(key({ type: match.type, id: match.item.id }), match)
      }
    }
    const matches = [...byTitle.values()]
    const items: Title[] = []
    for (let i = 0; i < matches.length; i += 5) {
      const batch = await Promise.all(
        matches.slice(i, i + 5).map(async ({ item, type }) => {
          const path = key({ type, id: item.id })
          // Search and trending can't filter by certification. Also verify
          // discovery matches because different cuts can have different ratings.
          let contentRating: string | undefined
          if (byRating) {
            if (!codes[type].length) return
            contentRating =
              type === 'movie'
                ? usMovieRating(await get<ReleaseDates>(path + '/release_dates'))
                : usTvRating(await get<ContentRatings>(path + '/content_ratings'))
            if (!contentRating || !codes[type].includes(contentRating)) return
          }
          // Search and trending can't filter by length either.
          if (maxRuntime && !discover && type === 'movie') {
            const { runtime } = await get<Pick<Full, 'runtime'>>(path)
            if (!matchesLimits({ type, runtime }, { maxRuntime }, today)) return
          }
          const release = { type, releaseDate: releaseDate(item, type) }
          let seasonDate: string | undefined
          if (minYear && !matchesLimits(release, { minYear }, today)) {
            if (type !== 'tv') return
            // A recent episode alone isn't enough. Verify the season premiere,
            // skipping this extra request when the series premiere already qualifies.
            const show = await get<Pick<Full, 'seasons'>>(path)
            seasonDate = latestSeasonDate(show, today)
            if (!matchesLimits({ ...release, latestSeasonDate: seasonDate }, { minYear }, today)) return
          }
          const title = await withAvailability(item, type, region, await availability(path), prefs)
          if (contentRating) title.contentRating = contentRating
          if (seasonDate) title.latestSeasonDate = seasonDate
          return title
        }),
      )
      items.push(...batch.filter((t): t is Title => !!t))
    }
    if (items.length && items.every((item) => item.unavailable)) {
      throw new ApiError(502, 'Watch providers could not be loaded. Please try again.')
    }
    const filtered = free ? items.filter((t) => matchesCollection(t, collection)) : items
    const ranked = genre || (sort && !query)
      ? rankTitles(filtered, sort)
      : query
        ? searchOrder(filtered, query)
        : free
          ? freeFirst(filtered)
          : filtered
    return { items: ranked, more: pages.some((p) => p.more) }
  }
  async function titleLinks(type: Medium, id: number): Promise<TitleLinks> {
    const data = await get<{
      homepage?: string | null
      external_ids?: { wikidata_id?: string | null; imdb_id?: string | null }
    }>(key({ type, id }), { append_to_response: 'external_ids' })
    return {
      homepage: data.homepage,
      wikidata: data.external_ids?.wikidata_id,
      imdb: data.external_ids?.imdb_id,
    }
  }
  const imdb = createImdb(request)
  async function imdbRating(type: Medium, id: number) {
    const links = await titleLinks(type, id)
    try {
      return await imdb(links.imdb)
    } catch {
      throw new ApiError(502, 'IMDb ratings are temporarily unavailable.')
    }
  }

  return {
    titleIds: tmdbTitleIds,
    sample: false,
    source: tmdbSource,
    catalog,
    comingSoon,
    details,
    personName,
    regions,
    similar,
    suggestions,
    titleLinks,
    imdbRating,
    ...tmdbPlayback(
      async (type, id, region, prefs) => (await details(type, id, region, prefs)).offers,
      titleLinks,
    ),
  }
}
