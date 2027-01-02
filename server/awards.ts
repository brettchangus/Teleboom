import type { Award } from '../src/genres.ts'
import { key, parseTitleKey, type Filter, type Title } from '../src/catalog.ts'
import { tmdbTitleIds, type TitleIds } from './titleIds.ts'
import lists from './awards.json' with { type: 'json' }

// Rebuilt by scripts/awards.ts. Each entry has the legacy Teleboom key, the latest year
// nominated and the latest year won, or 0. The newest nominees come first.
type Nominee = [path: string, year: number, won: number]

export function nominees(award: Award, minYear = 0, type: Filter = 'all', ids: TitleIds = tmdbTitleIds) {
  // A film is never nominated before its release, so older years can be skipped.
  // A series can return with a new season long after its last nomination.
  const list = (lists[award] as Nominee[]).filter(
    ([path, year]) =>
      (type === 'all' || path.startsWith(type + '/')) && (path.startsWith('tv/') || year >= minYear),
  )
  if (ids === tmdbTitleIds) return list
  const matches: Nominee[] = []
  for (const [path, year, won] of list) {
    const ref = parseTitleKey(path)
    if (!ref) continue
    const id = ids.toProvider(ref.type, ref.id)
    if (id !== undefined) matches.push([key({ type: ref.type, id }), year, won])
  }
  return matches
}
export function awardFor([, year, won]: Nominee): Title['award'] {
  return won ? { year, won } : { year }
}
