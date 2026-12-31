import { words } from './catalog.ts'
import type { Preferences } from './services.ts'

// In the order they are listed.
export const sports = { nfl: 'NFL', nba: 'NBA', mlb: 'MLB', nhl: 'NHL', college: 'College' }
export type Sport = keyof typeof sports
export const sportNames = Object.keys(sports) as Sport[]
export const isSport = (name: string): name is Sport => Object.hasOwn(sports, name)

export type Team = { name: string; short: string; logo?: string; score?: string; rank?: number }
// A service without a key can't be selected in Settings.
export type GameService = { key?: string; name: string; channels: string[] }
export type Matchup = {
  start: string
  timeSet: boolean
  live: boolean
  // The clock and period of a live game.
  status: string
  // Away, then home.
  teams: Team[]
}
export type Game = Matchup & {
  id: string
  sport: Sport
  league: string
  note?: string
  services: GameService[]
  // Blacked out where a local channel has the game.
  blackout: boolean
  // Set instead of teams when local stations each show one of several games.
  oneOf?: Matchup[]
}
// The user's station on one broadcast network, and others nearby.
export type LocalStation = {
  network: string
  id: string
  options: { id: string; name: string; place: string }[]
}

export const youtubeTV = { key: 'youtube-tv', name: 'YouTube TV' }
const hbo = { key: 'hbo', name: 'HBO MAX' }
// National channels by their ESPN names, with the services that include them at
// no extra cost. League passes, MLB Network and other add-ons are left out on
// purpose. Team channels are in server/sports.ts. YouTube TV's base plan has
// included ESPN Unlimited, and so ESPN+, since September 2026.
const channels: Record<string, { name?: string; on: { key?: string; name: string }[] }> = {
  Netflix: { on: [{ key: 'netflix', name: 'Netflix' }] },
  'Prime Video': { on: [{ key: 'prime', name: 'Amazon Prime' }] },
  'Apple TV': { on: [{ key: 'apple-tv', name: 'Apple TV' }] },
  'Apple TV+': { name: 'Apple TV', on: [{ key: 'apple-tv', name: 'Apple TV' }] },
  'HBO Max': { on: [hbo] },
  Peacock: { on: [{ name: 'Peacock' }] },
  'Paramount+': { on: [{ name: 'Paramount+' }] },
  YouTube: { on: [{ name: 'YouTube' }] },
  TNT: { on: [youtubeTV, hbo] },
  TBS: { on: [youtubeTV, hbo] },
  truTV: { on: [youtubeTV, hbo] },
  'ESPN Unlmtd': { name: 'ESPN Unlimited', on: [youtubeTV] },
  'NFL Net': { name: 'NFL Network', on: [youtubeTV] },
  FOX: { name: 'Fox', on: [youtubeTV] },
  'USA Net': { name: 'USA', on: [youtubeTV] },
  CBSSN: { name: 'CBS Sports Network', on: [youtubeTV] },
  BTN: { name: 'Big Ten Network', on: [youtubeTV] },
  ...Object.fromEntries(
    [
      ...['ABC', 'CBS', 'NBC', 'Fox', 'CW', 'ESPN', 'ESPN2', 'ESPNU', 'ESPNEWS', 'ESPN+'],
      ...['FS1', 'FS2', 'NBCSN', 'NBA TV', 'SEC Network', 'ACC Network', 'SECN+', 'ACCNX'],
    ].map((name) => [name, { on: [youtubeTV] }]),
  ),
}

export function servicesFor(names: string[]) {
  const found: GameService[] = []
  for (const channel of names) {
    if (!Object.hasOwn(channels, channel)) continue
    const { name = channel, on } = channels[channel]
    for (const service of on) {
      const match = found.find((s) => s.name === service.name)
      if (!match) found.push({ ...service, channels: [name] })
      else if (!match.channels.includes(name)) match.channels.push(name)
    }
  }
  return found
}

export function onSubscriptions(game: Game, prefs: Preferences) {
  return game.services.filter((s) => s.key && prefs.subscriptions.includes(s.key))
}

// Hundreds of college games are only on conference sites.
export const hasListing = (game: Game) => game.services.length > 0 || game.sport !== 'college'

const played = { nfl: 'football', nba: 'basketball', mlb: 'baseball', nhl: 'hockey', college: '' }
const fillers = ['game', 'games', 'vs', 'v', 'at']
// Games whose teams, league or event have words starting with each word of the
// search. Live games come first, then the soonest.
export function findGames(games: Game[], query: string, whole = false) {
  const terms = words(query)
    .split(' ')
    .filter((word) => !fillers.includes(word))
  if (terms.join('').length < 3) return []
  return games
    .filter((game) => {
      const about = [game.league, sports[game.sport], played[game.sport], game.note ?? '']
      return (game.oneOf ?? [game]).some(({ teams }) => {
        const names = words(
          [...about, ...teams.flatMap((team) => [team.name, team.short])].join(' '),
        ).split(' ')
        return terms.every((term) =>
          names.some((name) => (whole ? name === term : name.startsWith(term))),
        )
      })
    })
    .sort((a, b) => Number(b.live) - Number(a.live) || a.start.localeCompare(b.start))
}

// Today, Tomorrow or the date.
export function dayOf(start: string, now = new Date()) {
  const day = (date: Date) => date.toLocaleDateString('en-US', { dateStyle: 'full' })
  const tomorrow = new Date(now)
  tomorrow.setDate(now.getDate() + 1)
  const date = new Date(start)
  if (day(date) === day(now)) return 'Today'
  if (day(date) === day(tomorrow)) return 'Tomorrow'
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
}

const order = (game: Game) => sportNames.indexOf(game.sport)
// Live games first, then a group for each day. Leagues keep their order in each.
export function groupGames(games: Game[], now = new Date()) {
  const groups = new Map<string, Game[]>()
  const add = (label: string, game: Game) => groups.set(label, [...(groups.get(label) ?? []), game])
  games
    .filter((g) => g.live)
    .sort((a, b) => order(a) - order(b) || a.start.localeCompare(b.start))
    .forEach((g) => add('Live now', g))
  const later = games.filter((g) => !g.live).sort((a, b) => a.start.localeCompare(b.start))
  for (const game of later) add(dayOf(game.start, now), game)
  return [...groups].map(([label, list]) => ({
    label,
    games: label === 'Live now' ? list : list.sort((a, b) => order(a) - order(b)),
  }))
}
