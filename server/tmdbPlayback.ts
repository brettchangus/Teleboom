import type { Medium, Offer } from '../src/catalog.ts'
import { watchProvider, type Preferences, type WatchLinks } from '../src/services.ts'
import type { TitleLinks } from './catalogProvider.ts'
import { netflixId } from './lg.ts'
import { destination, sampleDestinations, seriesPages, watchLinks } from './watch.ts'

// The bundled catalog shares TMDB's title IDs. Never apply these overrides
// to another provider just because its numeric ID happens to match.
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

export function tmdbPlayback(
  offersForTitle: (type: Medium, id: number, region: string, prefs: Preferences) => Promise<Offer[]>,
  titleLinks?: (type: Medium, id: number) => Promise<TitleLinks>,
) {
  async function links(type: Medium, id: number, region: string, includeFree: boolean) {
    const key = type + '/' + id
    const offers = await offersForTitle(type, id, region, { subscriptions: [], includeFree })
    const wanted = new Set(offers.map(watchProvider).filter((key): key is string => !!key))
    const result: WatchLinks = {}
    const netflix = verifiedNetflix[key] ?? sampleNetflix[key]
    if (wanted.has('netflix') && netflix) {
      result.netflix = { url: 'https://www.netflix.com/title/' + netflix }
      wanted.delete('netflix')
    }
    if (region === 'US') {
      const verified = titleLinks && seriesPages[key] ? [seriesPages[key]] : []
      for (const url of [...verified, ...(sampleDestinations[key] ?? [])]) {
        const match = destination(type, url)
        if (titleLinks && type === 'tv' && match?.[0] === 'apple-tv') continue
        if (match && wanted.delete(match[0])) result[match[0]] = match[1]
      }
    }
    if (titleLinks && wanted.size) {
      Object.assign(result, await watchLinks(type, await titleLinks(type, id), wanted, region))
    }
    return result
  }

  async function findNetflix(type: Medium, id: number) {
    const key = type + '/' + id
    if (verifiedNetflix[key]) return verifiedNetflix[key]
    return titleLinks ? netflixId(type, await titleLinks(type, id)) : sampleNetflix[key]
  }

  return { watchLinks: links, netflixId: findNetflix }
}
