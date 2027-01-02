import express from 'express'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { TitleLinks } from './catalogProvider.ts'
import { isTitleId, type Medium } from '../src/catalog.ts'
import { findTelevisions, isLocalTv } from './discovery.ts'
import { tvApps } from '../src/tvApps.ts'
import { TvError, webos, type Pairing } from './webos.ts'
import { watchHub } from './watch.ts'
import type { TvSeason, WatchLinks } from '../src/services.ts'
import type { BrowserAccess } from './browserAccess.ts'

type Lookup = (type: Medium, id: number, region: string) => Promise<string | undefined>
type Claim = { rank: string; mainsnak: { datavalue?: { value?: string } } }

async function wikidataIds(entity: string, request: typeof fetch) {
  const response = await request(
    'https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=' +
      entity +
      '&property=P1874&format=json',
    {
      headers: { 'User-Agent': 'Teleboom/1.0 (personal title search; local webOS remote)' },
      signal: AbortSignal.timeout(6000),
    },
  )
  if (!response.ok) throw new Error('Lookup failed')
  const data = (await response.json()) as { claims?: { P1874?: Claim[] } }
  if (!data.claims) throw new Error('Missing Wikidata claims')
  const claims = (data.claims.P1874 ?? []).filter((c) => c.rank !== 'deprecated')
  const preferred = claims.filter((c) => c.rank === 'preferred')
  return new Set(
    (preferred.length ? preferred : claims)
      .map((c) => c.mainsnak.datavalue?.value)
      .filter((id): id is string => typeof id === 'string' && /^\d{5,12}$/.test(id)),
  )
}

// Only accept title URLs for automatic playback. A /watch/ link can select a
// particular episode, and should only be used when supplied by the viewer.
function titleId(link: unknown) {
  if (typeof link !== 'string') return
  const match = netflixUrl.exec(link.trim())
  if (match?.[1].toLowerCase() === 'title') return match[2]
}

async function watchHubIds(type: Medium, imdb: string, request: typeof fetch) {
  const ids = new Set<string>()
  for (const offer of await watchHub(type, imdb, request)) {
    const id = titleId(offer.externalUrl)
    if (id) ids.add(id)
  }
  return ids
}

export async function netflixId(type: Medium, links: TitleLinks, request = fetch) {
  const direct = titleId(links.homepage)
  if (direct) return direct
  const lookups: Promise<Set<string>>[] = []
  if (links.imdb && /^tt\d{7,12}$/.test(links.imdb))
    lookups.push(watchHubIds(type, links.imdb, request))
  if (links.wikidata && /^Q[1-9]\d*$/.test(links.wikidata))
    lookups.push(wikidataIds(links.wikidata, request))

  // One provider may be offline or have no listing. When both return
  // candidates, only an ID supported by both is eligible for autoplay.
  let matches: Set<string> | undefined
  let failed = false
  for (const result of await Promise.allSettled(lookups)) {
    if (result.status === 'rejected') failed = true
    else if (result.value.size)
      matches = matches ? new Set([...matches].filter((id) => result.value.has(id))) : result.value
  }
  if (!matches && failed) throw new Error('Netflix lookup unavailable')
  if (matches?.size === 1) return [...matches][0]
}

const netflixUrl =
  /^https?:\/\/(?:www\.)?netflix\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(title|watch)\/(\d{5,12})(?:[/?#]|$)/i
export function parseNetflixLink(value: string) {
  const input = value.trim()
  if (/^\d{5,12}$/.test(input)) return input
  if (/^https:\/\//i.test(input)) return netflixUrl.exec(input)?.[2]
}

export function lgRouter(
  lookup: Lookup,
  options: {
    file?: string
    home?: BrowserAccess
    command?: typeof webos
    discover?: typeof findTelevisions
    links?: (type: Medium, id: number, region: string) => Promise<WatchLinks>
    episodes?: (id: number, service: string, region: string, season: number) => Promise<TvSeason>
  } = {},
) {
  const router = express.Router()
  const file = options.file ?? join(homedir(), '.teleboom', 'lg-tv.json')
  const command = options.command ?? webos
  const discover = options.discover ?? findTelevisions
  const resolved = new Map<string, { id: string; expires: number }>()
  let busy = false

  async function saved(): Promise<Pairing | null> {
    try {
      const device = JSON.parse(await readFile(file, 'utf8'))
      if (!isLocalTv(device.address) || !device.clientKey || !device.fingerprint) throw new Error()
      return device
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw new TvError('Could not read the saved TV pairing. Forget this TV and pair again.')
    }
  }

  // Home mode sets homeClient only on requests accepted by its subnet-restricted
  // LAN listener: true for other devices, false for the PC itself.
  const home = options.home
  router.use((req, res, next) => {
    const host = req.get('host') ?? ''
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')
    const origin = req.get('origin')
    const allowed = res.locals.homeClient !== undefined
      ? home &&
        req.protocol + '://' + host === home.origin &&
        (req.method === 'GET' || origin === home.origin)
      : local && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)
    if (
      !allowed ||
      (origin && origin !== req.protocol + '://' + host) ||
      (req.method !== 'GET' && (!req.is('application/json') || req.get('X-Teleboom') !== 'tv'))
    ) {
      return res
        .status(403)
        .json({ error: 'Open Teleboom on the host computer to control the TV.' })
    }
    res.set('Cache-Control', 'no-store')
    next()
  })
  router.use(express.json({ limit: '2kb' }))
  if (home) {
    // The paired TV can open its own apps without scanning a code.
    router.use(async (req, res, next) => {
      if (res.locals.homeClient) {
        const device = await saved().catch(() => null)
        res.locals.pairedTv = !!device && device.address === req.socket.remoteAddress
      }
      next()
    })
    router.use(home.guard)
  }
  router.get('/', async (_req, res) => {
    const device = await saved()
    const access = res.locals.homeClient
      ? { remote: true, connected: true }
      : home
        ? { homeUrl: home.origin, phones: home.phones() }
        : {}
    res.json({ address: device?.address ?? null, ...access })
  })
  router.post('/discover', async (_req, res) => {
    res.json({ addresses: await discover() })
  })
  router.post('/resolve', async (req, res) => {
    const { type, id, region = 'US' } = req.body ?? {}
    if ((type !== 'movie' && type !== 'tv') || !isTitleId(id) ||
        typeof region !== 'string' || !/^[A-Z]{2}$/.test(region))
      return res.status(400).json({ error: 'Invalid title.' })
    try {
      const key = region + '/' + type + '/' + id
      const cached = resolved.get(key)
      if (cached && cached.expires > Date.now()) return res.json({ netflixId: cached.id })
      const match = await lookup(type, id, region)
      if (match) {
        if (resolved.size >= 300) resolved.delete(resolved.keys().next().value!)
        resolved.set(key, { id: match, expires: Date.now() + 900_000 })
      }
      res.json({ netflixId: match ?? null })
    } catch {
      res.status(502).json({ error: 'Netflix title lookup is temporarily unavailable.' })
    }
  })
  router.post(['/pair', '/forget', '/launch'], async (req, res) => {
    if (busy) return res.status(409).json({ error: 'Another TV request is in progress.' })
    busy = true
    try {
      if (req.path === '/forget') {
        home?.revoke()
        await rm(file, { force: true })
        return res.json({ address: null })
      }
      if (req.path === '/pair') {
        const address = req.body?.address
        if (!isLocalTv(address))
          return res.status(400).json({ error: 'Enter a local IPv4 address.' })
        const device = await command(address)
        home?.revoke()
        await mkdir(dirname(file), { recursive: true, mode: 0o700 })
        await writeFile(file + '.tmp', JSON.stringify(device), { mode: 0o600 })
        await rename(file + '.tmp', file)
        return res.json({ address: device.address })
      }
      const device = await saved()
      if (!device) return res.status(409).json({ error: 'Pair your LG TV first.' })
      if (req.body?.service !== undefined) {
        const { service, type, id, region, appOnly } = req.body
        if (typeof service !== 'string' || !Object.hasOwn(tvApps, service))
          return res.status(400).json({ error: 'Unsupported TV service.' })
        const app = service as keyof typeof tvApps
        if (appOnly === true) {
          await command(device, { app })
          return res.json({ accepted: true, appOnly: true })
        }
        if (
          (type !== 'movie' && type !== 'tv') ||
          !isTitleId(id) ||
          typeof region !== 'string' ||
          !/^[A-Z]{2}$/.test(region)
        )
          return res.status(400).json({ error: 'Invalid title or region.' })
        // Resolve the approved target on the server. Client-provided URLs and IDs are never forwarded.
        const { season, episode, linkedEpisode } = req.body
        let target: string | undefined
        if (season !== undefined || episode !== undefined) {
          if (
            type !== 'tv' ||
            ![season, episode].every((n) => Number.isInteger(n) && n >= 1 && n <= 999)
          )
            return res.status(400).json({ error: 'Invalid episode.' })
          const list = await options.episodes?.(id, service, region, season)
          target = list?.episodes.find((e) => e.number === episode)?.tvTarget
        } else {
          const link = (await options.links?.(type, id, region))?.[service]
          if (linkedEpisode === true && type === 'tv')
            target = link?.episode ? link.tvTarget : undefined
          else if (!link?.episode) target = link?.tvTarget
        }
        if (!target)
          return res
            .status(409)
            .json({ error: 'No direct TV link for this title. Open the app instead.' })
        if (res.destroyed) return
        await command(device, { app, target })
        return res.json({ accepted: true, appOnly: false })
      }
      const id =
        typeof req.body?.netflixId === 'string' ? parseNetflixLink(req.body.netflixId) : undefined
      if (!id && req.body?.appOnly !== true)
        return res.status(400).json({ error: 'Enter a Netflix title link or numeric ID.' })
      await command(device, id)
      res.json({ accepted: true, netflixId: id })
    } finally {
      busy = false
    }
  })
  const handleError: express.ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(502).json({
      error: error instanceof TvError ? error.message : 'Could not complete the TV request.',
    })
  }
  router.use(handleError)
  return router
}
