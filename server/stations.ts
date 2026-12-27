import express, { type Request } from 'express'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import { createGunzip } from 'node:zlib'
import type { LocalStation, Matchup, Sport } from '../src/sports.ts'

// Which local stations a ZIP code gets, and which games those stations show.
// On a home PC the ZIP code is saved next to the TV pairing. Online, each device
// keeps its own and sends it with the request, and it's never stored.

type Row = [network: string, id: string, name: string, place: string, lat: number, lon: number]
type Data = { stations: Row[]; zips: Record<string, [number, number]> }
type Saved = { zip: string; picks: Record<string, string> }
type Program = { start: number; title: string; text: string }
export type Local = { station: string; shows: (sport: Sport, game: Matchup) => boolean }

const networks = ['CBS', 'Fox', 'NBC', 'ABC']
// A free community guide to every US local station, rebuilt daily for the next
// few days. It's about 60 MB, so it's read as it arrives and never stored.
const guideUrl = 'https://epgshare01.online/epgshare01/epg_ripper_US_LOCALS1.xml.gz'
const suffix = '.us_locals1'
const placeHeader = 'X-Teleboom-Place'
const badZip = { error: 'Enter a 5-digit US ZIP code.' }

export function locate(zips: Data['zips'], zip: string): [number, number] | undefined {
  if (zips[zip]) return zips[zip]
  // PO box ZIP codes have no area of their own. Use the middle of their neighbors.
  const near = Object.keys(zips).filter((key) => key.startsWith(zip.slice(0, 3)))
  if (!near.length) return
  const middle = (i: 0 | 1) => near.reduce((sum, key) => sum + zips[key][i], 0) / near.length
  return [middle(0), middle(1)]
}

// The closest few stations on a network. Markets don't follow distance exactly,
// so the others are offered in Settings.
export function nearest(rows: Row[], network: string, [lat, lon]: [number, number]) {
  const east = Math.cos((lat * Math.PI) / 180)
  const distance = (row: Row) => Math.hypot(row[4] - lat, (row[5] - lon) * east)
  return rows
    .filter((row) => row[0] === network)
    .sort((a, b) => distance(a) - distance(b))
    .slice(0, 6)
}

const plain = (xml: string) =>
  xml
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:apos|#39);/g, "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ')
    .trim()

const words: Record<Sport, RegExp> = {
  nfl: /football/i,
  nba: /basketball|\bnba\b/i,
  mlb: /baseball|\bmlb\b/i,
  nhl: /hockey|\bnhl\b/i,
  college: /football|basketball/i,
}
const talk = /pregame|postgame|kickoff|\btoday\b|highlights|replay|classic/i

function readProgram(xml: string): Program | undefined {
  const title = plain(xml.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? '')
  if (talk.test(title) || !Object.values(words).some((word) => word.test(title))) return
  const at = xml.match(/start="(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d) ([+-]\d\d)(\d\d)"/)
  if (!at) return
  const [, y, m, d, h, min, s, zone, minutes] = at
  const start = Date.parse(`${y}-${m}-${d}T${h}:${min}:${s}${zone}:${minutes}`)
  return { start, title, text: plain(xml.slice(xml.indexOf('>') + 1)) }
}

export async function readGuide(chunks: AsyncIterable<Buffer>, ids: string[]) {
  const programs = new Map<string, Program[]>(ids.map((id) => [id, []]))
  const decoder = new TextDecoder()
  const end = '</programme>'
  let rest = ''
  for await (const chunk of chunks) {
    rest += decoder.decode(chunk, { stream: true })
    let from = 0
    for (let to = rest.indexOf(end); to >= 0; to = rest.indexOf(end, from)) {
      const xml = rest.slice(from, to)
      from = to + end.length
      const id = xml.match(/<programme [^>]*channel="([^"]+)"/)?.[1]
      const list = id?.endsWith(suffix) && programs.get(id.slice(0, -suffix.length))
      const program = list && readProgram(xml.slice(xml.indexOf('<programme ')))
      if (program) list.push(program)
    }
    rest = rest.slice(from)
  }
  return programs
}

const mentions = (text: string, name: string) =>
  new RegExp('(?<!\\w)' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?!\\w)', 'i').test(text)

// A station's listing names both teams. Its start can differ from kickoff.
export function showsGame(programs: Program[], sport: Sport, game: Matchup) {
  const start = Date.parse(game.start)
  return programs.some(
    (p) =>
      Math.abs(p.start - start) <= 5400_000 &&
      words[sport].test(p.title) &&
      game.teams.every((team) => mentions(p.text, team.short)),
  )
}

export function createStations({
  file = join(homedir(), '.teleboom', 'stations.json'),
  request = fetch,
}: { file?: string | null; request?: typeof fetch } = {}) {
  let data: Promise<Data> | undefined
  const load = () =>
    (data ??= import('./stations.json', { with: { type: 'json' } }).then(
      (module) => module.default as unknown as Data,
    ))

  async function saved(req?: Request): Promise<Saved | undefined> {
    try {
      const value = JSON.parse(file ? await readFile(file, 'utf8') : (req?.get(placeHeader) ?? ''))
      if (/^\d{5}$/.test(value.zip)) return { zip: String(value.zip), picks: value.picks ?? {} }
    } catch {
      // Nothing saved yet, or it's damaged. Entering the ZIP code fixes both.
    }
  }
  async function save(file: string, value: Saved) {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    await writeFile(file + '.tmp', JSON.stringify(value), { mode: 0o600 })
    await rename(file + '.tmp', file)
  }

  async function stations(req?: Request): Promise<LocalStation[]> {
    const choice = await saved(req)
    if (!choice) return []
    const { stations, zips } = await load()
    const at = locate(zips, choice.zip)
    if (!at) return []
    return networks.map((network) => {
      const options = nearest(stations, network, at).map(([, id, name, place]) => ({
        id,
        name,
        place,
      }))
      return {
        network,
        options,
        id: options.find((o) => o.id === choice.picks[network])?.id ?? options[0].id,
      }
    })
  }

  async function places(req?: Request) {
    const list = await stations(req)
    return [...new Set(list.map((s) => s.options.find((o) => o.id === s.id)!.place))]
  }

  type Guide = Map<string, Program[]>
  let guide: { key: string; expires: number; tag?: string; value: Promise<Guide> } | undefined
  function programs(ids: string[]) {
    const key = ids.join()
    const old = guide?.key === key ? guide : undefined
    if (old && old.expires > Date.now()) return old.value
    const next: NonNullable<typeof guide> = {
      key,
      expires: Date.now() + 3 * 3600_000,
      value: Promise.resolve(new Map()),
    }
    next.value = (async () => {
      try {
        const res = await request(guideUrl, {
          headers: {
            'User-Agent': 'Teleboom/1.0',
            ...(old?.tag && { 'If-None-Match': old.tag }),
          },
          signal: AbortSignal.timeout(120_000),
        })
        next.tag = res.headers.get('etag') ?? undefined
        if (res.status === 304 && old) {
          next.tag = old.tag
          return await old.value
        }
        if (!res.ok || !res.body) throw new Error('Guide returned ' + res.status)
        const unzipped = Readable.fromWeb(res.body as never)
        const gunzip = createGunzip()
        unzipped.on('error', (e) => gunzip.destroy(e))
        return await readGuide(unzipped.pipe(gunzip), ids)
      } catch {
        // Keep the last listings and try again soon.
        next.expires = Date.now() + 600_000
        next.tag = old?.tag
        return old ? old.value : new Map()
      }
    })()
    guide = next
    return next.value
  }

  // Undefined until a ZIP code is saved.
  async function local(req?: Request): Promise<Map<string, Local> | undefined> {
    const list = await stations(req)
    if (!list.length) return
    const found = await Promise.race([
      programs(list.map((s) => s.id)),
      // Show the games without local listings if the guide is slow.
      // Online, work stops after the response, so give it time to finish.
      wait<Guide>(file ? 8000 : 25_000, new Map(), { ref: false }),
    ])
    return new Map(
      list.map(({ network, id, options }) => [
        network,
        {
          station: options.find((o) => o.id === id)!.name,
          shows: (sport, game) => showsGame(found.get(id) ?? [], sport, game),
        },
      ]),
    )
  }

  const router = express.Router()
  router.use((req, res, next) => {
    // Other websites can't send this header, so they can't change the setting.
    if (req.method !== 'GET' && (!req.is('application/json') || req.get('X-Teleboom') !== 'tv'))
      return res.status(403).json({ error: 'Open Teleboom to change your local stations.' })
    res.set('Cache-Control', 'no-store')
    next()
  })
  router.use(express.json({ limit: '1kb' }))
  router.get('/', async (req, res) => {
    const list = await stations(req)
    if (!list.length && req.get(placeHeader) && !file) return res.status(400).json(badZip)
    res.json(list)
  })
  router.post('/', async (req, res) => {
    if (!file) return res.status(404).json({ error: 'Unknown request.' })
    const { zip, network, id } = req.body ?? {}
    if (zip === '') await rm(file, { force: true })
    else if (typeof zip === 'string') {
      if (!/^\d{5}$/.test(zip) || !locate((await load()).zips, zip))
        return res.status(400).json(badZip)
      await save(file, { zip, picks: {} })
    } else {
      const choice = await saved()
      const station = (await stations()).find((s) => s.network === network)
      if (!choice || !station?.options.some((o) => o.id === id))
        return res.status(400).json({ error: 'Choose a station from the list.' })
      await save(file, { ...choice, picks: { ...choice.picks, [network]: id } })
    }
    res.json(await stations())
  })
  return { router, local, places }
}
