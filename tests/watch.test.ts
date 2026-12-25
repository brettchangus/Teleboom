import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import express from 'express'
import { api } from '../server/api.ts'
import { destination, watchLinks, normalizeDisney } from '../server/watch.ts'
import { launchPayload } from '../server/webos.ts'
import { watchProvider, type WatchLinks } from '../src/services.ts'

test('Watch now uses direct providers, excluding store listings and unrelated channels', () => {
  for (const kind of ['rent', 'buy'] as const)
    assert.equal(watchProvider({ kind, name: 'Apple TV', providerId: 350 }), undefined)
  for (const name of [
    'Apple TV Amazon Channel',
    'HBO Max Amazon Channel',
    'YouTube',
    'Amazon Video',
  ])
    assert.equal(watchProvider({ kind: 'flatrate', name }), undefined)
  assert.equal(watchProvider({ kind: 'included', providerId: 9, name: 'Amazon Prime' }), 'prime')
  assert.equal(
    watchProvider({ kind: 'flatrate', providerId: 2528, name: 'YouTube TV' }),
    'youtube-tv',
  )
  assert.equal(watchProvider({ kind: 'free', name: 'Kanopy' }), 'kanopy')
})

test('watch destinations require an exact provider host and title path', () => {
  const movieId = 'd2ab699b-67da-4906-a7a4-5bc542c953cf'
  const browse = 'https://www.disneyplus.com/browse/entity-' + movieId
  assert.equal(destination('movie', browse)?.[1].tvTarget, 'page=play&id=' + movieId)
  assert.equal(destination('tv', browse)?.[1].tvTarget, undefined)
  for (const url of [
    'https://evil.net/',
    'http://tv.apple.com/show/umc.cmc.1srk2goyh2q2zdxcx605w8vtx',
    'https://www.netflix.com.evil.net/title/80057281',
    'https://x@www.netflix.com/title/80057281',
    'https://www.disneyplus.com/',
    'https://www.amazon.com/dp/invalid',
    'https://www.youtube.com/results?search_query=test',
    'https://watch.amazon.com/detail?gti=javascript:alert(1)',
  ])
    assert.equal(destination('tv', url), undefined)
  assert.equal(
    destination('movie', 'https://www.amazon.com/dp/B0CN4HV16N', 'HBO Max Amazon Channel'),
    undefined,
  )
  const apple = 'umc.cmc.1srk2goyh2q2zdxcx605w8vtx'
  assert.equal(
    destination(
      'tv',
      'https://tv.apple.com/us/episode/pilot/umc.cmc.s80mx1ic96pu6ewupz8pfasf?at=tracking&showId=' +
        apple,
    )?.[1].url,
    'https://tv.apple.com/show/' + apple,
  )
  assert.equal(
    destination('tv', 'https://play.max.com/video/watch/c07ae042-082e-4b53-ba86-b6ac5e3004db')?.[1]
      .episode,
    true,
  )
})

test('exact IMDb lookup drops conflicting links, unrelated providers and untrusted query strings', async () => {
  const result = await watchLinks(
    'tv',
    { imdb: 'tt12637874' },
    new Set(['prime', 'disney']),
    'US',
    async (url) => {
      assert.equal(String(url), 'https://watchhub.strem.io/stream/series/tt12637874.json')
      return Response.json({
        streams: [
          {
            name: 'Amazon Prime Video',
            externalUrl:
              'https://watch.amazon.com/detail?gti=amzn1.dv.gti.220a83cb-b9b4-4cad-b8a0-e768bb603fa7&tag=ad',
          },
          { name: 'Disney Plus', externalUrl: 'https://www.disneyplus.com/series/one/one' },
          { name: 'Disney Plus', externalUrl: 'https://www.disneyplus.com/series/two/two' },
          { name: 'Netflix', externalUrl: 'https://www.netflix.com/title/80057281' },
        ],
      })
    },
  )
  assert.deepEqual(Object.keys(result), ['prime'])
  assert.equal(
    result.prime?.url,
    'https://watch.amazon.com/detail?gti=amzn1.dv.gti.220a83cb-b9b4-4cad-b8a0-e768bb603fa7',
  )
  assert.equal(result.prime?.tvTarget, 'amzn1.dv.gti.220a83cb-b9b4-4cad-b8a0-e768bb603fa7')
  assert.deepEqual(
    await watchLinks(
      'tv',
      { imdb: 'tt12637874' },
      new Set(['prime']),
      'US',
      async () => new Response(null, { status: 503 }),
    ),
    {},
  )
  const regional = await watchLinks(
    'tv',
    { imdb: 'tt12637874', homepage: 'https://www.amazon.com/dp/B0CN4HV16N' },
    new Set(['prime', 'disney']),
    'GB',
    async () => assert.fail(),
  )
  assert.equal(regional.prime?.tvTarget, 'B0CN4HV16N')
})

test('resolve legacy Disney and HBO links only through trusted title redirects', async () => {
  const id = 'd2ab699b-67da-4906-a7a4-5bc542c953cf'
  const old = { url: 'https://www.disneyplus.com/movies/the-avengers/abc123' }
  const redirect = (location: string) => async () =>
    new Response(null, { status: 301, headers: { location } })
  assert.equal(
    (await normalizeDisney('movie', old, redirect('/browse/entity-' + id))).tvTarget,
    'page=play&id=' + id,
  )
  assert.deepEqual(await normalizeDisney('movie', old, redirect('https://example.com/' + id)), old)
  const url = 'https://www.hbomax.com/show/' + id
  const result = await watchLinks(
    'tv',
    { homepage: 'https://www.hbo.com/game-of-thrones' },
    new Set(['hbo']),
    'US',
    async (input, options) => {
      assert.equal(input, 'https://www.hbo.com/game-of-thrones')
      assert.equal(options?.redirect, 'manual')
      return redirect(url)()
    },
  )
  assert.equal(result.hbo?.url, url)
  assert.equal(result.hbo?.tvTarget, undefined)
})

test('keep a separate episode ID only for a matching Apple TV series', async () => {
  const show = 'umc.cmc.1srk2goyh2q2zdxcx605w8vtx'
  const episode = 'umc.cmc.s80mx1ic96pu6ewupz8pfasf'
  const homepage = 'https://tv.apple.com/show/' + show
  const check = async (id: string) =>
    (
      await watchLinks(
        'tv',
        { homepage, imdb: 'tt11280740' },
        new Set(['apple-tv']),
        'US',
        async () =>
          Response.json({
            streams: [
              {
                name: 'Apple TV',
                externalUrl: 'https://tv.apple.com/us/episode/pilot/' + episode + '?showId=' + id,
              },
            ],
          }),
      )
    )['apple-tv']
  assert.equal((await check(show))?.linkedEpisode, episode)
  assert.equal((await check(show))?.url, homepage)
  assert.equal((await check(show + 'a'))?.linkedEpisode, undefined)
})

test('sample catalog returns only available offers and honors free service preferences', async (t) => {
  const server = express()
    .use('/api', api(undefined, undefined, { localTV: false }))
    .listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const watch = async (path: string): Promise<WatchLinks> =>
    (await fetch('http://127.0.0.1:' + address.port + '/api/watch/' + path)).json()
  assert.equal(
    (await watch('tv/95396'))['apple-tv']?.url,
    'https://tv.apple.com/show/umc.cmc.1srk2goyh2q2zdxcx605w8vtx',
  )
  assert.ok((await watch('movie/11')).disney)
  assert.ok((await watch('movie/693134')).hbo?.tvTarget)
  assert.ok((await watch('movie/141')).prime)
  assert.equal((await watch('movie/141')).kanopy, undefined)
  assert.ok((await watch('movie/141?includeFree=true')).kanopy)
  assert.deepEqual(await watch('movie/95396'), {})
})

test('webOS uses fixed app IDs and supplies title arguments only when requested', () => {
  assert.deepEqual(launchPayload({ app: 'apple-tv' }), { id: 'com.apple.appletv' })
  assert.deepEqual(launchPayload({ app: 'youtube-tv' }), { id: 'youtube.leanback.ytv.v1' })
  assert.deepEqual(launchPayload({ app: 'prime', target: 'B0CN4HV16N' }), {
    id: 'amazon',
    contentId: 'B0CN4HV16N',
    params: { contentTarget: 'B0CN4HV16N' },
  })
  assert.deepEqual(launchPayload({ app: 'disney', target: 'page=play&id=abc' }), {
    id: 'com.disney.disneyplus-prod',
    contentId: 'page=play&id=abc',
    params: { contentTarget: 'page=play&id=abc', handledBy: 'app' },
  })
  assert.deepEqual(launchPayload({ app: 'hbo' }), { id: 'com.wbd.stream' })
})

test('HBO MAX plays a video using the LG Search link verified on a G3', () => {
  const target = '83eca32a-12d2-4e05-8245-e17855c9e390'
  const contentId = 'bolt-video-83eca32a-12d2-4e05-8245-e17855c9e390?utm_source=universal_search'
  assert.deepEqual(launchPayload({ app: 'hbo', target }), {
    id: 'com.wbd.stream',
    contentId,
    params: { contentTarget: contentId, handledBy: 'app' },
  })
})
