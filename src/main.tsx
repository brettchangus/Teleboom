import './polyfills.ts'
import { useContext, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Bookmark,
  CalendarDays,
  ChevronDown,
  CirclePlay,
  Clapperboard,
  Compass,
  Info,
  Search,
  SearchX,
  Settings as Gear,
  Tv,
  TrendingUp,
  Trophy,
} from 'lucide-react'
import '@fontsource-variable/dm-sans/index.css'
import './style.css'
import './tv.css'
import {
  freeFirst,
  matchesLimits,
  rankTitles,
  searchOrder,
  key,
  type Config,
  type Filter,
  type Limits,
  type Medium,
  type Results,
  type Sort,
  type Title,
} from './catalog.ts'
import {
  awards,
  genreName,
  isAward,
  isGenre,
  pills,
  type Award,
  type Genre,
} from './genres.ts'
import { get, readLocal, signedOut, useData, useLocal, usePages } from './data.ts'
import { readArrival, tvLink } from './account.ts'
import { loadProfile, saveToAccount, unsaved, useSynced } from './profile.ts'
import { Me } from './Me.tsx'
import { ApproveTv, SignIn } from './SignIn.tsx'
import { Settings } from './Settings.tsx'
import { isTv, startRemote } from './tv.ts'
import { SearchBox, SearchDialog } from './SearchBox.tsx'
import { GameResults, Sports } from './Sports.tsx'
import { isSport, type Sport } from './sports.ts'
import { SortButton, TitleFilters } from './TitleFilters.tsx'
import { initialPreferences, matchesCollection, preferences, watchParams } from './services.ts'
import { Card, Failure, LibraryContext, Loading, Modal, Shelf, TitleDialog } from './Titles.tsx'

const nav = {
  discover: 'Discover',
  movie: 'Movies',
  tv: 'TV Shows',
  sports: 'Sports',
  saved: 'Watchlist',
  trending: 'Trending now',
  settings: 'Settings',
  mine: 'My Subscriptions',
  public: 'Free services',
}
// Shown only in the floating bar on phones.
const tabIcons = { discover: <Compass />, movie: <Clapperboard />, tv: <Tv />, sports: <Trophy /> }
type View = keyof typeof nav | 'search' | 'person' | Genre | Award
// A genre or award opened from Movies or TV Shows stays in that tab.
type Navigate = (view: View, query?: string, tab?: Medium) => void
type Route = { query: string; view: View; tab?: Medium; person?: string; sport?: Sport }
function route(): Route {
  const params = new URLSearchParams(location.search)
  const query = params.get('q')?.trim().slice(0, 150) || ''
  if (query) return { query, view: 'search' }
  const person = params.get('person') ?? ''
  if (/^[1-9]\d{0,9}$/.test(person)) return { query, view: 'person', person }
  const name = params.get('view') ?? ''
  const tab: Medium | undefined = name === 'movie' || name === 'tv' ? name : undefined
  const sport = params.get('sport') ?? ''
  if (name === 'sports') return { query, view: name, sport: isSport(sport) ? sport : undefined }
  const genre = params.get('genre') ?? ''
  if (isGenre(genre)) return { query, view: genre, tab }
  const award = params.get('award') ?? ''
  if (isAward(award)) return { query, view: award, tab }
  return { query, view: (Object.hasOwn(nav, name) ? name : 'discover') as View, tab }
}

function GenrePills({ view, tab, go }: { view: View; tab?: Medium; go: Navigate }) {
  const { sample } = useContext(LibraryContext)
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Keep the selected pill in sight when the row is wider than the screen.
    const pill = row.current!.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!pill) return
    const el = row.current!
    el.scrollTo({ left: pill.offsetLeft - el.offsetLeft - (el.clientWidth - pill.offsetWidth) / 2 })
  }, [view])
  return (
    <div className="genre-links" role="group" aria-label="Genre" ref={row}>
      {/* The sample catalog has no holiday titles. */}
      {pills(tab, sample ? undefined : new Date()).map(({ name, label }) => (
        <button
          key={name}
          aria-pressed={tab && view === name}
          onClick={() => (tab && view === name ? go(tab) : go(name, undefined, tab))}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

// Shows the current trending titles one after another behind the search box.
function Hero({ go, trending }: { go: Navigate; trending: Title[] }) {
  const { open, hasOptions } = useContext(LibraryContext)
  const titles = trending.filter((t) => t.backdrop).slice(0, 8)
  const [turn, setTurn] = useState(0)
  const at = (turn: number): Title | undefined => titles[turn % titles.length]
  const title = at(turn)
  const next = at(turn + 1)?.backdrop
  const held = useRef(false)
  useEffect(() => {
    if (!next || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const image = new Image()
    image.src = next
    const timer = setInterval(() => {
      // Wait for a slow picture, and don't swap a title someone is about to open.
      if (image.complete && !held.current && !document.hidden) setTurn((turn) => turn + 1)
    }, 10_000)
    return () => clearInterval(timer)
  }, [next])
  const art = titles.length > 1 && turn ? [at(turn - 1)!, title!] : title ? [title] : []
  return (
    <section className="hero">
      {art.map((t) => (
        <div
          key={key(t)}
          className={t === title ? 'hero-art' : 'hero-art leaving'}
          style={{ backgroundImage: `url("${t.backdrop}")` }}
        />
      ))}
      <div className="wrap">
        <h1>
          Find where to <span>watch.</span>
        </h1>
        <p>
          {hasOptions ? (
            'Search across streaming services and see free options first.'
          ) : (
            <>
              Search across streaming services.{' '}
              <button className="setup-link" onClick={() => go('settings')}>
                Choose your services
              </button>
            </>
          )}
        </p>
        <SearchBox onSearch={(term) => go('search', term)} />
        <GenrePills view="discover" go={go} />
        {title && (
          <button
            className="feature"
            onClick={() => open(title)}
            onPointerEnter={() => (held.current = true)}
            onPointerLeave={() => (held.current = false)}
            onFocus={() => (held.current = true)}
            onBlur={() => (held.current = false)}
          >
            <Info size={15} /> {title.title}
          </button>
        )}
      </div>
    </section>
  )
}

function Home({ go }: { go: Navigate }) {
  const { params, prefs } = useContext(LibraryContext)
  const trending = useData<Results>('catalog?' + params)
  return (
    <>
      <Hero go={go} trending={trending.data?.items ?? []} />
      <div className="wrap shelves">
        {trending.error ? (
          <Failure error={trending.error} retry={trending.retry} />
        ) : !trending.data ? (
          <Loading />
        ) : (
          <Shelf
            items={trending.data.items}
            heading={
              <>
                <TrendingUp />
                Trending now
              </>
            }
            all={() => go('trending')}
          />
        )}
        {!!prefs.subscriptions.length && <ServiceShelf collection="mine" go={go} />}
        <ComingSoon />
        {prefs.includeFree && <ServiceShelf collection="public" go={go} />}
      </div>
    </>
  )
}

function ComingSoon() {
  const { params } = useContext(LibraryContext)
  const { data, error, retry } = useData<Title[]>('coming-soon?' + params)
  if (error) return <Failure error={error} retry={retry} />
  if (!data?.length) return null
  return (
    <Shelf
      items={data}
      heading={
        <>
          <CalendarDays />
          Coming soon
        </>
      }
    />
  )
}

function ServiceShelf({ collection, go }: { collection: 'mine' | 'public'; go: Navigate }) {
  const { params } = useContext(LibraryContext)
  const { data, error, retry } = useData<Results>(
    'catalog?free=true&collection=' + collection + '&' + params,
  )
  if (error) return <Failure error={error} retry={retry} />
  if (!data) return <Loading />
  if (!data.items.length) return null
  return (
    <Shelf
      items={data.items}
      heading={
        <>
          {collection === 'mine' ? <Tv /> : <CirclePlay />}
          {nav[collection]}
        </>
      }
      all={() => go(collection)}
    />
  )
}

function Empty({ children }: { children: string }) {
  return (
    <div className="message">
      <SearchX size={32} />
      <p>{children}</p>
    </div>
  )
}

function ResultGrid({
  url,
  sort,
  limits,
  mineOnly,
}: {
  url: string
  mineOnly: boolean
  sort?: (items: Title[]) => Title[]
  limits: Limits
}) {
  const { items, loading, more, next, error, retry } = usePages(url)
  return (
    <>
      {!!items.length && (
        <div className="grid">
          {(sort ? sort(items) : items).map((t) => (
            <Card item={t} key={key(t)} limits={limits} />
          ))}
        </div>
      )}
      {!items.length && !loading && !error && (
        <Empty>
          {more
            ? 'No matching titles on this page. Try the next page.'
            : mineOnly
              ? 'No matches on your subscriptions. Turn off My Subscriptions to see more.'
              : 'No matches found. Try a different title or filter.'}
        </Empty>
      )}
      {error && <Failure error={error} retry={retry} />}
      {loading && <Loading />}
      {more && (
        <button className="outline more" onClick={next}>
          Load more <ChevronDown size={16} />
        </button>
      )}
    </>
  )
}

function Watchlist({ type, mineOnly, limits }: { type: Filter; mineOnly: boolean; limits: Limits }) {
  const { saved, params } = useContext(LibraryContext)
  const [items, update] = useState<Record<string, Title>>({})
  useEffect(() => {
    const controller = new AbortController()
    const pending = saved.filter((t) => !items[key(t)])
    async function refresh() {
      while (pending.length && !controller.signal.aborted) {
        const batch = await Promise.all(
          pending.splice(0, 4).map(async (t) => {
            try {
              return await get<Title>('title/' + key(t) + '?' + params, controller.signal)
            } catch {
              return { ...t, offers: [], unavailable: true }
            }
          }),
        )
        if (!controller.signal.aborted)
          update((old) => ({ ...old, ...Object.fromEntries(batch.map((t) => [key(t), t])) }))
      }
    }
    refresh()
    return () => controller.abort()
  }, [saved, params])
  const current = saved.map((t) => items[key(t)]).filter(Boolean)
  const today = new Date().toISOString().slice(0, 10)
  const matches = current.filter(
    (t) =>
      (type === 'all' || t.type === type) &&
      (!mineOnly || matchesCollection(t, 'mine')) &&
      matchesLimits(t, limits, today),
  )
  if (!saved.length) return <Empty>Open a title and select Watchlist to save it here.</Empty>
  return (
    <>
      {matches.length > 0 && (
        <div className="grid">
          {matches.map((t) => (
            <Card item={t} key={key(t)} limits={limits} />
          ))}
        </div>
      )}
      {current.length < saved.length ? (
        <Loading />
      ) : (
        !matches.length && (
          <Empty>
            {mineOnly
              ? 'No saved titles match on your subscriptions. Turn off My Subscriptions to see more.'
              : 'No saved titles match these filters.'}
          </Empty>
        )
      )}
    </>
  )
}

function Browse({
  view,
  tab,
  query,
  person,
  go,
  setMineOnly,
}: {
  view: Exclude<View, 'discover' | 'settings' | 'sports'>
  tab?: Medium
  query: string
  person?: string
  go: Navigate
  setMineOnly: (enabled: boolean) => void
}) {
  const library = useContext(LibraryContext)
  const { sample, params, hasOptions, prefs } = library
  // Someone looking for a title wants to find it wherever it is.
  const searching = view === 'search'
  const mineOnly = library.mineOnly && !searching
  const [limits, setLimits] = useState<Limits>(() => history.state?.limits ?? {})
  const [sort, setSort] = useState<Sort>(() => history.state?.sort ?? 'popularity')
  function changeSort(next: Sort) {
    history.replaceState({ ...history.state, sort: next }, '')
    setSort(next)
  }
  useEffect(() => {
    // Back can change the filters without leaving the Movies or TV Shows tab.
    const back = () => {
      setLimits(history.state?.limits ?? {})
      setSort(history.state?.sort ?? 'popularity')
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])
  function changeLimits(next: Limits) {
    history.replaceState({ ...history.state, limits: next }, '')
    setLimits(next)
  }
  const [type, setType] = useState<Filter>(() => tab ?? history.state?.filter ?? 'all')
  function selectType(filter: Filter) {
    history.replaceState({ ...history.state, filter }, '')
    setType(filter)
  }
  const fixedCollection = view === 'mine' || view === 'public'
  const subscriptions = view === 'mine' || (!fixedCollection && mineOnly)
  const collection = subscriptions ? 'mine' : view === 'public' ? 'public' : 'all'
  const free = fixedCollection || mineOnly
  const actor = useData<{ name: string }>(person ? 'person/' + person : null)
  // Other lists have an order of their own, such as best match.
  const sortable = isGenre(view) || view === tab
  const heading = isGenre(view)
    ? (sort === 'popularity' ? 'Popular ' : '') + genreName(view, type) + (tab ? ' ' + nav[tab] : '')
    : searching
      ? 'Results for “' + query + '”'
      : isAward(view)
        ? awards[view]
        : view === 'person'
          ? (actor.data?.name ?? '')
          : nav[view]
  const order = sortable
    ? (items: Title[]) => rankTitles(items, sort)
    : query
      ? (items: Title[]) => searchOrder(items, query)
      : free && !isAward(view)
        ? freeFirst
        : undefined
  const setupMessage =
    subscriptions && !prefs.subscriptions.length
      ? 'Select at least one subscription in Settings to see titles included in your plans.'
      : view === 'public' && !prefs.includeFree
        ? 'Enable free services in Settings to see these titles.'
        : null
  const filters = new URLSearchParams({ query, type, free: String(free), collection })
  if (isGenre(view)) filters.set('genre', view)
  if (isAward(view)) filters.set('award', view)
  if (person) filters.set('person', person)
  if (sortable && sort !== 'popularity') filters.set('sort', sort)
  if (view === 'trending') filters.set('trending', 'true')
  if (limits.minYear) filters.set('minYear', String(limits.minYear))
  if (limits.minRating) filters.set('minRating', String(limits.minRating))
  if (limits.maxRuntime) filters.set('maxRuntime', String(limits.maxRuntime))
  if (limits.contentRatings?.length) filters.set('contentRatings', limits.contentRatings.join(','))
  const url = 'catalog?' + params + '&' + filters
  const showTypes = !tab && !isAward(view)
  const filterNote = [
    query && !free && hasOptions && 'Best match, then free',
    isAward(view) && 'Nominees, newest first',
    view === 'person' && 'Best known first',
    sample && 'Sample catalog · US',
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="wrap browse">
      <div className="row results-head">
        <h1>{heading}</h1>
        {!fixedCollection && !searching && (
          <button
            className="switch"
            role="switch"
            aria-checked={mineOnly}
            onClick={() => setMineOnly(!mineOnly)}
          >
            {nav.mine} <span />
          </button>
        )}
      </div>
      <TitleFilters limits={limits} change={changeLimits} note={filterNote} medium={tab}>
        {sortable && <SortButton sort={sort} change={changeSort} />}
        {tab && <GenrePills view={view} tab={tab} go={go} />}
        {showTypes &&
          (['all', 'movie', 'tv'] as const).map((t) => (
            <button key={t} aria-pressed={type === t} onClick={() => selectType(t)}>
              {t === 'all' ? 'All' : nav[t]}
            </button>
          ))}
      </TitleFilters>
      {searching && type === 'all' && <GameResults key={query} query={query} />}
      {setupMessage ? (
        <div className="message">
          <Tv size={32} />
          <p>{setupMessage}</p>
          <button className="outline" onClick={() => go('settings')}>
            <Gear size={16} />
            Choose services
          </button>
        </div>
      ) : view === 'saved' ? (
        <Watchlist key={params} type={type} mineOnly={mineOnly} limits={limits} />
      ) : (
        <ResultGrid
          key={url}
          url={url}
          sort={order}
          limits={limits}
          mineOnly={mineOnly && !fixedCollection}
        />
      )}
      {sample && query && (
        <p className="hint">
          Searching 34 sample titles.{' '}
          <a
            href={'https://www.themoviedb.org/search?query=' + encodeURIComponent(query)}
            target="_blank"
            rel="noreferrer"
          >
            Search all of TMDB ↗
          </a>
        </p>
      )}
    </div>
  )
}

function App({ config }: { config: Config }) {
  const [{ view, query, tab, person, sport }, setRoute] = useState<Route>(route)
  const [searching, search] = useState(false)
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.key !== '/' ||
        document.querySelector('dialog[open]') ||
        document.activeElement instanceof HTMLInputElement
      )
        return
      e.preventDefault()
      search(true)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  // On a TV, Back returns from a similar title to the one it was opened from.
  const [opened, setOpened] = useState<Title[]>([])
  const open = (item: Title) => setOpened((list) => (isTv ? [...list, item] : [item]))
  const [about, showAbout] = useState(false)
  const [profile, showProfile] = useState(false)
  const [stored, changePrefs, prefsFailed] = useSynced(
    'preferences',
    initialPreferences(readLocal('teleboom.services', null)),
  )
  const prefs = preferences(stored)
  // Start on when there are plans to match. The older teleboom.freeOnly setting
  // is ignored because it saved the previous off default on the first visit.
  const [mineOnly, setMineOnly, filterFailed] = useSynced(
    'mineOnly',
    prefs.subscriptions.length > 0,
  )
  const hasOptions = prefs.subscriptions.length > 0 || prefs.includeFree
  const [country, setCountry, countryFailed] = useSynced('region', 'US')
  const region = config.regions.some((r) => r.code === country) ? country : 'US'
  const [saved, setSaved, failed] = useLocal<Title[]>('teleboom.watchlist', [])
  const [notSaved, setNotSaved] = useState(false)
  useEffect(() => {
    const update = (e: Event) => setNotSaved((e as CustomEvent<boolean>).detail)
    window.addEventListener(unsaved, update)
    return () => window.removeEventListener(unsaved, update)
  }, [])

  const go: Navigate = (next, term, within) => {
    const pick = isGenre(next) ? 'genre=' + next : isAward(next) ? 'award=' + next : ''
    const path = term
      ? (next === 'person' ? '?person=' : '?q=') + encodeURIComponent(term)
      : pick
        ? '?' + (within ? 'view=' + within + '&' : '') + pick
        : next === 'discover'
          ? '/'
          : '?view=' + next
    if (path === location.pathname + location.search || path === location.search) return
    // Changing the genre within a tab keeps its filters and order.
    const { limits, sort } = (tab && (within ?? next) === tab && history.state) || {}
    history.pushState({ fromApp: true, limits, sort }, '', path)
    setRoute(route())
    window.scrollTo(0, 0)
  }
  function pickSport(next?: Sport) {
    history.pushState({ fromApp: true }, '', '?view=sports' + (next ? '&sport=' + next : ''))
    setRoute(route())
  }
  useEffect(() => {
    function back() {
      setOpened([])
      showAbout(false)
      showProfile(false)
      search(false)
      setRoute(route())
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])
  function toggle(item: Title) {
    const others = saved.filter((t) => key(t) !== key(item))
    const added = others.length === saved.length ? { ...item, offers: [], link: '' } : null
    setSaved(added ? [added, ...others] : others)
    saveToAccount('watchlist', added, key(item))
  }
  const currentTab = tab ?? (isGenre(view) || isAward(view) ? 'discover' : view)
  function navButton(v: keyof typeof tabIcons | 'saved') {
    return (
      <button
        key={v}
        className={v}
        aria-current={currentTab === v ? 'page' : undefined}
        onClick={() => go(v)}
        aria-label={nav[v]}
      >
        {v === 'saved' ? <Bookmark size={18} /> : tabIcons[v]}
        <span>{nav[v]}</span>
      </button>
    )
  }
  return (
    <LibraryContext.Provider
      value={{
        saved,
        toggle,
        open,
        openPerson: (id) => {
          setOpened([])
          go('person', String(id))
        },
        region,
        sample: config.sample,
        localTV: config.localTV,
        params: watchParams(region, prefs),
        mineOnly,
        prefs,
        hasOptions,
      }}
    >
      <header>
        <div className="wrap bar">
          <a href="/" className="brand">
            <img src="/teleboom.svg" alt="" />
            Teleboom
          </a>
          <nav>
            {(['discover', 'movie', 'tv', 'sports'] as const).map(navButton)}
            <button
              className="search"
              aria-label="Search"
              aria-haspopup="dialog"
              aria-current={view === 'search' ? 'page' : undefined}
              onClick={() => search(true)}
            >
              <Search />
              <span>Search</span>
            </button>
          </nav>
          {!config.localTV && !config.sample ? (
            <Me page={view} go={go} editing={profile} edit={showProfile} />
          ) : (
            <>
              {navButton('saved')}
              <button
                className="settings-link"
                title="Settings"
                aria-label="Settings"
                aria-current={view === 'settings' ? 'page' : undefined}
                onClick={() => go('settings')}
              >
                <Gear size={20} />
                <span>Settings</span>
              </button>
            </>
          )}
        </div>
      </header>
      {(failed || prefsFailed || countryFailed || filterFailed) && (
        <div className="hint" role="alert">
          {'Storage unavailable. Changes will only last for this session.'}
        </div>
      )}
      {notSaved && (
        <div className="hint" role="alert">
          Your last change couldn’t be saved to your account. Check your connection, then try it again.
        </div>
      )}
      <main>
        {view === 'settings' ? (
          <Settings
            prefs={prefs}
            change={changePrefs}
            setRegion={setCountry}
            region={region}
            config={config}
            failed={prefsFailed || countryFailed}
            back={() => (history.state?.fromApp ? history.back() : go('discover'))}
          />
        ) : view === 'discover' ? (
          <Home go={go} />
        ) : view === 'sports' ? (
          <Sports
            sport={sport}
            pick={pickSport}
            setMineOnly={setMineOnly}
            settings={() => go('settings')}
            canLocate={region === 'US'}
          />
        ) : (
          <Browse
            key={tab ?? view + query + (person ?? '')}
            view={view}
            tab={tab}
            query={query}
            person={person}
            go={go}
            setMineOnly={setMineOnly}
          />
        )}
      </main>
      <footer className="wrap">
        <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer">
          <img src="/tmdb.svg" alt="TMDB" />
        </a>
        <div>
          Availability by{' '}
          <a href="https://www.justwatch.com" target="_blank" rel="noreferrer">
            JustWatch
          </a>
          <br />
          This product uses the TMDB API but is not endorsed or certified by TMDB.
        </div>
        <button onClick={() => showAbout(true)}>
          <Info size={15} />
          {config.sample ? 'Sample catalog' : 'About Teleboom'}
        </button>
      </footer>
      {searching && (
        <SearchDialog
          query={query}
          onSearch={(term) => go('search', term)}
          close={() => search(false)}
        />
      )}
      {opened.map((item, i) => (
        <TitleDialog
          key={i + key(item)}
          item={item}
          close={() => setOpened((list) => list.slice(0, -1))}
        />
      ))}
      {about && (
        <Modal label="About Teleboom" close={() => showAbout(false)}>
          <div className="settings">
            <h2>About Teleboom</h2>
            <p>See which streaming services have a movie or TV show in your region.</p>
            {config.sample && (
              <>
                <h3>Sample catalog</h3>
                <p>
                  Explore 34 movies and shows with sample US listings. Availability may have changed. For
                  live results and more countries, add your TMDB read token to <code>.env.local</code>{' '}
                  and restart Teleboom.
                </p>
              </>
            )}
            <h3>Credits</h3>
            <p>
              Streaming availability by JustWatch. Some free providers require a library card or an
              account.
            </p>
            <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer">
              <img width="100" src="/tmdb.svg" alt="TMDB" />
            </a>
            <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
            <p>
              IMDb ratings: Information courtesy of IMDb (
              <a href="https://www.imdb.com" target="_blank" rel="noreferrer">
                https://www.imdb.com
              </a>
              ). Used with permission.
            </p>
          </div>
        </Modal>
      )}
    </LibraryContext.Provider>
  )
}

// Waits for the account's watchlist and settings, and gets them again whenever
// someone comes back to this device.
function AccountApp({ config }: { config: Config }) {
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const load = () => {
    setError('')
    loadProfile().then(() => setReady(true), (e) => setError(e.message))
  }
  useEffect(() => {
    load()
    const back = () => {
      if (document.visibilityState === 'visible') loadProfile().catch(() => {})
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [])
  return ready ? <App config={config} /> : error ? <Failure error={error} retry={load} /> : <Loading />
}

const arrived = readArrival(location.hash)
const scanned = /^#tv=([\w-]{43})$/.exec(location.hash)?.[1]
if (scanned) tvLink.set(scanned)
// Keep sign-in links out of the address bar and history.
if (arrived || scanned) history.replaceState(null, '', location.pathname + location.search)

function Root() {
  const { data, error, status, retry } = useData<Config>('config')
  const [arrival, setArrival] = useState(arrived)
  const [tv, setTv] = useState(scanned ?? tvLink.get())
  const again = useRef(retry)
  again.current = retry
  useEffect(() => {
    const check = () => again.current()
    window.addEventListener(signedOut, check)
    return () => window.removeEventListener(signedOut, check)
  }, [])
  if (arrival || (error && status === 401))
    return (
      <SignIn
        arrival={arrival}
        done={() => {
          setArrival(undefined)
          retry()
        }}
      />
    )
  if (tv && data && !data.localTV)
    return (
      <ApproveTv
        id={tv}
        done={() => {
          tvLink.set('')
          setTv('')
        }}
      />
    )
  if (error) return <Failure error={error} retry={retry} />
  if (!data) return <Loading />
  return data.localTV || data.sample ? <App config={data} /> : <AccountApp config={data} />
}
if (isTv) startRemote()
createRoot(document.getElementById('root')!).render(<Root />)
