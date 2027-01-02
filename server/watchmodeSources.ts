import type { Medium, Offer } from '../src/catalog.ts'
import { watchProvider, type WatchLinks } from '../src/services.ts'
import { destination } from './watch.ts'

export interface WatchmodeSource {
  id: number
  name: string
  type: string
  host_source_id?: number | null
  host_source?: string | null
  logo_100px?: string | null
  regions?: string[] | null
}

export interface Listing {
  source_id: number
  name: string
  type: string
  region: string
  web_url?: string | null
}

export function artwork(raw?: string | null) {
  if (!raw || !URL.canParse(raw)) return
  const url = new URL(raw)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return
  url.protocol = 'https:'
  return url.href
}

// Match the source directory by ID. A channel sold through Amazon or Apple
// does not grant access through the host's base subscription.
export function directory(rows: WatchmodeSource[], region: string) {
  const sources = new Map<number, { name: string; service: string | null; logo?: string; type: string }>()
  for (const row of rows) {
    if (!row.name || !Number.isSafeInteger(row.id) || (row.regions && !row.regions.includes(region))) continue
    const kind = row.type === 'sub' ? 'flatrate' : row.type === 'free' ? 'free' : undefined
    const service = kind && !row.host_source_id && !row.host_source
      ? watchProvider({ name: row.name, kind }) ?? null
      : null
    sources.set(row.id, { name: row.name, service, type: row.type, logo: artwork(row.logo_100px) })
  }
  return sources
}

export function listings(
  rows: Listing[], sources: ReturnType<typeof directory>, type: Medium, region: string, includeFree: boolean,
) {
  const offers = new Map<string, Offer>()
  const links: WatchLinks = {}
  for (const row of rows) {
    if (row.region !== region || !row.name || !Number.isSafeInteger(row.source_id)) continue
    const kind = row.type === 'sub' ? 'flatrate' : row.type === 'free' ? 'ads'
      : row.type === 'buy' || row.type === 'rent' ? row.type : undefined
    if (!kind || (kind === 'ads' && !includeFree)) continue
    const source = sources.get(row.source_id)
    const service = source?.type === row.type ? source.service : null
    const name = source?.name ?? row.name
    offers.set(row.source_id + '/' + kind, {
      kind, service, name, logo: source?.logo, providerId: row.source_id,
    })
    if (!service) continue
    const match = destination(type, row.web_url, name)
    if (match?.[0] === service && (!links[service] || links[service]?.episode))
      links[service] = match[1]
  }
  return { offers: [...offers.values()], links }
}

export function subscriptionIds(sources: ReturnType<typeof directory>, selected: string[]) {
  return [...sources].filter(([, s]) =>
    s.type === 'sub' && s.service && selected.includes(s.service),
  ).map(([id]) => id)
}
