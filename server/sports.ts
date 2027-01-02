import { servicesFor, youtubeTV, type Game, type Sport } from '../src/sports.ts'
import { ApiError } from './apiError.ts'
import type { Local } from './stations.ts'

// ESPN's public scoreboards list each game with its channels. They need no key,
// but aren't documented and could change.
const base = 'https://site.api.espn.com/apis/site/v2/sports/'
type League = { name: string; path: string; query?: string }
const leagues: Record<Sport, League[]> = {
  nfl: [{ name: 'NFL', path: 'football/nfl' }],
  nba: [{ name: 'NBA', path: 'basketball/nba' }],
  mlb: [{ name: 'MLB', path: 'baseball/mlb' }],
  nhl: [{ name: 'NHL', path: 'hockey/nhl' }],
  college: [
    // Every top-division football game. Basketball is limited to ranked teams.
    { name: 'College football', path: 'football/college-football', query: '&groups=80&limit=200' },
    { name: 'College basketball', path: 'basketball/mens-college-basketball' },
    { name: 'Women’s college basketball', path: 'basketball/womens-college-basketball' },
  ],
}
const days = 7

type Competitor = {
  homeAway?: string
  score?: string
  curatedRank?: { current?: number }
  team?: { displayName?: string; shortDisplayName?: string; logo?: string; logoDark?: string }
}
type Event = {
  id: string
  date: string
  season?: { type?: number }
  status?: { type?: { state?: string; shortDetail?: string } }
  competitions?: {
    timeValid?: boolean
    notes?: { headline?: string }[]
    competitors?: Competitor[]
    geoBroadcasts?: {
      type?: { shortName?: string }
      market?: { type?: string }
      media?: { shortName?: string }
    }[]
  }[]
}

// Schedules use US Eastern dates. Late games run past midnight there.
export function scheduleDates(now = new Date()) {
  const eastern = new Date(now.getTime() - 5 * 3600_000).toLocaleDateString('en-CA', {
    timeZone: 'America/New_York',
  })
  return Array.from({ length: days }, (_, i) =>
    new Date(Date.parse(eastern) + i * 86_400_000).toISOString().slice(0, 10).replaceAll('-', ''),
  )
}

// Teams' logos are 500 pixels wide. Ask for a size closer to what's shown.
function logo(url?: string) {
  const path = url?.match(/^https:\/\/a\.espncdn\.com(\/i\/teamlogos\/[\w/-]+\.png)$/)?.[1]
  return path && 'https://a.espncdn.com/combiner/i?img=' + path + '&w=80&h=80'
}

// Broadcast networks split some games between their local stations. Which one a
// station shows depends on the area, so those games are listed together.
const networks = ['ABC', 'CBS', 'NBC', 'Fox']
function sharesStation(sport: Sport, first: Game, game: Game) {
  const hours = (Date.parse(game.start) - Date.parse(first.start)) / 3600_000
  if (hours < 2) return true
  // Stations show one NFL game from the 1:00 and 4:05 Eastern times. Games at
  // 4:25 are a separate national window.
  if (sport === 'nfl') return hours < 3.25
  // NBC shows the 8:00 Eastern game in the east and the 8:00 Pacific game in the
  // west. Games closer together than that are a doubleheader for everyone.
  return sport === 'nba' && hours === 3
}

// Team channels on YouTube TV's base plan, by the city of the viewer's stations.
// Teams change channels, so check these before each season.
const teamChannels: Record<string, Record<string, string>> = {
  'San Francisco, California': {
    'Golden State Warriors': 'NBC Sports Bay Area',
    'San Francisco Giants': 'NBC Sports Bay Area',
    'San Jose Sharks': 'NBC Sports California',
  },
}
// These show a team's game elsewhere while its own channel has it at home. Any
// other national channel has the game to itself.
const shared = ['NBA League Pass', 'NBA TV', 'NHL Net', 'ESPN+', 'MLB.TV', 'MLB Net', 'ESPN Unlmtd']

type Read = Game & { finished: boolean; network?: string }
function readGame(
  event: Event,
  sport: Sport,
  league: string,
  teams: Record<string, string>,
): Read | undefined {
  const game = event.competitions?.[0]
  const state = event.status?.type?.state
  if (!game || game.competitors?.length !== 2) return
  const live = state === 'in'
  const national = (game.geoBroadcasts ?? [])
    .filter((b) => b.market?.type === 'National' && b.type?.shortName !== 'Radio')
    .map((b) => b.media?.shortName ?? '')
  // ESPN leaves out some team channels, so don't wait for it to list them.
  // Preseason games often aren't on TV at all.
  const own =
    event.season?.type !== 1 && national.every((name) => shared.includes(name))
      ? game.competitors.flatMap(({ team }) => teams[team?.displayName ?? ''] ?? [])
      : []
  const services = own.length
    ? [{ ...youtubeTV, channels: [...new Set(own)] }]
    : servicesFor(national)
  const channels = [...new Set(services.flatMap((s) => s.channels))]
  return {
    id: league + event.id,
    sport,
    league,
    start: new Date(event.date).toISOString(),
    timeSet: game.timeValid !== false,
    live,
    status: live ? (event.status?.type?.shortDetail ?? 'Live') : '',
    note: game.notes?.[0]?.headline,
    teams: [...game.competitors]
      .sort((a, b) => Number(a.homeAway === 'home') - Number(b.homeAway === 'home'))
      .map(({ team, score, curatedRank }) => {
        const rank = curatedRank?.current
        const short = team?.shortDisplayName ?? team?.displayName ?? 'TBD'
        return {
          name: (sport === 'college' ? undefined : team?.displayName) ?? short,
          short,
          logo: logo(team?.logoDark ?? team?.logo),
          score: live ? score : undefined,
          rank: rank && rank <= 25 ? rank : undefined,
        }
      }),
    services,
    blackout:
      (sport === 'nhl' || sport === 'mlb') &&
      channels.length > 0 &&
      channels.every((name) => name === 'ESPN+' || name === 'ESPN Unlimited'),
    finished: state !== 'pre' && !live,
    network: channels.length === 1 && networks.includes(channels[0]) ? channels[0] : undefined,
  }
}

export function readGames(
  events: Event[],
  sport: Sport,
  league: string,
  local?: Map<string, Local>,
  places: string[] = [],
): Game[] {
  const teams = Object.assign({}, ...places.map((place) => teamChannels[place]))
  const read = events
    .flatMap((event) => readGame(event, sport, league, teams) ?? [])
    .sort((a, b) => a.start.localeCompare(b.start))
  // Group before dropping finished games, or the last of a group still being
  // played would look like it's on everywhere.
  const groups: Read[][] = []
  for (const game of read) {
    const group =
      game.network &&
      groups.find(([first]) => first.network === game.network && sharesStation(sport, first, game))
    if (group) group.push(game)
    else groups.push([game])
  }
  const published = ({ finished: _finished, network: _network, ...game }: Read): Game => game
  return groups.flatMap((group): Game[] => {
    const station = group.length > 1 ? local?.get(group[0].network!) : undefined
    const shown = station ? group.filter((game) => station.shows(sport, game)) : []
    if (shown.length)
      return shown
        .filter((game) => !game.finished)
        .map((game) => ({
          ...published(game),
          services: game.services.map((s) => ({ ...s, channels: [...s.channels, station!.station] })),
        }))
    const left = group.filter((game) => !game.finished)
    if (!left.length) return []
    const game = published(left[0])
    if (group.length === 1) return [game]
    return [
      {
        ...game,
        // Keep the same entry as games finish.
        id: group[0].id,
        live: left.some((g) => g.live),
        status: '',
        note: undefined,
        teams: [],
        oneOf: left.map(({ start, timeSet, live, status, teams }) => ({
          start,
          timeSet,
          live,
          status,
          teams,
        })),
      },
    ]
  })
}

export function createSports(request: typeof fetch = fetch) {
  const cache = new Map<string, { expires: number; value: Promise<Event[]> }>()
  function day({ path, query = '' }: League, date: string, ttl: number) {
    const url = base + path + '/scoreboard?dates=' + date + query
    const cached = cache.get(url)
    if (cached && cached.expires > Date.now()) return cached.value
    const value = request(url, { signal: AbortSignal.timeout(10_000) }).then(async (res) => {
      if (!res.ok) throw new Error('ESPN returned ' + res.status)
      const { events } = (await res.json()) as { events?: Event[] }
      return events ?? []
    })
    value.catch(() => cache.delete(url))
    if (cache.size >= 100) cache.delete(cache.keys().next().value!)
    cache.set(url, { expires: Date.now() + ttl, value })
    return value
  }
  return async (
    sport: Sport,
    stations?: () => Promise<Map<string, Local> | undefined>,
    // The cities of the viewer's stations.
    places?: string[],
  ): Promise<{ games: Game[]; local: boolean }> => {
    const dates = scheduleDates()
    const lists = await Promise.all(
      leagues[sport].map(async (league) => {
        const found = await Promise.allSettled(
          // Live scores change constantly. Later schedules rarely do.
          dates.map((date, i) => day(league, date, i < 2 ? 20_000 : 1800_000)),
        )
        if (found[0].status === 'rejected')
          throw new ApiError(502, 'Could not load games. Please try again.')
        const events = found.map((result) => (result.status === 'fulfilled' ? result.value : []))
        return (local?: Map<string, Local>) =>
          events.flatMap((list) => readGames(list, sport, league.name, local, places))
      }),
    )
    const games = lists.flatMap((read) => read())
    // Station listings are a large download. Only split games need them.
    const local = games.some((game) => game.oneOf) ? await stations?.() : undefined
    return { games: local ? lists.flatMap((read) => read(local)) : games, local: !!local }
  }
}
