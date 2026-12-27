import assert from 'node:assert/strict'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { createImdb } from '../server/imdb.ts'

const file = gzipSync(
  'tconst\taverageRating\tnumVotes\ntt0000001\t5.7\t2251\ntt0111161\t9.3\t3278667\ntt01111612\t2.0\t9',
)

test('IMDb ratings come from one shared download and match the exact title', async () => {
  let downloads = 0
  const rating = createImdb(async () => {
    downloads++
    return new Response(file)
  })
  const [first, last] = await Promise.all([rating('tt0111161'), rating('tt01111612')])
  assert.deepEqual(first, {
    url: 'https://www.imdb.com/title/tt0111161/',
    rating: 9.3,
    votes: 3278667,
  })
  assert.equal(last?.rating, 2)
  assert.equal(await rating('tt0000011'), null)
  assert.equal(downloads, 1)
})

test('IMDb is not contacted without a valid ID, and a failed download is retried', async () => {
  let downloads = 0
  const rating = createImdb(async () =>
    ++downloads === 1 ? new Response(null, { status: 503 }) : new Response(file),
  )
  assert.equal(await rating(undefined), null)
  assert.equal(await rating('nm0000001'), null)
  assert.equal(downloads, 0)
  await assert.rejects(rating('tt0000001'))
  assert.equal((await rating('tt0000001'))?.rating, 5.7)
})
