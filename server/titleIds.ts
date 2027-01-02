import { key, legacyIdLimit, type Medium, type TitleRef } from '../src/catalog.ts'

export interface TitleIds {
  toTeleboom(type: Medium, providerId: number): number | undefined
  toProvider(type: Medium, teleboomId: number): number | undefined
  // A fresh server may need to verify a saved key before the first search.
  resolve?(type: Medium, teleboomId: number, region: string): Promise<number | undefined>
}

function validNativeId(id: number) {
  return Number.isSafeInteger(id) && id > 0 && id < legacyIdLimit
}

// TMDB and the sample snapshot share Teleboom's original numbering.
function legacyId(_type: Medium, id: number) {
  return validNativeId(id) ? id : undefined
}

export const tmdbTitleIds: TitleIds = { toTeleboom: legacyId, toProvider: legacyId }

// A null match is an explicit decision to assign a new identity. A missing
// mapping is not evidence that two titles with the same number are related.
export interface WatchmodeBinding extends TitleRef {
  tmdb: TitleRef | null
}

// Rebuild from the same bindings on every host. Allocation cannot depend on
// request order, search results, or which server first saw a title.
export function watchmodeTitleIds(bindings: Iterable<WatchmodeBinding>): TitleIds & {
  register(binding: WatchmodeBinding): void
} {
  const byNative = new Map<number, TitleRef>()
  const byPublic = new Map<string, number>()
  function register({ type, id, tmdb }: WatchmodeBinding) {
    if ((type !== 'movie' && type !== 'tv') || !validNativeId(id))
      throw new Error('Invalid Watchmode title.')
    if (tmdb !== null && (tmdb?.type !== type || !validNativeId(tmdb.id)))
      throw new Error('Invalid TMDB match for Watchmode title ' + id)
    const ref = { type, id: tmdb?.id ?? legacyIdLimit + id }
    const path = key(ref)
    const previous = byNative.get(id)
    if ((previous && key(previous) !== path) || (byPublic.has(path) && byPublic.get(path) !== id))
      throw new Error('Conflicting title mapping for ' + path)
    byNative.set(id, ref)
    byPublic.set(path, id)
  }
  for (const binding of bindings) register(binding)
  return {
    register,
    toTeleboom(type, id) {
      const ref = byNative.get(id)
      if (ref?.type === type) return ref.id
    },
    toProvider: (type, id) => byPublic.get(key({ type, id })),
  }
}
