import type { Config, Details, Filter, Limits, Medium, Results, Sort, Title } from '../src/catalog.ts'
import type { ImdbRating } from './imdb.ts'
import type { Award, Genre } from '../src/genres.ts'
import type { Collection, Preferences, WatchLinks } from '../src/services.ts'
import type { TitleIds } from './titleIds.ts'

export interface Query extends Limits {
  // Left out for each list's usual order.
  sort?: Sort
  trending?: boolean
  genre?: Genre
  award?: Award
  person?: number
  type: Filter
  region: string
  page: number
  query: string
  free: boolean
  prefs: Preferences
  collection: Collection
}

export type TitleLinks = {
  homepage?: string | null
  wikidata?: string | null
  imdb?: string | null
}

// Providers work in their own title IDs. The API translates both directions
// with titleIds. Person, service, episode and playback IDs are separate.
export interface CatalogProvider {
  readonly titleIds: TitleIds
  readonly sample: boolean
  readonly source: Config['source']
  regions(): Promise<Config['regions']>
  catalog(options: Query): Promise<Results>
  suggestions(query: string, region: string, prefs: Preferences): Promise<Title[]>
  details(type: Medium, id: number, region: string, prefs: Preferences): Promise<Details>
  similar(type: Medium, id: number, region: string, prefs: Preferences): Promise<Title[]>
  comingSoon(prefs: Preferences, region: string): Promise<Title[]>
  personName(id: number): Promise<{ name: string }>
  imdbRating?(type: Medium, id: number): Promise<ImdbRating | null>
  // Return only links that match current regional offers and the free services setting.
  watchLinks(type: Medium, id: number, region: string, includeFree: boolean): Promise<WatchLinks>
  netflixId(type: Medium, id: number, region: string): Promise<string | undefined>
}
