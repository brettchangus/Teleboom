import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import express from 'express'
import { readGames } from '../server/sports.ts'
import { createStations, locate, showsGame } from '../server/stations.ts'
import type { LocalStation, Matchup } from '../src/sports.ts'

const program = (id: string, start: string, title: string, desc: string) =>
  `<programme start="${start} +0000" stop="${start} +0000" channel="${id}.us_locals1">\n` +
  `<title lang="en">${title}</title><desc lang="en">${desc}</desc></programme>\n`
const guide = gzipSync(
  '<tv>' +
    program('WCBS-DT', '20261227163000', 'Jets Gameday', 'Previews the Jets and the Patriots.') +
    program('WCBS-DT', '20261227170000', 'Live: The NFL Today', 'Ravens, Browns, Jets, Patriots.') +
    program('WCBS-DT', '20261227180000', 'Live: NFL Football', 'The Jets host the Patriots.') +
    program('WBBM-DT', '20261227180000', 'Live: NFL Football', 'The Ravens host the Browns.') +
    '</tv>',
)

const game = (away: string, home: string, start = '2026-12-27T18:00:00.000Z'): Matchup => ({
  start,
  timeSet: true,
  live: false,
  status: '',
  teams: [away, home].map((short) => ({ name: short, short })),
})

const event = (id: string, away: string, home: string, state = 'pre') => ({
  id,
  date: '2026-12-27T18:00Z',
  status: { type: { state } },
  competitions: [
    {
      competitors: [
        { homeAway: 'home', team: { displayName: home } },
        { homeAway: 'away', team: { displayName: away } },
      ],
      geoBroadcasts: [
        { type: { shortName: 'TV' }, market: { type: 'National' }, media: { shortName: 'CBS' } },
      ],
    },
  ],
})

test('listings match a game by both teams, sport and time', () => {
  const start = Date.parse('2026-12-27T18:00Z')
  const listing = [{ start, title: 'Live: College Football', text: 'Ohio State hosts Texas A&M.' }]
  assert.equal(showsGame(listing, 'college', game('Texas A&M', 'Ohio State')), true)
  assert.equal(showsGame(listing, 'college', game('Texas A&M', 'Michigan')), false)
  assert.equal(showsGame(listing, 'college', game('Hio State', 'Texas A&M')), false)
  assert.equal(showsGame(listing, 'nba', game('Texas A&M', 'Ohio State')), false)
  const later = game('Texas A&M', 'Ohio State', '2026-12-27T21:05:00.000Z')
  assert.equal(showsGame(listing, 'college', later), false)
})

test('a station shows its own game instead of the list', () => {
  const events = [event('1', 'Patriots', 'Jets'), event('2', 'Browns', 'Ravens')]
  const local = (home: string) =>
    new Map([
      ['CBS', { station: 'WCBS-TV', shows: (_: unknown, g: Matchup) => g.teams[1].short === home }],
    ])
  const [jets, ...others] = readGames(events, 'nfl', 'NFL', local('Jets'))
  assert.equal(others.length, 0)
  assert.equal(jets.oneOf, undefined)
  assert.equal(jets.teams[1].name, 'Jets')
  assert.deepEqual(jets.services[0].channels, ['CBS', 'WCBS-TV'])
  // Without a listing, the choices stay.
  assert.equal(readGames(events, 'nfl', 'NFL', local('Nobody'))[0].oneOf?.length, 2)
  // Once the station's game ends, the others aren't on it.
  const over = [event('1', 'Patriots', 'Jets', 'post'), events[1]]
  assert.deepEqual(readGames(over, 'nfl', 'NFL', local('Jets')), [])
})

test('PO box ZIP codes use their neighbors', () => {
  const zips: Record<string, [number, number]> = { '30303': [33, -84], '30305': [35, -86] }
  assert.deepEqual(locate(zips, '30303'), [33, -84])
  assert.deepEqual(locate(zips, '30301'), [34, -85])
  assert.equal(locate(zips, '99999'), undefined)
})

test('a ZIP code finds local stations and their games, and can be changed or removed', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'teleboom-'))
  let downloads = 0
  let failing = false
  const file = join(folder, 'stations.json')
  const { router, local, places } = createStations({
    file,
    request: (async () => {
      downloads++
      return failing ? new Response(null, { status: 503 }) : new Response(guide)
    }) as typeof fetch,
  })
  const server = express().use(router).listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  t.after(async () => {
    server.close()
    await rm(folder, { recursive: true })
  })
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const post = (body: object, headers: Record<string, string> = { 'X-Teleboom': 'tv' }) =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  const cbs = async (response: Response) =>
    ((await response.json()) as LocalStation[]).find((s) => s.network === 'CBS')

  assert.deepEqual(await (await fetch(url)).json(), [])
  assert.equal(await local(), undefined)
  assert.equal((await post({ zip: '10001' }, {})).status, 403)
  for (const zip of ['1000', 'abcde', '00000', 10001])
    assert.equal((await post({ zip })).status, 400)

  assert.deepEqual(await places(), [])
  assert.equal((await cbs(await post({ zip: '10001' })))?.id, 'WCBS-DT')
  assert.ok((await places()).includes('New York City, New York'))
  const jets = game('Patriots', 'Jets')
  const ravens = game('Browns', 'Ravens')
  let shows = (await local())!.get('CBS')!.shows
  assert.deepEqual([shows('nfl', jets), shows('nfl', ravens)], [true, false])
  await local()
  assert.equal(downloads, 1)
  // The ZIP code itself is never sent back.
  assert.doesNotMatch(await (await fetch(url)).text(), /10001/)

  assert.equal((await post({ network: 'CBS', id: 'WBBM-DT' })).status, 400)
  const other = (await cbs(await fetch(url)))!.options[1].id
  assert.equal((await cbs(await post({ network: 'CBS', id: other })))?.id, other)

  assert.equal((await cbs(await post({ zip: '60601' })))?.id, 'WBBM-DT')
  shows = (await local())!.get('CBS')!.shows
  assert.deepEqual([shows('nfl', jets), shows('nfl', ravens)], [false, true])

  failing = true
  await post({ zip: '98101' })
  assert.equal((await local())!.get('CBS')!.shows('nfl', ravens), false)

  assert.deepEqual(await (await post({ zip: '' })).json(), [])
  await assert.rejects(readFile(file))
})
