import { ApiError } from './apiError.ts'

type Params = Record<string, string | number | undefined>

// Cache provider data before applying a household's subscriptions. Concurrent
// shelves, title dialogs and playback requests share the same in-flight work.
export function watchmodeClient(apiKey: string, request: typeof fetch) {
  const cache = new Map<string, { expires: number; value: Promise<unknown> }>()
  const waiting: Array<() => void> = []
  let active = 0
  let retryAt = 0

  async function load(url: string) {
    if (active >= 4) {
      if (waiting.length >= 64) throw new ApiError(503, 'Watchmode is busy. Try again shortly.')
      await new Promise<void>((resume) => waiting.push(resume))
    } else active++
    try {
      const limited = new ApiError(429, 'Watchmode request limit reached. Try again later.')
      if (Date.now() < retryAt) throw limited
      const response = await request(url, {
        headers: { 'X-API-Key': apiKey },
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
      })
      if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After')) || 60
        retryAt = Date.now() + Math.max(1, seconds) * 1000
        throw limited
      }
      if (response.status === 401 || response.status === 403)
        throw new ApiError(502, 'Watchmode denied access. Check the API key, plan and region.')
      if (response.status === 404) throw new ApiError(404, 'No matching Watchmode record.')
      if (!response.ok) throw new ApiError(502, 'Watchmode could not load this request.')
      const data = await response.json()
      if (!data || typeof data !== 'object' || data.success === false)
        throw new ApiError(502, 'Invalid response from Watchmode.')
      return data
    } catch (error) {
      if (error instanceof ApiError) throw error
      throw new ApiError(502, 'Could not reach Watchmode. Try again shortly.')
    } finally {
      const next = waiting.shift()
      if (next) next()
      else active--
    }
  }

  return function get<T>(path: string, params: Params = {}): Promise<T> {
    const url = new URL('https://api.watchmode.com/v1/' + path + '/')
    for (const [name, value] of Object.entries(params))
      if (value !== undefined) url.searchParams.set(name, String(value))
    const key = url.href
    const entry = cache.get(key)
    if (entry && entry.expires > Date.now()) return entry.value as Promise<T>
    if (cache.size >= 500) cache.delete(cache.keys().next().value!)
    const value = load(key).catch((error) => {
      if (cache.get(key)?.value === value) cache.delete(key)
      throw error
    })
    cache.set(key, { value, expires: Date.now() + 900_000 })
    return value
  }
}
