import { useEffect, useState } from 'react'
import { merge, type Results, type Title } from './catalog.ts'

// Teleboom online sends this with sports requests. On a home PC it's never set.
export const placeKey = 'teleboom.place'
export type Place = { zip: string; picks: Record<string, string> }

// Sent when this device's sign-in has ended.
export const signedOut = 'teleboom:signed-out'

// Sent when an account's settings replace the ones on this device.
export const reloaded = 'teleboom:reloaded'

export class RequestError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export async function get<T>(
  url: string,
  signal?: AbortSignal,
  place = readLocal<Place | null>(placeKey, null),
): Promise<T> {
  const headers: Record<string, string> = {}
  // Headers keep the ZIP code out of addresses, which servers often log.
  if (place && /^(stations|sports\/)/.test(url)) headers['X-Teleboom-Place'] = JSON.stringify(place)
  const res = await fetch('/api/' + url, { signal, headers })
  const data = await res.json()
  if (res.status === 401 && url !== 'config') window.dispatchEvent(new Event(signedOut))
  if (!res.ok) throw new RequestError(data.error ?? 'Could not load data.', res.status)
  return data as T
}

export function useData<T>(url: string | null) {
  const [result, set] = useState<{ url: string; data?: T; error?: string; status?: number }>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    get<T>(url, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) set({ url, data })
      })
      .catch((e) => {
        if (!controller.signal.aborted) set({ url, error: e.message, status: e.status })
      })
    return () => controller.abort()
  }, [url, attempt])
  return {
    ...(result?.url === url ? result : {}),
    retry: () => {
      set(undefined)
      retry(attempt + 1)
    },
  }
}

// The results view is remounted with a new key whenever its query changes.
export function usePages(url: string) {
  const [page, advance] = useState(1)
  const [items, update] = useState<Title[]>([])
  const { data, error, retry } = useData<Results>(url + '&page=' + page)
  const combined = data ? merge(items, data.items) : items
  return {
    items: combined,
    error,
    retry,
    loading: !data && !error,
    more: data?.more,
    next: () => {
      update(combined)
      advance(page + 1)
    },
  }
}

export function readLocal<T>(name: string, initial: T): T {
  try {
    return JSON.parse(localStorage.getItem(name) ?? 'null') ?? initial
  } catch {
    return initial
  }
}

export function useLocal<T>(name: string, initial: T) {
  const [value, set] = useState<T>(() => readLocal(name, initial))
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const reload = () => set(readLocal(name, initial))
    window.addEventListener(reloaded, reload)
    return () => window.removeEventListener(reloaded, reload)
  }, [name])
  useEffect(() => {
    try {
      localStorage.setItem(name, JSON.stringify(value))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [name, value])
  return [value, set, failed] as const
}
