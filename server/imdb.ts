import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'

// IMDb publishes every title's rating in one file a day, about 9 MB, for
// personal and non-commercial use. It has no free way to look up one title.
const source = 'https://datasets.imdbws.com/title.ratings.tsv.gz'
const day = 86_400_000
const unzip = promisify(gunzip)

export type ImdbRating = { url: string; rating: number; votes: number }

export function createImdb(request = fetch) {
  let cached: { expires: number; file: Promise<Buffer> } | undefined
  async function load() {
    const res = await request(source, { signal: AbortSignal.timeout(20_000) })
    if (!res.ok) throw new Error('IMDb ratings: ' + res.status)
    return unzip(await res.arrayBuffer())
  }
  return async function rating(id?: string | null): Promise<ImdbRating | null> {
    if (!id || !/^tt\d{7,12}$/.test(id)) return null
    if (!cached || cached.expires <= Date.now()) {
      const next = { expires: Date.now() + day, file: load() }
      cached = next
      next.file.catch(() => {
        if (cached === next) cached = undefined
      })
    }
    // Searching the file takes milliseconds and far less memory than parsing it.
    const file = await cached.file
    const start = file.indexOf('\n' + id + '\t')
    if (start < 0) return null
    const end = file.indexOf('\n', start + 1)
    const row = file.toString('utf8', start + 1, end < 0 ? undefined : end)
    const [, average, votes] = row.split('\t').map(Number)
    if (!(average > 0)) return null
    return { url: 'https://www.imdb.com/title/' + id + '/', rating: average, votes }
  }
}
