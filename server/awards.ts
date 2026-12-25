import type { Award } from '../src/genres.ts'
import type { Filter, Title } from '../src/catalog.ts'
import lists from './awards.json' with { type: 'json' }

// Rebuilt by scripts/awards.ts. Each entry has the TMDB path, the latest year
// nominated and the latest year won, or 0. The newest nominees come first.
type Nominee = [path: string, year: number, won: number]

export function nominees(award: Award, minYear = 0, type: Filter = 'all') {
  // A film is never nominated before its release, so older years can be skipped.
  // A series can return with a new season long after its last nomination.
  return (lists[award] as Nominee[]).filter(
    ([path, year]) =>
      (type === 'all' || path.startsWith(type + '/')) && (path.startsWith('tv/') || year >= minYear),
  )
}
export function awardFor([, year, won]: Nominee): Title['award'] {
  return won ? { year, won } : { year }
}
