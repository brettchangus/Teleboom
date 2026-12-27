import type { Title, Upcoming } from './catalog.ts'
import { brand, services, type Preferences } from './services.ts'

export type Release = { type: number; release_date: string; note?: string }

// TMDB names the service in a release's note, which people type by hand.
const others = [
  'Hulu',
  'Peacock',
  'Paramount+',
  'Starz',
  'MGM+',
  'AMC+',
  'Shudder',
  'MUBI',
  'Crunchyroll',
  'Tubi',
  'The Roku Channel',
]
function named(note: string) {
  const id = brand(note)
  const service = services.find((s) => [s.name, ...s.aliases].some((n) => brand(n) === id))
  if (service) return { name: service.name, service: service.key }
  const name = others.find((n) => brand(n) === id)
  return name ? { name } : undefined
}

// Digital (4) and TV (6) releases that are still to come, the person's services
// first. A digital release without a service is usually to rent or buy.
export function upcomingFor(
  releases: Release[],
  listed: { streaming: string[]; any: boolean },
  prefs: Preferences,
  today: string,
): Upcoming[] {
  const streaming = new Set(listed.streaming.map((name) => named(name)?.name))
  const found = new Map<string, Upcoming>()
  for (const { type, release_date, note = '' } of releases.toSorted((a, b) =>
    a.release_date.localeCompare(b.release_date),
  )) {
    if (type !== 4 && type !== 6) continue
    const date = release_date.slice(0, 10)
    if (date < today) continue
    // Such as "Netflix (extended version)" or "Hulu / Netflix".
    const matches = note
      .replace(/\(.*?\)/g, '')
      .split('/')
      .flatMap((part) => named(part) ?? [])
    for (const match of matches) {
      if (streaming.has(match.name) || found.has(match.name)) continue
      const mine = !!match.service && prefs.subscriptions.includes(match.service)
      found.set(match.name, { ...match, date, mine })
    }
    if (!matches.length && type === 4 && !listed.any && !found.has('Digital'))
      found.set('Digital', { name: 'Digital', date, mine: false })
  }
  return [...found.values()].sort(bySoonest)
}

export function bySoonest(a: Upcoming, b: Upcoming) {
  return Number(b.mine) - Number(a.mine) || a.date.localeCompare(b.date)
}

// The date worth showing on a tile: none once the title is already streaming,
// unless it's coming to one of the person's services for the first time.
export function nextUp({ upcoming, offers }: Pick<Title, 'upcoming' | 'offers'>) {
  const next = upcoming?.[0]
  if (!next || offers.some((o) => o.kind === 'included')) return
  return next.mine || offers.every((o) => o.kind === 'rent' || o.kind === 'buy') ? next : undefined
}

export function shortDate(date: string, now = new Date()) {
  const day = new Date(date)
  const far = day.getTime() - now.getTime() > 300 * 86_400_000
  return day.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: far ? 'numeric' : undefined,
    timeZone: 'UTC',
  })
}
