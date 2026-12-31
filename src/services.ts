import { isFree, sortOffers, words, type Offer, type Title } from './catalog.ts'

// TMDB distinguishes subscription tiers from storefronts and add-on channels.
// The bundled examples have names only, so keep exact aliases for them too.
export const services = [
  {
    key: 'netflix',
    name: 'Netflix',
    ids: [8, 175, 1796],
    aliases: ['Netflix Kids', 'Netflix Standard with Ads'],
    logo: '/art/rK1KljqmbvO9HQa1PBFLILWah72.png',
  },
  {
    key: 'youtube-tv',
    name: 'YouTube TV',
    ids: [2528],
    aliases: [],
    logo: '/art/48bVXEIyCLSL9pZUQ7gB9ToyWto.png',
  },
  {
    key: 'hbo',
    name: 'HBO MAX',
    ids: [1899, 384],
    aliases: ['HBO', 'Max', 'HBO Now'],
    logo: '/art/skypuy7SXuugIQeYg0IglmzoKaS.png',
  },
  {
    key: 'prime',
    name: 'Amazon Prime',
    ids: [9, 119, 2100],
    aliases: ['Amazon Prime Video', 'Amazon Prime Video with Ads', 'Prime Video'],
    logo: '/art/gMZdpavHmxFNnLpMHwVxfqeux2g.png',
  },
  {
    key: 'disney',
    name: 'Disney+',
    ids: [337],
    aliases: ['Disney Plus'],
    logo: '/art/5eZ872CghnHFLB1j8grszbrx0dx.png',
  },
  {
    key: 'apple-tv',
    name: 'Apple TV',
    ids: [350],
    aliases: ['Apple TV+', 'Apple TV Plus'],
    logo: '/art/v9SnyvYt0U3KGgBH3Sbh3z4yODe.png',
  },
]

export interface Preferences {
  subscriptions: string[]
  includeFree: boolean
}

export type WatchLink = {
  url: string
  episode?: boolean
  tvTarget?: string
  episodePicker?: boolean
}
export type TvSeason = {
  seasons: number[]
  episodes: { number: number; title: string; tvTarget: string }[]
}
export type WatchLinks = Record<string, WatchLink | undefined>

export function subscription(offer: Offer) {
  if (offer.kind !== 'included' && offer.kind !== 'flatrate') return
  return services.find((s) =>
    offer.providerId != null
      ? s.ids.includes(offer.providerId)
      : [s.name, ...s.aliases].some((n) => n.toLowerCase() === offer.name.trim().toLowerCase()),
  )
}

// Plans and add-on channels are separate TMDB providers for the same service.
export function brand(name: string) {
  return words(name.replaceAll('+', ' plus '))
    .replace(/ (amazon|apple tv|roku premium) channel$/, '')
    .replace(/ (standard )?(free )?with ads$/, '')
    .replace(/ (premium plus|premium|essential|free)$/, '')
}
export function serviceCount(offers: Offer[]) {
  const names = offers.map(({ name }) => {
    const id = brand(name)
    return services.find((s) => [s.name, ...s.aliases].some((n) => brand(n) === id))?.key ?? id
  })
  return new Set(names).size
}

export function watchProvider(offer: Offer) {
  if (offer.kind === 'ads' || offer.kind === 'free') {
    switch (offer.name.toLowerCase()) {
      case 'kanopy':
        return 'kanopy'
      case 'pluto tv':
        return 'pluto'
      case 'tubi':
      case 'tubi tv':
        return 'tubi'
    }
  }
  return subscription(offer)?.key
}

export function hasNetflix(offers: Offer[]) {
  return offers.some((offer) => subscription(offer)?.key === 'netflix')
}
// Requests without preferences. A new browser starts with initialPreferences.
export const defaults: Preferences = { subscriptions: [], includeFree: false }
export type Collection = 'mine' | 'public' | 'all'

export function preferences(value: Partial<Preferences> | null): Preferences {
  const selected = value?.subscriptions
  return {
    subscriptions: services
      .map((s) => s.key)
      .filter((k) => Array.isArray(selected) && selected.includes(k)),
    includeFree: value?.includeFree === true,
  }
}

// Subscriptions start on and free services off. Earlier versions started with no
// subscriptions and saved that on the first visit, so it isn't a choice to keep.
export function initialPreferences(older: Partial<Preferences> | null): Preferences {
  const prefs = preferences(older)
  return prefs.subscriptions.length
    ? prefs
    : { ...prefs, subscriptions: services.map((s) => s.key) }
}

export function providerIds(prefs: Preferences) {
  return services.filter((s) => prefs.subscriptions.includes(s.key)).flatMap((s) => s.ids)
}

export function watchParams(region: string, prefs: Preferences) {
  return new URLSearchParams({
    region,
    subscriptions: prefs.subscriptions.join(','),
    includeFree: String(prefs.includeFree),
  }).toString()
}

export function offersFor(offers: Offer[], prefs: Preferences) {
  const visible: Offer[] = []
  const included = new Set<string>()
  for (const offer of offers) {
    if (offer.kind === 'free' || offer.kind === 'ads') {
      if (prefs.includeFree) visible.push(offer)
      continue
    }
    const match = offer.kind === 'flatrate' && subscription(offer)
    if (!match || !prefs.subscriptions.includes(match.key)) {
      visible.push(offer)
    } else if (!included.has(match.key)) {
      included.add(match.key)
      visible.push({ ...offer, kind: 'included', name: match.name, logo: match.logo })
    }
  }
  // YouTube TV often has commercials, so it comes after the other subscriptions.
  const last = (o: Offer) => Number(o.kind === 'included' && subscription(o)?.key === 'youtube-tv')
  return sortOffers(visible.toSorted((a, b) => last(a) - last(b)))
}

export function matchesCollection(t: Title, collection: Collection) {
  if (collection === 'mine') return t.offers.some((o) => o.kind === 'included')
  if (collection === 'public') return t.offers.some((o) => o.kind === 'free' || o.kind === 'ads')
  return isFree(t)
}
