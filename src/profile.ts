import { reloaded, signedOut, useLocal } from './data.ts'

// Signed-in people see the same watchlist and settings on every device. Each
// device works from its own copy, which is replaced whenever Teleboom opens.
const copies = {
  name: 'teleboom.name',
  icon: 'teleboom.icon',
  preferences: 'teleboom.preferences',
  mineOnly: 'teleboom.mineOnly',
  region: 'teleboom.region',
  place: 'teleboom.place',
  watchlist: 'teleboom.watchlist',
}
type Name = keyof typeof copies
type Single = Exclude<Name, 'place' | 'watchlist'>

let on = false
let changes = 0
let pending = 0
let queue = Promise.resolve()
// Sent when a change couldn't be saved to the account, and once one can again.
export const unsaved = 'teleboom:unsaved'

function keepCopy(profile: Partial<Record<Name, unknown>>) {
  try {
    for (const [name, copy] of Object.entries(copies)) {
      const value = profile[name as Name]
      if (value == null) localStorage.removeItem(copy)
      else localStorage.setItem(copy, JSON.stringify(value))
    }
  } catch {
    // The app already warns when a browser blocks storage.
  }
}

export async function loadProfile() {
  const before = changes
  const res = await fetch('/api/session/profile')
  if (res.status === 401) window.dispatchEvent(new Event(signedOut))
  if (!res.ok) throw new Error('Your account couldn’t be loaded. Please try again.')
  const profile = await res.json()
  on = true
  // Don't undo something that changed while this was loading.
  if (pending || changes !== before) return
  keepCopy(profile)
  window.dispatchEvent(new Event(reloaded))
}

async function send(body: string) {
  for (const delay of [1000, 4000, 0]) {
    try {
      const res = await fetch('/api/session/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Teleboom': 'account' },
        body,
        // Finish even if the page closes or the TV opens another app.
        keepalive: true,
      })
      if (res.ok) return true
      if (res.status === 401) window.dispatchEvent(new Event(signedOut))
      if (res.status < 500) return false
    } catch {
      // Offline. Try again.
    }
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
  }
  return false
}

// The watchlist sends one title at a time, with null to remove it.
export function saveToAccount(name: Name, value: unknown, key?: string) {
  if (!on) return
  changes++
  pending++
  const body = JSON.stringify({ name, value, key })
  queue = queue.then(async () => {
    const saved = await send(body)
    pending--
    window.dispatchEvent(new CustomEvent(unsaved, { detail: !saved }))
  })
}

// Called after signing out, so the next person doesn't see this one's things.
export function forgetProfile() {
  on = false
  keepCopy({})
}
export const allSaved = () => queue

export function useSynced<T>(name: Single, initial: T) {
  const [value, set, failed] = useLocal<T>(copies[name], initial)
  const change = (next: T) => {
    set(next)
    saveToAccount(name, next)
  }
  return [value, change, failed] as const
}
