import {
  freeFirst,
  key,
  tmdbKinds,
  type Title,
  type Medium,
  type Filter,
  type Details,
  type Results,
} from '../src/catalog.ts'

import {
  defaults,
  providerIds,
  matchesCollection,
  offersFor,
  type Preferences,
  type Collection,
} from '../src/services.ts'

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
}
type Page = { results: Listing[]; total_pages: number }
type Provider = { provider_id?: number; provider_name: string; logo_path?: string }
type Availability = { link: string } & Partial<Record<(typeof tmdbKinds)[number], Provider[]>>
type Regional = { results: Record<string, Availability> }
type Full = Listing & {
  genres: { name: string }[]
  credits?: { cast: { name: string }[] }
  runtime?: number
  number_of_episodes?: number
  number_of_seasons?: number
}
type RegionData = { results: { iso_3166_1: string; english_name: string }[] }
export interface Query {
  type: Filter
  region: string
  page: number
  query: string
  free: boolean
  prefs: Preferences
  collection: Collection
}
export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const art = (path?: string, size = 'w342') =>
  path ? 'https://image.tmdb.org/t/p/' + size + path : undefined

export const suggestionLimit = 5

function words(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export function rankSuggestions<T extends { title: string; popularity?: number }>(
  items: T[],
  query: string,
) {
  const term = words(query)
  const compact = term.replaceAll(' ', '')
  function relevance(title: string) {
    const text = words(title)
    const joined = text.replaceAll(' ', '')
    if (joined === compact) return 0
    if (joined.startsWith(compact)) return 1
    if (text.includes(' ' + term)) return 2
    if (joined.includes(compact)) return 3
    return 4 // TMDB also matches alternate titles.
  }
  // Pin the most popular exact match. Other versions compete with sequels
  // by popularity so remakes don't crowd the entire list.
  const scored = items.map((item) => ({
    item,
    tier: relevance(item.title),
    popularity: item.popularity ?? 0,
  }))
  const exact = scored.filter((entry) => entry.tier === 0).sort((a, b) => b.popularity - a.popularity)
  for (const entry of exact.slice(1)) entry.tier = 1
  return scored.sort((a, b) => a.tier - b.tier || b.popularity - a.popularity).map(({ item }) => item)
}

export function convert(
  item: Listing,
  type: Medium,
  region: string,
  data?: Regional,
  prefs: Preferences = defaults,
): Title {
  const info = data?.results[region]
  return {
    type,
    id: item.id,
    title: item.title || item.name || 'Untitled',
    overview: item.overview || '',
    year: (item.release_date || item.first_air_date)?.slice(0, 4),
    poster: art(item.poster_path),
    backdrop: art(item.backdrop_path, 'w1280'),
    rating: item.vote_average,
    link: info?.link || 'https://www.themoviedb.org/' + type + '/' + item.id + '/watch?locale=' + region,
    unavailable: !data,
    offers: offersFor(
      tmdbKinds.flatMap((kind) =>
        (info?.[kind] ?? []).map((p) => ({
          kind,
          name: p.provider_name,
          providerId: p.provider_id,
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
  async function suggestions(
    query: string,
    region: string,
    prefs: Preferences,
    mineOnly: boolean,
    cancelled = () => false,
  ) {
    if (mineOnly && !prefs.subscriptions.length) return []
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
    if (!mineOnly)
      return ranked.slice(0, suggestionLimit).map(({ item, type }) => convert(item, type, region))

    // Check only as many batches as needed while the user is still typing this query.
    const included: Title[] = []
    let failed = false
    for (let i = 0; i < ranked.length && included.length < suggestionLimit; i += suggestionLimit) {
      if (cancelled()) return []
      const batch = await Promise.all(
        ranked
          .slice(i, i + suggestionLimit)
          .map(async (candidate) =>
            convert(candidate.item, candidate.type, region, await availability(key(candidate)), prefs),
          ),
      )
      failed ||= batch.some((t) => t.unavailable)
      included.push(...batch.filter((t) => matchesCollection(t, 'mine')))
    }
    if (failed && !included.length) throw new ApiError(502, 'Could not verify subscriptions.')
    return included.slice(0, suggestionLimit)
  }
  async function details(
    type: Medium,
    id: number,
    region: string,
    prefs: Preferences = defaults,
  ): Promise<Details> {
    const path = key({ type, id })
    const [item, data] = await Promise.all([
      get<Full>(path, { append_to_response: 'credits' }),
      availability(path),
    ])
    return {
      ...convert(item, type, region, data, prefs),
      genres: item.genres.map((g) => g.name),
      cast: item.credits?.cast.slice(0, 5).map((c) => c.name) ?? [],
      runtime: item.runtime,
      episodes: item.number_of_episodes,
      seasons: item.number_of_seasons,
    }
  }
  async function catalog({
    type,
    region,
    page,
    query,
    free,
    prefs,
    collection,
  }: Query): Promise<Results> {
    const discover = free && !query
    const types: Filter[] = discover && type === 'all' ? ['movie', 'tv'] : [type]
    // Separate discover calls express an OR between selected subscriptions and
    // free services. Combining both filters in one TMDB request would require both.
    const sources: Record<string, string>[] = []
    const ids = providerIds(prefs)
    if (ids.length && collection !== 'public')
      sources.push({ with_watch_monetization_types: 'flatrate', with_watch_providers: ids.join('|') })
    if (prefs.includeFree && collection !== 'mine')
      sources.push({ with_watch_monetization_types: 'free|ads' })
    if (free && !sources.length) return { items: [], more: false }
    const pages = await Promise.all(
      types.flatMap((medium) =>
        (discover ? sources : [{}]).map(async (source) => {
          const params = { page: String(page) }
          const data = query
            ? await search(query, medium, page)
            : discover
              ? await get<Page>('discover/' + medium, {
                  ...params,
                  watch_region: region,
                  ...source,
                  include_adult: 'false',
                })
              : await get<Page>('trending/' + medium + '/week', params)
          const matches = titles(data, medium)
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
      items.push(
        ...(await Promise.all(
          matches
            .slice(i, i + 5)
            .map(async ({ item, type }) =>
              convert(item, type, region, await availability(key({ type, id: item.id })), prefs),
            ),
        )),
      )
    }
    if (items.length && items.every((item) => item.unavailable)) {
      throw new ApiError(502, 'Watch providers could not be loaded. Please try again.')
    }
    const filtered = free ? items.filter((t) => matchesCollection(t, collection)) : items
    return { items: query || free ? freeFirst(filtered) : filtered, more: pages.some((p) => p.more) }
  }
  return { catalog, details, regions, suggestions }
}
