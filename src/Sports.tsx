import { useContext, useEffect, useState } from 'react'
import { Settings as Gear, SearchX, Tv } from 'lucide-react'
import { get } from './data.ts'
import { services } from './services.ts'
import {
  dayOf,
  findGames,
  groupGames,
  hasListing,
  onSubscriptions,
  sportNames,
  sports,
  type Game,
  type GameService,
  type Matchup,
  type Sport,
} from './sports.ts'
import { Failure, LibraryContext, Loading } from './Titles.tsx'
import { isTv, openApp } from './tv.ts'
import type { AppRequest } from './tvApps.ts'

const sites: Record<string, string> = {
  netflix: 'https://www.netflix.com/',
  'youtube-tv': 'https://tv.youtube.com/',
  hbo: 'https://play.hbomax.com/',
  prime: 'https://www.primevideo.com/',
  'apple-tv': 'https://tv.apple.com/',
}

type Listing = { games?: Game[]; local?: boolean; error?: string }

// Loads each sport on its own so one slow league doesn't hold up the rest, and
// keeps scores current while the page is visible.
function useGames(wanted: Sport[]) {
  const [lists, update] = useState<Partial<Record<Sport, Listing>>>({})
  const [attempt, retry] = useState(0)
  const names = wanted.join()
  useEffect(() => {
    const controller = new AbortController()
    function load() {
      if (document.hidden) return
      for (const sport of names.split(',').filter(Boolean) as Sport[]) {
        get<{ games: Game[]; local: boolean }>('sports/' + sport, controller.signal)
          .then((list) => update((old) => ({ ...old, [sport]: list })))
          .catch((e) => {
            if (controller.signal.aborted) return
            // Keep showing the last scores if an update fails.
            update((old) => (old[sport]?.games ? old : { ...old, [sport]: { error: e.message } }))
          })
      }
    }
    load()
    const timer = setInterval(load, 30_000)
    document.addEventListener('visibilitychange', load)
    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [names, attempt])
  const shown = wanted.map((sport) => lists[sport])
  return {
    games: shown.flatMap((list) => list?.games ?? []),
    local: shown.some((list) => list?.local),
    loading: shown.some((list) => !list),
    error: shown.find((list) => list?.error)?.error,
    retry: () => {
      update({})
      retry(attempt + 1)
    },
  }
}

// Search looks through every sport, so it reuses the schedules for a while.
const schedules = new Map<Sport, { expires: number; games: Promise<Game[]> }>()
function schedule(sport: Sport) {
  const saved = schedules.get(sport)
  if (saved && saved.expires > Date.now()) return saved.games
  const games = get<{ games: Game[] }>('sports/' + sport).then((list) => list.games)
  games.catch(() => schedules.delete(sport))
  schedules.set(sport, { expires: Date.now() + 5 * 60_000, games })
  return games
}

// Titles don't wait for these, and still appear if games can't be loaded.
export function useSchedules(wanted: boolean) {
  const [lists, update] = useState<Partial<Record<Sport, Game[]>>>({})
  useEffect(() => {
    if (!wanted) return
    let current = true
    for (const sport of sportNames)
      schedule(sport)
        .then((games) => current && update((old) => ({ ...old, [sport]: games })))
        .catch(() => {})
    return () => {
      current = false
    }
  }, [wanted])
  return sportNames.flatMap((sport) => lists[sport] ?? []).filter(hasListing)
}

const firstGames = 3
export function GameResults({ query }: { query: string }) {
  const [all, showAll] = useState(false)
  const found = findGames(useSchedules(true), query)
  // Keep the scores current for just the sports that match.
  const { games, local } = useGames(sportNames.filter((name) => found.some((g) => g.sport === name)))
  const latest = new Map(games.map((game) => [game.id, game]))
  if (!found.length) return null
  return (
    <section className="games game-results">
      <h2>Games</h2>
      <div>
        {found.slice(0, all ? undefined : firstGames).map((game) => (
          <GameCard
            key={game.id}
            game={latest.get(game.id) ?? game}
            shown={game.services}
            local={local}
            dated
          />
        ))}
      </div>
      {found.length > firstGames && !all && (
        <button className="outline" onClick={() => showAll(true)}>
          Show all {found.length} games
        </button>
      )}
    </section>
  )
}

function Service({ service, game }: { service: GameService; game: Game }) {
  const [error, setError] = useState('')
  const logo = services.find((s) => s.key === service.key)?.logo
  const channels = service.channels.filter((name) => name !== service.name).join(', ')
  const content = (
    <>
      {logo && <img src={logo} alt="" />}
      <span>
        {service.name}
        {channels && <small>{channels}</small>}
      </span>
    </>
  )
  if (!service.key) return <div className="game-service">{content}</div>
  const label =
    'Open ' +
    [service.name, channels].filter(Boolean).join(', ') +
    ' for ' +
    (game.oneOf ? 'your local game' : game.teams.map((team) => team.name).join(' at '))
  if (!isTv)
    return (
      <a
        className="game-service"
        href={sites[service.key]}
        target="_blank"
        rel="noreferrer"
        aria-label={label}
      >
        {content}
      </a>
    )
  function open() {
    setError('')
    const app = service.key === 'netflix' ? undefined : { app: service.key as AppRequest['app'] }
    openApp(app).catch((e) => setError(e.message))
  }
  return (
    <>
      <button className="game-service" onClick={open} aria-label={label}>
        {content}
      </button>
      {error && (
        <p className="game-error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}

export function When({ game, dated }: { game: Matchup; dated?: boolean }) {
  if (game.live) return <b>{game.status || 'Live'}</b>
  return (
    <time dateTime={game.start}>
      {dated && dayOf(game.start) + ' · '}
      {game.timeSet
        ? new Date(game.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
        : 'Time to be decided'}
    </time>
  )
}

function GameCard({
  game,
  shown,
  local,
  dated,
}: {
  game: Game
  shown: GameService[]
  local: boolean
  dated?: boolean
}) {
  return (
    <article className="game">
      <div className="game-head">
        <span>{game.league}</span>
        {!game.oneOf ? <When game={game} dated={dated} /> : dated && <time>{dayOf(game.start)}</time>}
      </div>
      {game.teams.map((team, i) => (
        <div className="team" key={i}>
          {team.logo ? <img src={team.logo} alt="" loading="lazy" /> : <i />}
          {team.rank && <small>{team.rank}</small>}
          <strong>{team.name}</strong>
          {team.score && <b>{team.score}</b>}
        </div>
      ))}
      {game.oneOf && (
        <>
          <strong>Your local game</strong>
          <p className="game-note">
            {local
              ? 'One of these. Your station’s listings don’t say which yet.'
              : 'Your station picks one of these for your area.'}
          </p>
          <ul>
            {game.oneOf.map((option, i) => (
              <li key={i}>
                <span>
                  {option.teams.map((t) => [t.short, t.score].filter(Boolean).join(' ')).join(' at ')}
                </span>
                <When game={option} />
              </li>
            ))}
          </ul>
        </>
      )}
      {game.note && <p className="game-note">{game.note}</p>}
      <div className="game-services">
        {shown.map((service) => (
          <Service key={service.name} service={service} game={game} />
        ))}
        {!shown.length && <small>Local channels or a league add-on only</small>}
      </div>
      {game.blackout && !!shown.length && (
        <p className="game-note">Blacked out in the teams’ home areas</p>
      )}
    </article>
  )
}

export function Sports({
  sport,
  pick,
  setMineOnly,
  settings,
  canLocate,
}: {
  sport?: Sport
  pick: (sport?: Sport) => void
  setMineOnly: (enabled: boolean) => void
  settings: () => void
  canLocate: boolean
}) {
  const { prefs, mineOnly } = useContext(LibraryContext)
  const { games, local, loading, error, retry } = useGames(sport ? [sport] : sportNames)
  const listed = games
    .map((game) => ({ game, shown: mineOnly ? onSubscriptions(game, prefs) : game.services }))
    .filter(({ game, shown }) => shown.length || (!mineOnly && hasListing(game)))
  const shownFor = new Map(listed.map(({ game, shown }) => [game, shown]))
  const groups = groupGames(listed.map(({ game }) => game))
  const setup = mineOnly && !prefs.subscriptions.length
  return (
    <div className="wrap browse">
      <div className="row results-head">
        <h1>{sport ? sports[sport] : 'Live sports'}</h1>
        <button
          className="switch"
          role="switch"
          aria-checked={mineOnly}
          onClick={() => setMineOnly(!mineOnly)}
        >
          My Subscriptions <span />
        </button>
      </div>
      <div className="genre-links" role="group" aria-label="Sport">
        {sportNames.map((name) => (
          <button
            key={name}
            aria-pressed={sport === name}
            onClick={() => pick(sport === name ? undefined : name)}
          >
            {sports[name]}
          </button>
        ))}
      </div>
      {setup ? (
        <div className="message">
          <Tv size={32} />
          <p>Select at least one subscription in Settings to see games included in your plans.</p>
          <button className="outline" onClick={settings}>
            <Gear size={16} />
            Choose services
          </button>
        </div>
      ) : (
        <>
          {canLocate && !local && listed.some(({ game }) => game.oneOf) && (
            <p className="local-prompt">
              Add your ZIP code to see which regional games you get.
              <button className="outline" onClick={settings}>
                <Gear size={16} />
                Add ZIP code
              </button>
            </p>
          )}
          {groups.map(({ label, games }) => (
            <section className="games" key={label}>
              <h2 className={label === 'Live now' ? 'live' : undefined}>{label}</h2>
              <div>
                {games.map((game) => (
                  <GameCard
                    key={game.id}
                    game={game}
                    shown={shownFor.get(game)!}
                    local={local}
                  />
                ))}
              </div>
            </section>
          ))}
          {error && <Failure error={error} retry={retry} />}
          {loading && <Loading />}
          {!groups.length && !loading && !error && (
            <div className="message">
              <SearchX size={32} />
              <p>
                {games.length && mineOnly
                  ? 'No games on your subscriptions in the next week. Turn off My Subscriptions to see more.'
                  : 'No games in the next week.'}
              </p>
            </div>
          )}
          {!!groups.length && <p className="hint">Next 7 days on US channels. Scores by ESPN.</p>}
        </>
      )}
    </div>
  )
}
