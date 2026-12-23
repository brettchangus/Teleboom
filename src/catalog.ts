export const tmdbKinds = ['free', 'ads', 'flatrate', 'rent', 'buy'] as const
export const kinds = ['included', ...tmdbKinds] as const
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
export interface Offer {
  kind: Kind
  providerId?: number
  logo?: string
  name: string
}
export interface Title {
  type: Medium
  id: number
  title: string
  year?: string
  rating?: number
  poster?: string
  backdrop?: string
  overview: string
  offers: Offer[]
  link: string
  unavailable?: boolean
}
export interface Details extends Title {
  genres: string[]
  cast: string[]
  runtime?: number
  episodes?: number
  seasons?: number
}
export interface Config {
  sample: boolean
  regions: { code: string; name: string }[]
}
export interface Results {
  items: Title[]
  more: boolean
}

export function key(t: Pick<Title, 'type' | 'id'>) {
  return t.type + '/' + t.id
}
export function rank(t: Pick<Title, 'offers'>) {
  return t.offers.reduce<number>((best, o) => Math.min(best, kinds.indexOf(o.kind)), kinds.length)
}
export function isFree(t: Title) {
  return rank(t) < kinds.indexOf('flatrate')
}
export function posterTag(t: Pick<Title, 'offers'>) {
  const best = kinds[rank(t)]
  return best === 'rent' || best === 'free' || best === 'ads' ? best : undefined
}
export function freeFirst(items: Title[]) {
  // Preserve TMDB relevance within a tier, even after loading another page.
  return items.toSorted((a, b) => rank(a) - rank(b))
}
export function merge(previous: Title[], next: Title[]) {
  return [...new Map([...previous, ...next].map((t) => [key(t), t])).values()]
}
export function sortOffers(offers: Offer[]) {
  return kinds.flatMap((k) => offers.filter((o) => o.kind === k))
}
