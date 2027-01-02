import {
  freeFirst,
  hasReleased,
  matchesLimits,
  rankTitles,
  searchOrder,
  type Details,
  type Medium,
} from '../src/catalog.ts'
import { genreName, type Genre } from '../src/genres.ts'
import { matchesCollection, offersFor } from '../src/services.ts'
import { ApiError } from './apiError.ts'
import { awardFor, nominees } from './awards.ts'
import type { CatalogProvider, Query } from './catalogProvider.ts'
import { normalize, rankSuggestions, suggestionLimit } from './suggestions.ts'
import { tmdbPlayback } from './tmdbPlayback.ts'
import { tmdbSource } from './tmdbSource.ts'
import { tmdbTitleIds } from './titleIds.ts'
import examples from './sample.json' with { type: 'json' }

const sample: Details[] = (examples as (Omit<Details, 'cast'> & { cast: string[] })[]).map((t) => ({
  ...t,
  cast: t.cast.map((name) => ({ name })),
}))

const noActors = () => new ApiError(404, 'The sample catalog has no actor pages.')

function sampleGenre(genre: Genre, type: Medium) {
  return genre === 'sci-fi' && type === 'movie' ? 'Science Fiction' : genreName(genre, type)
}

function sampleMatches(query: string) {
  const term = normalize(query)
  return sample.filter((t) => normalize(t.title).includes(term))
}
async function sampleCatalog({
  type,
  free,
  query,
  page,
  prefs,
  collection,
  genre,
  award,
  sort,
  person,
  ...limits
}: Query) {
  if (person) throw noActors()
  const today = new Date().toISOString().slice(0, 10)
  const titles = award
    ? nominees(award).flatMap((nominee) =>
        sample
          .filter((t) => t.type + '/' + t.id === nominee[0])
          .map((t) => ({ ...t, award: awardFor(nominee) })),
      )
    : sampleMatches(query)
  const matches = titles
    .filter((t) => type === 'all' || t.type === type)
    .filter((t) => matchesLimits(t, limits, today))
    .filter(
      (t) =>
        !genre ||
        (hasReleased(t.releaseDate, today) && t.genres.includes(sampleGenre(genre, t.type))),
    )
    .map((t) => ({ ...t, offers: offersFor(t.offers, prefs) }))
    .filter((t) => !free || matchesCollection(t, collection))
  const items = genre || (sort && !query)
    ? rankTitles(matches, sort)
    : query
      ? searchOrder(matches, query)
      : free && !award
        ? freeFirst(matches)
        : matches
  return { items: items.slice((page - 1) * 20, page * 20), more: page * 20 < items.length }
}

function sampleSimilar(type: Medium, id: number, prefs: Query['prefs']) {
  const source = sample.find((t) => t.type === type && t.id === id)
  const shared = (t: Details) => t.genres.filter((genre) => source?.genres.includes(genre)).length
  const items = sample
    .filter((t) => t !== source && t.type === type && shared(t))
    .sort((a, b) => shared(b) - shared(a))
    .slice(0, 12)
  return freeFirst(items.map((t) => ({ ...t, offers: offersFor(t.offers, prefs) })))
}

export const sampleProvider: CatalogProvider = {
  titleIds: tmdbTitleIds,
  sample: true,
  source: tmdbSource,
  regions: async () => [{ code: 'US', name: 'United States' }],
  catalog: sampleCatalog,
  async suggestions(query, _region, prefs) {
    const matches = sampleMatches(query).map((t) => ({ ...t, offers: offersFor(t.offers, prefs) }))
    return rankSuggestions(matches, query).slice(0, suggestionLimit)
  },
  async details(type, id, _region, prefs) {
    const data = sample.find((t) => t.id === id && t.type === type)
    if (!data) throw new ApiError(404, 'This title is outside the sample catalog.')
    return { ...data, offers: offersFor(data.offers, prefs) }
  },
  similar: async (type, id, _region, prefs) => sampleSimilar(type, id, prefs),
  comingSoon: async () => [],
  async personName() {
    throw noActors()
  },
  ...tmdbPlayback(async (type, id, _region, prefs) =>
    offersFor(sample.find((t) => t.type === type && t.id === id)?.offers ?? [], prefs),
  ),
}
