export const offerKinds = ['free', 'ads', 'flatrate', 'rent', 'buy'] as const
export const kinds = ['included', ...offerKinds] as const
export type Kind = (typeof kinds)[number]
export const labels = {
  included: 'My Subscriptions',
  free: 'Free',
  ads: 'Free with ads',
  flatrate: 'Subscription',
  rent: 'Rent',
  buy: 'Buy',
}

export type Medium = 'movie' | 'tv'
export type Filter = Medium | 'all'
export interface TitleRef {
  type: Medium
  id: number
}

// Existing bookmarks use IDs up to ten digits long. Keep their keys unchanged.
export const legacyIdLimit = 10_000_000_000

export function isTitleId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 &&
    id !== legacyIdLimit && id < 2 * legacyIdLimit
}

export function parseTitleKey(value: unknown): TitleRef | undefined {
  if (typeof value !== 'string') return
  const [type, raw, extra] = value.split('/')
  if ((type !== 'movie' && type !== 'tv') || extra !== undefined) return
  const id = Number(raw)
  if (isTitleId(id) && String(id) === raw) return { type, id }
}

export interface Offer {
  kind: Kind
  // Teleboom key, null for an unmatched plan, or omitted for name-only listings.
  service?: string | null
  providerId?: number
  logo?: string
  name: string
}
export interface Upcoming {
  date: string
  name: string
  // One of the services in services.ts.
  service?: string
  mine: boolean
}
export interface Title extends TitleRef {
  title: string
  year?: string
  releaseDate?: string
  latestSeasonDate?: string
  contentRating?: string
  rating?: number
  popularity?: number
  voteCount?: number
  poster?: string
  backdrop?: string
  overview: string
  offers: Offer[]
  link: string
  unavailable?: boolean
  theatreOnly?: boolean
  // US movies only.
  upcoming?: Upcoming[]
  award?: { year: number; won?: number }
  runtime?: number
}
// The sample catalog has names only.
export interface Person {
  id?: number
  name: string
}
export interface Details extends Title {
  genres: string[]
  cast: Person[]
  // A YouTube video ID.
  trailer?: string
  episodes?: number
  seasons?: number
}
export interface CatalogSource {
  name: string
  availability: string
  url?: string
  logo?: string
  availabilityUrl?: string
  notice?: string
  credits?: { text: string; url?: string }[]
  searchUrl?: string
}
export interface Config {
  source: CatalogSource
  sample: boolean
  localTV: boolean
  regions: { code: string; name: string }[]
}
// The API only returns configurations with at least one watch region.
export function watchRegion(regions: Config['regions'], preferred: string) {
  if (regions.some((r) => r.code === preferred)) return preferred
  return regions.some((r) => r.code === 'US') ? 'US' : regions[0].code
}
export interface Results {
  items: Title[]
  more: boolean
}

export function key(t: TitleRef) {
  return t.type + '/' + t.id
}
export function rank(t: Pick<Title, 'offers'>) {
  return t.offers.reduce<number>((best, o) => Math.min(best, kinds.indexOf(o.kind)), kinds.length)
}
export function isFree(t: Title) {
  return rank(t) < kinds.indexOf('flatrate')
}
export function posterTag(t: Pick<Title, 'offers' | 'theatreOnly' | 'unavailable'>) {
  if (t.theatreOnly && !t.unavailable && !t.offers.length) return 'theatre'
  const best = kinds[rank(t)]
  return best === 'rent' || best === 'free' || best === 'ads' ? best : undefined
}
export function freeFirst(items: Title[]) {
  // Preserve search relevance within a tier, even after loading another page.
  return items.toSorted((a, b) => rank(a) - rank(b))
}
export function words(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}
export function searchOrder(items: Title[], query: string) {
  // Pin the most popular exact title, then show free options first.
  const ranked = freeFirst(items)
  const compact = (value: string) => words(value).replaceAll(' ', '')
  const term = compact(query)
  const [exact] = ranked
    .filter((t) => term && compact(t.title) === term)
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
  return exact ? [exact, ...ranked.filter((t) => t !== exact)] : ranked
}
export function hasReleased(date: string | undefined, today: string) {
  return !!date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today && Number.isFinite(Date.parse(date))
}

export const releaseYears = [2026, 2025, 2024, 2020, 2010, 2000]
export const ratings = [10, 9, 8, 7, 6]
export const runtimes = [90, 120, 150]
export function duration(minutes: number) {
  const hours = Math.floor(minutes / 60)
  return [hours && hours + 'h', minutes % 60 && (minutes % 60) + 'm'].filter(Boolean).join(' ')
}
export const contentGroups = [
  { id: 'kids', label: 'TV-Y / TV-Y7', movie: [], tv: ['TV-Y', 'TV-Y7', 'TV-Y7-FV'] },
  { id: 'g', label: 'G / TV-G', movie: ['G'], tv: ['TV-G'] },
  { id: 'pg', label: 'PG / TV-PG', movie: ['PG'], tv: ['TV-PG'] },
  { id: 'pg13', label: 'PG-13 / TV-14', movie: ['PG-13'], tv: ['TV-14'] },
  { id: 'r', label: 'R / TV-MA', movie: ['R'], tv: ['TV-MA'] },
  { id: 'nc17', label: 'NC-17', movie: ['NC-17'], tv: [] },
]
export function certificationsFor(type: Medium, selected: string[]) {
  return contentGroups.filter((group) => selected.includes(group.id)).flatMap((group) => group[type])
}

export interface Limits {
  minYear?: number
  minRating?: number
  contentRatings?: string[]
  // Minutes. Applies to movies only, since a show has no single length.
  maxRuntime?: number
}

export function matchesLimits(
  item: Pick<
    Title,
    'type' | 'releaseDate' | 'latestSeasonDate' | 'rating' | 'contentRating' | 'runtime'
  >,
  { minYear, minRating, contentRatings, maxRuntime }: Limits,
  today: string,
) {
  if (minRating && (item.rating ?? 0) < minRating) return false
  if (
    contentRatings?.length &&
    !certificationsFor(item.type, contentRatings).includes(item.contentRating ?? '')
  )
    return false
  // TMDB uses 0 for an unknown length.
  if (maxRuntime && item.type === 'movie' && !(item.runtime && item.runtime <= maxRuntime)) return false
  if (!minYear) return true
  const recent = (date?: string) => hasReleased(date, today) && Number(date?.slice(0, 4)) >= minYear
  return recent(item.releaseDate) || (item.type === 'tv' && recent(item.latestSeasonDate))
}

function titleScore({ popularity = 0, rating = 0, voteCount = 0 }: Title) {
  // Start with 100 votes at 6/10 so a few perfect scores can't dominate.
  const adjustedRating = (rating * voteCount + 6 * 100) / (voteCount + 100)
  // Diminishing returns keep blockbuster counts from swamping the rating.
  const interest = popularity / (popularity + 100)
  const votes = voteCount / (voteCount + 2000)
  return 0.4 * interest + 0.4 * (adjustedRating / 10) + 0.2 * votes
}
export const sorts = { popularity: 'Popularity', rating: 'Rating', date: 'Release Date' }
export type Sort = keyof typeof sorts
export const isSort = (value: string): value is Sort => Object.hasOwn(sorts, value)
export function rankTitles(items: Title[], sort: Sort = 'popularity') {
  return items.toSorted((a, b) => {
    const byScore = titleScore(b) - titleScore(a)
    if (sort === 'rating') return (b.rating ?? 0) - (a.rating ?? 0) || byScore
    if (sort === 'date') return (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '') || byScore
    return byScore
  })
}
export function merge(previous: Title[], next: Title[]) {
  return [...new Map([...previous, ...next].map((t) => [key(t), t])).values()]
}
export function sortOffers(offers: Offer[]) {
  return kinds.flatMap((k) => offers.filter((o) => o.kind === k))
}

export function offerGroups(offers: Offer[]) {
  const rent = offers.filter((o) => o.kind === 'rent')
  const buy = offers.filter((o) => o.kind === 'buy')
  const both = rent.length > 0 && buy.length > 0
  const missing = (from: Offer[], offer: Offer) => !from.some((o) => o.name === offer.name)
  return kinds.flatMap((kind) => {
    if (both && kind === 'buy') return []
    if (both && kind === 'rent') {
      const stores = [
        ...rent.map((o) => ({ ...o, note: missing(buy, o) ? 'Rent only' : '' })),
        ...buy.filter((o) => missing(rent, o)).map((o) => ({ ...o, note: 'Buy only' })),
      ]
      return [{ kind, label: 'Rent or buy', offers: stores }]
    }
    const matches = offers.filter((o) => o.kind === kind).map((o) => ({ ...o, note: '' }))
    return matches.length ? [{ kind, label: labels[kind], offers: matches }] : []
  })
}
