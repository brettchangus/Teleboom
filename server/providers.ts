import type { CatalogProvider } from './catalogProvider.ts'
import { sampleProvider } from './sample.ts'
import { createTmdb } from './tmdb.ts'

// Resolve once at startup so every route uses the same catalog and cache.
export function createCatalogProvider(env: NodeJS.ProcessEnv = process.env): CatalogProvider {
  const token = env.TMDB_READ_TOKEN?.trim()
  const apiKey = env.TMDB_API_KEY?.trim()
  return token || apiKey ? createTmdb(token, apiKey) : sampleProvider
}
