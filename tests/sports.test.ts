import assert from 'node:assert/strict'
import test from 'node:test'
import { createSports, readGames, scheduleDates } from '../server/sports.ts'
import { groupGames, onSubscriptions, servicesFor, type Game } from '../src/sports.ts'

const event = (
  id: string,
  date: string,
  channels: string[],
  { state = 'pre', market = 'National' } = {},
) => ({
  id,
  date,
  status: { type: { state, shortDetail: '8:18 - 3rd' } },
  competitions: [
    {
      competitors: [
        { homeAway: 'home', score: '21', team: { displayName: 'Home' }, curatedRank: { current: 99 } },
        { homeAway: 'away', score: '17', team: { displayName: 'Away' }, curatedRank: { current: 3 } },
      ],
      geoBroadcasts: channels.map((shortName) => ({
        type: { shortName: 'TV' },
        market: { type: market },
        media: { shortName },
      })),
    },
  ],
})

test('games list the services that include their channels and leave out add-ons', () => {
  assert.deepEqual(servicesFor(['ABC', 'ESPN']), [
    { key: 'youtube-tv', name: 'YouTube TV', channels: ['ABC', 'ESPN'] },
  ])
  assert.deepEqual(
    servicesFor(['TBS', 'Prime Video', 'MLB.TV']).map((s) => s.key),
    ['youtube-tv', 'hbo', 'prime'],
  )
  assert.deepEqual(servicesFor(['Netflix'])[0].key, 'netflix')
  assert.deepEqual(servicesFor(['MLB.TV', 'MLB Net', 'NBA League Pass', 'constructor']), [])
  const [game] = readGames([event('1', '2026-12-27T01:00Z', ['Peacock', 'NBC'])], 'nba', 'NBA')
  const prefs = { subscriptions: ['youtube-tv'], includeFree: false }
  assert.deepEqual(
    onSubscriptions(game, prefs).map((s) => s.name),
    ['YouTube TV'],
  )
  assert.equal(game.services.length, 2)
})

test('Bay Area viewers get their teams’ games on local channels', () => {
  const warriors = (channels: string[], season = 2) => {
    const game = event('1', '2026-12-28T01:30Z', channels)
    game.competitions[0].competitors[0].team.displayName = 'Golden State Warriors'
    return { ...game, season: { type: season } }
  }
  const channels = (game: ReturnType<typeof warriors>, places?: string[]) =>
    readGames([game], 'nba', 'NBA', undefined, places)[0].services.flatMap((s) => s.channels)
  const bay = ['San Francisco, California']
  assert.deepEqual(channels(warriors([]), bay), ['NBC Sports Bay Area'])
  assert.deepEqual(channels(warriors(['NBA League Pass', 'NBA TV']), bay), ['NBC Sports Bay Area'])
  assert.deepEqual(channels(warriors(['ESPN']), bay), ['ESPN'])
  assert.deepEqual(channels(warriors([], 1), bay), [])
  assert.deepEqual(channels(warriors([]), ['New York City, New York']), [])
  assert.deepEqual(channels(warriors([])), [])
  assert.deepEqual(channels({ ...event('2', '2026-12-28T01:30Z', []), season: { type: 2 } }, bay), [])
})

test('games show the away team first and scores only while live', () => {
  const [live, later, ...rest] = readGames(
    [
      event('1', '2026-12-26T18:00Z', ['ESPN'], { state: 'in' }),
      event('2', '2026-12-27T18:00Z', ['KJZZ-TV'], { market: 'Home' }),
      event('3', '2026-12-26T12:00Z', ['ESPN'], { state: 'post' }),
    ],
    'nba',
    'NBA',
  )
  assert.equal(rest.length, 0)
  assert.deepEqual(
    live.teams.map((t) => [t.name, t.score, t.rank]),
    [
      ['Away', '17', 3],
      ['Home', '21', undefined],
    ],
  )
  assert.equal(live.status, '8:18 - 3rd')
  assert.equal(later.teams[0].score, undefined)
  assert.deepEqual(later.services, [])
})

const listed = (games: Game[]) => games.map((g) => g.oneOf?.map((o) => o.start.slice(11, 16)) ?? 'national')

test('NFL games split between local stations are listed as one', () => {
  const sunday = [
    event('1', '2026-12-27T18:00Z', ['CBS']),
    event('2', '2026-12-27T18:00Z', ['CBS']),
    event('3', '2026-12-27T21:25Z', ['CBS']),
    event('4', '2026-12-27T18:00Z', ['Fox']),
    event('5', '2026-12-27T21:05Z', ['Fox']),
    event('6', '2026-12-28T01:20Z', ['NBC']),
  ]
  const games = readGames(sunday, 'nfl', 'NFL')
  assert.deepEqual(listed(games), [['18:00', '18:00'], ['18:00', '21:05'], 'national', 'national'])
  // The last of a group still being played isn't on everywhere.
  const late = readGames(
    [
      event('1', '2026-12-27T18:00Z', ['CBS'], { state: 'post' }),
      event('2', '2026-12-27T18:00Z', ['CBS'], { state: 'in' }),
    ],
    'nfl',
    'NFL',
  )
  assert.deepEqual(listed(late), [['18:00']])
  assert.equal(late[0].live, true)
  assert.equal(late[0].id, games[0].id)
  assert.equal(late[0].oneOf?.[0].teams[0].score, '17')
})

test('NBA and MLB games split between local stations are listed as one', () => {
  const nba = (second: string) =>
    listed(
      readGames(
        [event('1', '2026-12-30T01:00Z', ['NBC']), event('2', second, ['NBC'])],
        'nba',
        'NBA',
      ),
    )
  assert.deepEqual(nba('2026-12-30T04:00Z'), [['01:00', '04:00']])
  assert.deepEqual(nba('2026-12-30T03:30Z'), ['national', 'national'])
  const mlb = ['1', '2'].map((id) => event(id, '2026-05-02T23:15Z', ['MLB.TV', id === '1' ? 'Fox' : 'FOX']))
  assert.deepEqual(listed(readGames(mlb, 'mlb', 'MLB')), [['23:15', '23:15']])
  // Cable channels aren't split.
  const cable = ['1', '2'].map((id) => event(id, '2026-12-30T01:00Z', ['ESPN']))
  assert.deepEqual(listed(readGames(cable, 'nba', 'NBA')), ['national', 'national'])
})

test('live games come first, then days with leagues in order', () => {
  const at = (hours: number) => new Date(2026, 11, 26, hours).toISOString()
  const game = (id: string, sport: Game['sport'], hours: number, live = false) =>
    ({ id, sport, start: at(hours), live }) as Game
  const groups = groupGames(
    [
      game('nhl', 'nhl', 11, true),
      game('nba', 'nba', 12, true),
      game('nba-later', 'nba', 18),
      game('nfl-later', 'nfl', 20),
      game('tomorrow', 'mlb', 36),
      game('after', 'nfl', 60),
    ],
    new Date(2026, 11, 26, 13),
  )
  assert.deepEqual(
    groups.map((g) => [g.label, ...g.games.map((x) => x.id)]),
    [
      ['Live now', 'nba', 'nhl'],
      ['Today', 'nfl-later', 'nba-later'],
      ['Tomorrow', 'tomorrow'],
      ['Monday, December 28', 'after'],
    ],
  )
})

test('schedules follow US Eastern days and survive a missing later day', async () => {
  assert.equal(scheduleDates(new Date('2026-12-27T06:30Z'))[0], '20261226')
  assert.equal(scheduleDates(new Date('2026-12-27T17:00Z'))[0], '20261227')
  assert.equal(scheduleDates(new Date('2026-12-27T17:00Z'))[6], '20270102')
  const today = scheduleDates()[0]
  const requests: string[] = []
  const reply = (failing: string) =>
    createSports(async (input) => {
      const url = String(input)
      requests.push(url)
      if (url.includes(failing)) return new Response(null, { status: 500 })
      return Response.json({
        events: url.includes(today) ? [event('1', '2026-12-27T18:00Z', ['CBS'])] : [],
      })
    })
  const games = reply('dates=' + scheduleDates()[6])
  assert.equal((await games('nfl')).games.length, 1)
  assert.equal(requests.length, 7)
  await games('nfl')
  // Only the failed day is requested again.
  assert.equal(requests.length, 8)
  await assert.rejects(reply('dates=' + today)('nfl'), /Could not load games/)
})
