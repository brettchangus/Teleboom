import { key as titleKey, parseTitleKey, type Title } from '../src/catalog.ts'
import { isHero, maxName, type Hero } from '../src/heroes.ts'
import { preferences, type Preferences } from '../src/services.ts'

// What an account keeps for all of its devices.
export type Profile = {
  name?: string
  icon?: Hero
  preferences?: Preferences
  mineOnly?: boolean
  region?: string
  place?: { zip: string; picks: Record<string, string> }
  watchlist?: Title[]
}

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

// Devices send one change at a time. Sending a whole watchlist would undo what
// another device added since. Returns undefined when the change isn't valid.
export function changeProfile(profile: Profile, change: unknown): Profile | undefined {
  if (!object(change)) return
  const { name, key, value } = change
  if (name === 'name')
    return typeof value === 'string' && value.length <= maxName ? { ...profile, name: value.trim() } : undefined
  if (name === 'icon') return isHero(value) ? { ...profile, icon: value } : undefined
  if (name === 'preferences') return object(value) ? { ...profile, preferences: preferences(value) } : undefined
  if (name === 'mineOnly') return typeof value === 'boolean' ? { ...profile, mineOnly: value } : undefined
  if (name === 'region')
    return typeof value === 'string' && /^[A-Z]{2}$/.test(value) ? { ...profile, region: value } : undefined
  if (name === 'place') {
    if (value === null) return { ...profile, place: undefined }
    if (!object(value) || typeof value.zip !== 'string' || !/^\d{5}$/.test(value.zip)) return
    const picks = Object.entries(object(value.picks) ? value.picks : {}).filter(
      (pick): pick is [string, string] =>
        /^[A-Z]{2,5}$/.test(pick[0]) && typeof pick[1] === 'string' && pick[1].length <= 20,
    )
    return { ...profile, place: { zip: value.zip, picks: Object.fromEntries(picks) } }
  }
  if (name === 'watchlist') {
    const ref = parseTitleKey(key)
    if (!ref) return
    const others = (profile.watchlist ?? []).filter((t) => titleKey(t) !== key)
    if (value === null) return { ...profile, watchlist: others }
    if (!object(value) || value.type !== ref.type || value.id !== ref.id || others.length >= 1000) return
    if (typeof value.title !== 'string' || typeof value.overview !== 'string') return
    return { ...profile, watchlist: [{ ...(value as unknown as Title), offers: [], link: '' }, ...others] }
  }
}
