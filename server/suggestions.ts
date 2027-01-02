import { words } from '../src/catalog.ts'

export const suggestionLimit = 5

export const normalize = (s: string) =>
  s
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')

export function rankSuggestions<T extends { title: string; popularity?: number }>(
  items: T[],
  query: string,
) {
  const term = words(query)
  const compact = term.replaceAll(' ', '')
  function relevance(title: string) {
    const text = words(title)
    const joined = text.replaceAll(' ', '')
    if (joined === compact) return 0
    if (joined.startsWith(compact)) return 1
    if (text.includes(' ' + term)) return 2
    if (joined.includes(compact)) return 3
    return 4 // Search may match alternate titles.
  }
  // Pin the most popular exact match. Other versions compete with sequels
  // by popularity so remakes don't crowd the entire list.
  const scored = items.map((item) => ({
    item,
    tier: relevance(item.title),
    popularity: item.popularity ?? 0,
  }))
  const exact = scored.filter((entry) => entry.tier === 0).sort((a, b) => b.popularity - a.popularity)
  for (const entry of exact.slice(1)) entry.tier = 1
  return scored.sort((a, b) => a.tier - b.tier || b.popularity - a.popularity).map(({ item }) => item)
}
