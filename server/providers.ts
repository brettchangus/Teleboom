import type { CatalogProvider } from './catalogProvider.ts'
import { sampleProvider } from './sample.ts'
import { createTmdb } from './tmdb.ts'
import { createWatchmode } from './watchmode.ts'

// Resolve once at startup so every route uses the same catalog and cache.
export function createCatalogProvider(env: NodeJS.ProcessEnv = process.env): CatalogProvider {
  const catalog = env.CATALOG_PROVIDER?.trim().toLowerCase()
  if (catalog === 'watchmode') {
    const key = env.WATCHMODE_API_KEY?.trim()
    if (!key) throw new Error('Set WATCHMODE_API_KEY to use the Watchmode catalog.')
    return createWatchmode(key)
  }
  if (catalog && catalog !== 'tmdb') throw new Error('CATALOG_PROVIDER must be tmdb or watchmode.')
  const token = env.TMDB_READ_TOKEN?.trim()
  const apiKey = env.TMDB_API_KEY?.trim()
  return token || apiKey ? createTmdb(token, apiKey) : sampleProvider
}
