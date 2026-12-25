import { useEffect, useState } from 'react'
import { merge, type Results, type Title } from './catalog.ts'

export async function get<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch('/api/' + url, { signal })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error ?? 'Could not load data.')
  return data as T
}

export function useData<T>(url: string | null) {
  const [result, set] = useState<{ url: string; data?: T; error?: string }>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    get<T>(url, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) set({ url, data })
      })
      .catch((e) => {
        if (!controller.signal.aborted) set({ url, error: e.message })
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
    try {
      localStorage.setItem(name, JSON.stringify(value))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [name, value])
  return [value, set, failed] as const
}
