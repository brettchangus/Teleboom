import type { TvSeason } from '../src/services.ts'

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const limited = (n: number) => Number.isInteger(n) && n >= 1 && n <= 999
type Episode = TvSeason['episodes'][number]
type DisneyCard = {
  selectedSeasonId: string
  seasons: { id: string; name: string }[]
  episodes: { _id: string; title: string }[]
  seoSeasons?: { seasonId: string; episodes: DisneyCard['episodes'] }[]
}
type HboSeason = {
  seasonNumber: number
  episodes: { episodeUrl: string; episodeNumber: number; title: { full: string } }[]
}
type Page = {
  stitchDocument?: { mainContent: DisneyCard[] }
  mappedData?: Record<string, HboSeason[]>
}

export function seriesId(service: string, url: string) {
  const prefix =
    service === 'disney'
      ? 'https://www.disneyplus.com/browse/entity-'
      : service === 'hbo'
        ? 'https://www.hbomax.com/show/'
        : undefined
  if (prefix && url.startsWith(prefix) && uuid.test(url.slice(prefix.length)))
    return url.slice(prefix.length)
}

// Read just the public listing for the requested show. The webOS player
// expects the episode's content ID, not the season or thumbnail ID.
async function listing(url: string, request: typeof fetch): Promise<Page> {
  const reply = await request(url, { redirect: 'error', signal: AbortSignal.timeout(8000) })
  if (!reply.ok || !reply.body) throw new Error('Provider page unavailable')
  const reader = reply.body.getReader()
  const decoder = new TextDecoder()
  let html = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      html += decoder.decode(value, { stream: true })
      if (html.length > 4_000_000) throw new Error('Provider page too large')
    }
  } finally {
    await reader.cancel()
  }
  const json = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]+?)<\/script>/)?.[1]
  if (!json) throw new Error('Missing listing')
  return JSON.parse(json).props.pageProps
}

function disneySeasons(card: DisneyCard) {
  const seasons = new Map<number, string>()
  for (const { name, id } of card.seasons) {
    const n = Number(/^Season (\d{1,3})$/.exec(name)?.[1])
    if (limited(n) && uuid.test(id)) seasons.set(n, id)
  }
  return seasons
}

function disneyEpisodes(card: DisneyCard, id: string, season: number) {
  const rows =
    card.selectedSeasonId === id
      ? card.episodes
      : card.seoSeasons?.find((s) => s.seasonId === id)?.episodes
  const result: Episode[] = []
  for (const row of rows ?? []) {
    const match = /^S(\d+):E(\d+)\s+(.+)$/.exec(row.title)
    if (!match || Number(match[1]) !== season || !uuid.test(row._id)) continue
    result.push({ number: Number(match[2]), title: match[3], tvTarget: 'page=play&id=' + row._id })
  }
  return result
}

function hboEpisodes(page: Page, id: string, season: number) {
  const seasons = new Set<number>()
  const episodes: Episode[] = []
  for (const rows of Object.values(page.mappedData ?? {})) {
    if (!Array.isArray(rows)) continue
    for (const row of rows) {
      if (!limited(row?.seasonNumber) || !Array.isArray(row.episodes)) continue
      seasons.add(row.seasonNumber)
      if (row.seasonNumber !== season) continue
      for (const ep of row.episodes) {
        const path = ep.episodeUrl?.match(/^\/show\/([^/]+)\/s(\d+)\/e(\d+)[^/]*\/([^/]+)$/)
        if (
          !path ||
          path[1] !== id ||
          Number(path[2]) !== season ||
          Number(path[3]) !== ep.episodeNumber ||
          !uuid.test(path[4])
        )
          continue
        episodes.push({ number: ep.episodeNumber, title: ep.title?.full, tvTarget: 'video-' + path[4] })
      }
    }
  }
  return { seasons: [...seasons], episodes }
}

function clean({ seasons, episodes }: TvSeason): TvSeason {
  const byNumber = new Map<number, Episode>()
  for (const ep of episodes) {
    if (!limited(ep.number) || typeof ep.title !== 'string' || !ep.title.trim()) continue
    if (byNumber.has(ep.number) && byNumber.get(ep.number)?.tvTarget !== ep.tvTarget)
      throw new Error('Conflicting episodes')
    byNumber.set(ep.number, { ...ep, title: ep.title.trim().slice(0, 150) })
  }
  if (!byNumber.size) throw new Error('No verified episodes')
  return {
    seasons: seasons.sort((a, b) => a - b),
    episodes: [...byNumber.values()].sort((a, b) => a.number - b.number),
  }
}

// Cache only the normalized episode lists and season numbers, never the pages.
export function createEpisodeLookup(request = fetch) {
  const disneyIndex = new Map<string, { expires: number; seasons: Map<number, string> }>()
  const cache = new Map<string, { expires: number; value: TvSeason }>()
  const pending = new Map<string, Promise<TvSeason>>()
  function remember(key: string, value: TvSeason) {
    if (cache.size >= 200) cache.delete(cache.keys().next().value!)
    cache.set(key, { expires: Date.now() + 900_000, value })
    return value
  }
  async function load(service: string, url: string, id: string, season: number) {
    if (service === 'hbo') {
      const page = await listing(season === 1 ? url : url + '/s' + season, request)
      return clean(hboEpisodes(page, id, season))
    }
    const getCard = async (path: string) => {
      const page = await listing(path, request)
      const card = page.stitchDocument?.mainContent.find(
        (c) => Array.isArray(c?.seasons) && Array.isArray(c.episodes),
      )
      if (!card) throw new Error('No episode listing')
      return card
    }
    const cached = disneyIndex.get(url)
    const card = cached && cached.expires > Date.now() ? undefined : await getCard(url)
    const map = card ? disneySeasons(card) : cached!.seasons
    if (card && map.size) {
      if (disneyIndex.size >= 100) disneyIndex.delete(disneyIndex.keys().next().value!)
      disneyIndex.set(url, { expires: Date.now() + 900_000, seasons: map })
    }
    const sid = map.get(season)
    if (!sid) throw new Error('Unknown season')
    const seasons = [...map.keys()]
    let episodes = card ? disneyEpisodes(card, sid, season) : []
    if (!episodes.length) {
      const selected = await getCard(url + '?season=' + sid)
      episodes = disneyEpisodes(selected, sid, season)
    }
    return clean({ seasons, episodes })
  }
  return async (service: string, url: string, season: number) => {
    const id = seriesId(service, url)
    if (!id || !limited(season)) throw new Error('Invalid season request')
    const key = url + '/' + season
    const cached = cache.get(key)
    if (cached && cached.expires > Date.now()) return cached.value
    if (!pending.has(key)) {
      pending.set(
        key,
        load(service, url, id, season)
          .then((data) => remember(key, data))
          .finally(() => pending.delete(key)),
      )
    }
    return pending.get(key)!
  }
}
