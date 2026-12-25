import type { Medium } from '../src/catalog.ts'
import type { WatchLink, WatchLinks } from '../src/services.ts'

type Source = { name?: string; externalUrl?: string }

export async function watchHub(type: Medium, imdb: string, request = fetch) {
  if (!/^tt\d{7,12}$/.test(imdb)) return []
  const medium = type === 'tv' ? 'series' : 'movie'
  const response = await request(
    'https://watchhub.strem.io/stream/' + medium + '/' + imdb + '.json',
    {
      signal: AbortSignal.timeout(4500),
    },
  )
  if (!response.ok) throw new Error('Provider lookup failed')
  const data = (await response.json()) as { streams?: Source[] }
  if (!Array.isArray(data.streams)) throw new Error('Missing provider links')
  return data.streams
}

const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i
const appleId = /^umc\.cmc\.[a-z0-9]{15,36}$/i

// Only allow known provider destinations. Never follow arbitrary homepage links,
// copy affiliate queries or turn a purchase offer into a subscription link.
export function destination(
  type: Medium,
  raw: unknown,
  source?: string,
): [string, WatchLink] | undefined {
  if (typeof raw !== 'string' || !URL.canParse(raw)) return
  const u = new URL(raw)
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return
  const path = u.pathname.replace(/\/$/, '')
  if (!/^\/[a-z0-9._~/-]+$/i.test(path)) return
  const url = u.origin + path
  const id = path.split('/').at(-1)!
  switch (u.hostname) {
    case 'www.netflix.com':
    case 'netflix.com':
      if (/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?title\/\d{5,12}$/i.test(path))
        return ['netflix', { url }]
      break
    case 'tv.apple.com': {
      if (!appleId.test(id)) return
      if (type === 'tv' && path.includes('/episode/')) {
        const show = u.searchParams.get('showId')
        if (show && appleId.test(show))
          return ['apple-tv', { url: 'https://tv.apple.com/show/' + show, linkedEpisode: id }]
        return ['apple-tv', { url, episode: true, tvTarget: id }]
      }
      if (path.includes(type === 'tv' ? '/show/' : '/movie/'))
        return ['apple-tv', { url, tvTarget: type === 'movie' ? id : undefined }]
      break
    }
    case 'www.disneyplus.com':
    case 'disneyplus.com': {
      if (/^\/(?:[a-z-]+\/)?(?:series|movies)\/[\w-]+\/[\w-]+$/i.test(path))
        return ['disney', { url }]
      const entity = id.replace(/^entity-/, '')
      // Disney movie detail and playback links share a media UUID. A series
      // entity is not a playable episode, so only use a movie's ID here.
      if (path.includes('/browse/entity-') && uuid.test(entity))
        return [
          'disney',
          { url, tvTarget: type === 'movie' ? 'page=play&id=' + entity : undefined },
        ]
      if (path.includes('/play/') && uuid.test(id))
        return ['disney', { url, episode: type === 'tv', tvTarget: 'page=play&id=' + id }]
      break
    }
    case 'www.hbomax.com':
    case 'play.hbomax.com':
    case 'play.max.com':
    case 'www.max.com':
      if (!uuid.test(id)) return
      if (path.includes('/video/watch/'))
        return [
          'hbo',
          {
            url: 'https://play.hbomax.com/video/watch/' + id,
            episode: type === 'tv',
            tvTarget: id,
          },
        ]
      if (/\/(movie|show|series)\//.test(path))
        return [
          'hbo',
          {
            url: 'https://www.hbomax.com/' + (type === 'tv' ? 'show' : 'movie') + '/' + id,
            // A show page is useful for listing episodes, but its ID cannot play a video.
            tvTarget: type === 'movie' ? id : undefined,
          },
        ]
      break
    case 'watch.amazon.com':
    case 'www.amazon.com':
    case 'www.primevideo.com':
    case 'primevideo.com': {
      if (source && !/^(Amazon Prime Video( with Ads)?|Prime Video|Amazon Prime)$/i.test(source))
        return
      const gti = u.searchParams.get('gti')
      if (path === '/detail' && gti?.startsWith('amzn1.dv.gti.') && uuid.test(gti.slice(13)))
        return ['prime', { url: 'https://watch.amazon.com/detail?gti=' + gti, tvTarget: gti }]
      if (/^\/(?:gp\/video\/detail|dp|detail)\/(?:[\w-]+\/)?[A-Z0-9]{10,32}$/.test(path))
        return ['prime', { url, tvTarget: id }]
      break
    }
    case 'tv.youtube.com':
      if (/^\/(?:browse|watch)\/[\w-]+$/.test(path)) return ['youtube-tv', { url }]
      break
    case 'www.kanopy.com':
    case 'kanopy.com':
      if (/^\/(?:[a-z]{2}\/)?(?:product|video)\/[\w-]+$/.test(path)) return ['kanopy', { url }]
      break
    case 'pluto.tv':
      if (/\/on-demand\/(?:movies|series)\/[\w-]+$/.test(path)) return ['pluto', { url }]
      break
    case 'tubitv.com':
      if (/^\/(?:movies|series|tv-shows)\/\d+(?:\/[\w-]+)?$/.test(path)) return ['tubi', { url }]
  }
}

// Only resolve public title paths, never follow an arbitrary redirect or
// fetch a URL supplied by the browser. Legacy Disney links usually return 308.
async function redirectedTitle(type: Medium, key: string, url: string, request: typeof fetch) {
  try {
    const response = await request(url, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    })
    const location = response.headers.get('location')
    if (!location || response.status < 300 || response.status >= 400) return
    const resolved = new URL(location, url)
    const match = destination(type, resolved.href)
    if (match?.[0] !== key) return
    if (key === 'hbo' && !/^\/show\/[a-f0-9-]{36}$/i.test(resolved.pathname)) return
    return match[1]
  } catch {
    return
  }
}

export async function normalizeDisney(type: Medium, link: WatchLink, request = fetch) {
  const path = new URL(link.url).pathname
  const old = path.match(/\/(movies|series)\/([\w-]+)\/([\w-]+)$/)
  if (old && old[1] === (type === 'tv' ? 'series' : 'movies')) {
    link =
      (await redirectedTitle(type, 'disney', 'https://www.disneyplus.com' + old[0], request)) ??
      link
  }
  const id = new URL(link.url).pathname.split('/browse/entity-')[1]
  if (id && uuid.test(id)) {
    return { ...link, url: 'https://www.disneyplus.com/browse/entity-' + id }
  }
  return link
}

// Use the exact IMDb identity from TMDB. Fall back to the normal availability
// page whenever providers disagree on a title or no supported URL exists.
export async function watchLinks(
  type: Medium,
  links: { homepage?: string | null; imdb?: string | null },
  wanted: Set<string>,
  region: string,
  request = fetch,
): Promise<WatchLinks> {
  const result: WatchLinks = {}
  const home = destination(type, links.homepage)
  if (home && wanted.has(home[0])) result[home[0]] = home[1]
  if (region !== 'US') return result
  const hboPage =
    type === 'tv' &&
    wanted.has('hbo') &&
    links.homepage?.match(/^https?:\/\/www\.hbo\.com\/(?:content\/)?([a-z0-9-]+)\/?$/i)
  const appleShow = type === 'tv' && wanted.has('apple-tv')
  const [hbo, sources] = await Promise.all([
    hboPage
      ? redirectedTitle('tv', 'hbo', 'https://www.hbo.com/' + hboPage[1], request)
      : undefined,
    links.imdb && (appleShow || [...wanted].some((key) => !result[key]))
      ? watchHub(type, links.imdb, request).catch(() => [])
      : [],
  ])
  if (hbo) result.hbo = hbo
  const matches = new Map<string, Map<string, WatchLink>>()
  const appleEpisodes = new Set<string>()
  for (const source of sources) {
    if (!source) continue
    const match = destination(type, source.externalUrl, source.name ?? 'unknown')
    if (!match) continue
    const [key, link] = match
    if (
      appleShow &&
      key === 'apple-tv' &&
      link.linkedEpisode &&
      (!result[key] || result[key]?.url.split('/').at(-1) === link.url.split('/').at(-1))
    )
      appleEpisodes.add(link.linkedEpisode)
    if (!wanted.has(key) || result[key]) continue
    const candidates = matches.get(key) ?? new Map<string, WatchLink>()
    candidates.set(link.url, link)
    matches.set(key, candidates)
  }
  for (const [key, links] of matches) if (links.size === 1) result[key] = [...links.values()][0]
  if (result['apple-tv'] && appleShow) {
    result['apple-tv'].linkedEpisode = appleEpisodes.size === 1 ? [...appleEpisodes][0] : undefined
  }
  return result
}

// Verified US show pages, including popular shows where the feed only
// gives an episode or a non-US locale. Require a current offer in the API.
export const seriesPages: Record<string,string> = {
  'tv/456': 'https://www.disneyplus.com/browse/entity-cac75c8f-a9e2-4d95-ac73-1cf1cc7b9568',
  'tv/1399': 'https://www.hbomax.com/show/4f6b4985-2dc9-4ab6-ac79-d60f0860b0ac',
}

// Direct links for the bundled US examples. Sample mode never queries WatchHub.
export const sampleDestinations: Record<string, string[]> = {
  'tv/95396': ['https://tv.apple.com/show/umc.cmc.1srk2goyh2q2zdxcx605w8vtx'],
  'movie/157336': ['https://tv.apple.com/us/movie/interstellar/umc.cmc.1vrwat5k1ucm5k42q97ioqyq3'],
  'movie/24428': ['https://www.disneyplus.com/browse/entity-d2ab699b-67da-4906-a7a4-5bc542c953cf'],
  'movie/11': ['https://www.disneyplus.com/movies/star-wars-a-new-hope-episode-iv/12fVeZxD2fWJ'],
  'tv/100088': ['https://www.hbomax.com/show/93ba22b1-833e-47ba-ae94-8ee7b9eefa9a'],
  'movie/693134': ['https://www.hbomax.com/movie/f0a4f239-0b57-47e2-a39a-54fb96925e61'],
  'movie/438631': ['https://www.hbomax.com/movie/e7dc7b3a-a494-4ef1-8107-f4308aa6bbf7'],
  'movie/414906': ['https://www.hbomax.com/movie/dfa50804-e6f6-4fa2-a732-693dbc50527b'],
  'movie/155': ['https://www.hbomax.com/movie/52217243-a137-45d6-9c6a-0dfab4633034'],
  'movie/335984': [
    'https://watch.amazon.com/detail?gti=amzn1.dv.gti.c5d0912f-4e6c-46f0-9f52-bdf1f17e2841',
  ],
  'movie/141': [
    'https://watch.amazon.com/detail?gti=amzn1.dv.gti.71c16ec1-dc4a-4ef5-adcd-4db98b935b33',
    'https://www.kanopy.com/product/justwatch-15608649',
    'https://pluto.tv/on-demand/movies/donnie-darko-theatrical-cut-2001-1-1',
  ],
}
