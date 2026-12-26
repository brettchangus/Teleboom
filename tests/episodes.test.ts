import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEpisodeLookup, seriesId } from '../server/episodes.ts'
import { seriesPages } from '../server/watch.ts'

const simpsons = seriesPages['tv/456']
const thrones = seriesPages['tv/1399']
const one = '1a35793e-d42c-45a4-b857-d129c9f52c0f'
const two = '6912e294-abd4-41ed-bf5b-618f9ea8d369'
const pilot = 'ffb14e5a-38db-4522-a559-3cfa52bcf4df'

function page(pageProps: object) {
  return new Response(
    '<script id="__NEXT_DATA__" type="application/json">' +
      JSON.stringify({ props: { pageProps } }) +
      '</script>',
  )
}

test('Disney selects the requested season, keeps numbered episodes and caches successful results', async () => {
  const requests: string[] = []
  const lookup = createEpisodeLookup(async (url, options) => {
    assert.equal(options?.redirect, 'error')
    requests.push(String(url))
    const selected = String(url).endsWith(one)
    return page({
      stitchDocument: {
        mainContent: [
          {
            seasons: [
              { name: 'Exclusives', id: two },
              { name: 'Season 2', id: two },
              { name: 'Season 1', id: one },
            ],
            selectedSeasonId: selected ? one : two,
            episodes: [
              {
                _id: pilot,
                title: selected ? 'S1:E1 Simpsons Roasting on an Open Fire' : 'S2:E1 Next season',
              },
              { _id: two, title: 'S4:E3 Unrelated' },
              { _id: 'wrong', title: 'S1:E2 Invalid' },
            ],
          },
        ],
      },
    })
  })
  const [season, copy] = await Promise.all([
    lookup('disney', simpsons, 1),
    lookup('disney', simpsons, 1),
  ])
  assert.deepEqual(season.seasons, [1, 2])
  assert.equal(season.episodes.length, 1)
  const ep = season.episodes[0]
  assert.equal(ep.title, 'Simpsons Roasting on an Open Fire')
  assert.equal(ep.tvTarget, 'page=play&id=' + pilot)
  assert.deepEqual(copy, await lookup('disney', simpsons, 1))
  assert.deepEqual(requests, [simpsons, simpsons + '?season=' + one])
  await assert.rejects(lookup('disney', simpsons, 3))
})

test('HBO rejects episode links from other series and wrong episodes', async () => {
  const base = '/show/' + seriesId('hbo', thrones) + '/s2/e1-north-remembers/'
  const target = '0700464c-db82-4725-b1bd-e50510147bfe'
  const lookup = createEpisodeLookup(async (url) => {
    assert.equal(url, thrones + '/s2')
    return page({
      mappedData: {
        list: [
          { seasonNumber: 1, episodes: [] },
          {
            seasonNumber: 2,
            episodes: [
              {
                episodeNumber: 1,
                title: { full: 'The North Remembers' },
                episodeUrl: base + target,
              },
              { episodeNumber: 2, title: { full: 'Wrong' }, episodeUrl: base + two },
              {
                episodeNumber: 1,
                title: { full: 'Another show' },
                episodeUrl: '/show/' + one + '/s2/e1/' + two,
              },
            ],
          },
        ],
      },
    })
  })
  const result = await lookup('hbo', thrones, 2)
  assert.deepEqual(result.episodes, [{ number: 1, title: 'The North Remembers', tvTarget: 'video-' + target }])
})

test('invalid domains, services and seasons do not trigger network requests, and failures can be retried', async () => {
  let calls = 0
  const lookup = createEpisodeLookup(async () => {
    calls++
    return new Response('not a listing')
  })
  await assert.rejects(lookup('hbo', simpsons, 1))
  await assert.rejects(lookup('disney', simpsons + '?x', 1))
  await assert.rejects(lookup('disney', 'https://example.com/' + one, 1))
  await assert.rejects(lookup('hbo', thrones, -1))
  assert.equal(calls, 0)
  await assert.rejects(lookup('hbo', thrones, 1))
  await assert.rejects(lookup('hbo', thrones, 1))
  assert.equal(calls, 2)
})
