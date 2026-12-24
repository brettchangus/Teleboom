import { isFree, sortOffers, type Offer, type Title } from './catalog.ts'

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

export function hasNetflix(offers: Offer[]) {
  const netflix = services.find((s) => s.key === 'netflix')!
  return offers.some(
    (offer) =>
      (offer.kind === 'included' || offer.kind === 'flatrate') &&
      (offer.providerId != null
        ? netflix.ids.includes(offer.providerId)
        : [netflix.name, ...netflix.aliases].includes(offer.name)),
  )
}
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
    const match =
      offer.kind === 'flatrate' &&
      services.find(
        (s) =>
          prefs.subscriptions.includes(s.key) &&
          (offer.providerId != null
            ? s.ids.includes(offer.providerId)
            : [s.name, ...s.aliases].some((n) => n.toLowerCase() === offer.name.trim().toLowerCase())),
      )
    if (!match) {
      visible.push(offer)
    } else if (!included.has(match.key)) {
      included.add(match.key)
      visible.push({ ...offer, kind: 'included', name: match.name, logo: match.logo })
    }
  }
  return sortOffers(visible)
}

export function matchesCollection(t: Title, collection: Collection) {
  if (collection === 'mine') return t.offers.some((o) => o.kind === 'included')
  if (collection === 'public') return t.offers.some((o) => o.kind === 'free' || o.kind === 'ads')
  return isFree(t)
}
