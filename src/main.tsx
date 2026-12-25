import { useContext, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Bookmark,
  ChevronDown,
  CirclePlay,
  Info,
  SearchX,
  Settings as Gear,
  Tv,
  TrendingUp,
} from 'lucide-react'
import '@fontsource-variable/dm-sans/index.css'
import './style.css'
import {
  freeFirst,
  matchesLimits,
  rankGenre,
  searchOrder,
  key,
  type Config,
  type Filter,
  type Limits,
  type Results,
  type Title,
} from './catalog.ts'
import {
  awards,
  genreName,
  genres,
  isAward,
  isGenre,
  type Award,
  type Genre,
} from './genres.ts'
import { get, readLocal, useData, useLocal, usePages } from './data.ts'
import { Settings } from './Settings.tsx'
import { TvTestPage } from './TvConnectionTest.tsx'
import { SearchBox } from './SearchBox.tsx'
import { TitleFilters } from './TitleFilters.tsx'
import { initialPreferences, matchesCollection, preferences, watchParams } from './services.ts'
import { Card, Failure, LibraryContext, Loading, Modal, Shelf, TitleDialog } from './Titles.tsx'

const nav = {
  discover: 'Discover',
  movie: 'Movies',
  tv: 'TV Shows',
  free: 'Included for me',
  saved: 'Watchlist',
  trending: 'Trending now',
  settings: 'Settings',
  mine: 'My Subscriptions',
  public: 'Free services',
}
type View = keyof typeof nav | 'search' | Genre | Award
type Navigate = (view: View, query?: string) => void
const suggestions = ['Dune', 'Breaking Bad', 'Inception', 'The Matrix']
const feature: Title = {
  type: 'movie',
  id: 335984,
  title: 'Blade Runner 2049',
  overview: '',
  offers: [],
  link: '',
  backdrop: '/art/gNdLJU9TxrpGx4dkZidjys3fyy0.jpg',
}
function route() {
  const params = new URLSearchParams(location.search)
  const query = params.get('q')?.trim().slice(0, 150) || ''
  const genre = params.get('genre') ?? ''
  if (!query && isGenre(genre)) return { query, view: genre }
  const award = params.get('award') ?? ''
  if (!query && isAward(award)) return { query, view: award }
  const view = params.get('view') ?? ''
  return { query, view: (query ? 'search' : Object.hasOwn(nav, view) ? view : 'discover') as View }
}

function Hero({ go }: { go: Navigate }) {
  const { open, hasOptions } = useContext(LibraryContext)
  return (
    <section className="hero">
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
        <SearchBox query="" onSearch={(term) => go('search', term)} />
        <div className="shortcuts">
          <span>Popular</span>
          <div className="popular">
            {suggestions.map((t) => (
              <button key={t} onClick={() => go('search', t)}>
                {t}
              </button>
            ))}
          </div>
          <span>Genre</span>
          <div className="genre-links" role="group" aria-label="Genre">
            {Object.keys(genres)
              .filter(isGenre)
              .map((genre) => (
                <button key={genre} onClick={() => go(genre)}>
                  {genres[genre].label}
                </button>
              ))}
            {Object.keys(awards)
              .filter(isAward)
              .map((award) => (
                <button key={award} onClick={() => go(award)}>
                  {awards[award]}
                </button>
              ))}
          </div>
        </div>
        <button className="feature" onClick={() => open(feature)}>
          <Info size={15} /> {feature.title}
        </button>
      </div>
    </section>
  )
}

function Home({ go }: { go: Navigate }) {
  const { params, prefs } = useContext(LibraryContext)
  const trending = useData<Results>('catalog?' + params)
  return (
    <>
      <Hero go={go} />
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
        {prefs.includeFree && <ServiceShelf collection="public" go={go} />}
      </div>
    </>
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
}: {
  url: string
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
        !matches.length && <Empty>No saved titles match these filters.</Empty>
      )}
    </>
  )
}

function Browse({
  view,
  query,
  go,
  setMineOnly,
}: {
  view: Exclude<View, 'discover' | 'settings'>
  query: string
  go: Navigate
  setMineOnly: (enabled: boolean) => void
}) {
  const { sample, params, hasOptions, prefs, mineOnly } = useContext(LibraryContext)
  const [limits, setLimits] = useState<Limits>(() => history.state?.limits ?? {})
  function changeLimits(next: Limits) {
    history.replaceState({ ...history.state, limits: next }, '')
    setLimits(next)
  }
  const [type, setType] = useState<Filter>(() =>
    view === 'tv' || view === 'movie' ? view : (history.state?.filter ?? 'all'),
  )
  function selectType(filter: Filter) {
    history.replaceState({ ...history.state, filter }, '')
    setType(filter)
  }
  const fixedCollection = view === 'free' || view === 'mine' || view === 'public'
  const subscriptions = view === 'mine' || (!fixedCollection && mineOnly)
  const collection = subscriptions ? 'mine' : view === 'public' ? 'public' : 'all'
  const free = fixedCollection || mineOnly
  const heading = isGenre(view)
    ? 'Popular ' + (type === 'tv' ? genreName(view, type) : genres[view].label)
    : view === 'search'
      ? 'Results for “' + query + '”'
      : isAward(view)
        ? awards[view]
        : nav[view]
  const sort = isGenre(view)
    ? rankGenre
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
        : view === 'free' && !hasOptions
          ? 'Choose your subscriptions or enable free services to see what you can watch.'
          : null
  const filters = new URLSearchParams({ query, type, free: String(free), collection })
  if (isGenre(view)) filters.set('genre', view)
  if (isAward(view)) filters.set('award', view)
  if (view === 'trending') filters.set('trending', 'true')
  if (limits.minYear) filters.set('minYear', String(limits.minYear))
  if (limits.minRating) filters.set('minRating', String(limits.minRating))
  if (limits.contentRatings?.length) filters.set('contentRatings', limits.contentRatings.join(','))
  const url = 'catalog?' + params + '&' + filters
  const showTypes = view !== 'movie' && view !== 'tv' && !isAward(view)
  const filterNote = [
    query && !free && hasOptions && 'Best match, then free',
    isAward(view) && 'Nominees, newest first',
    sample && 'Sample catalog · US',
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="wrap browse">
      <SearchBox query={query} onSearch={(term) => go('search', term)} />
      <div className="row results-head">
        <h1>{heading}</h1>
        {!fixedCollection && (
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
      <TitleFilters
        limits={limits}
        change={changeLimits}
        note={filterNote}
        medium={view === 'movie' || view === 'tv' ? view : undefined}
      >
        {showTypes &&
          (['all', 'movie', 'tv'] as const).map((t) => (
            <button key={t} aria-pressed={type === t} onClick={() => selectType(t)}>
              {t === 'all' ? 'All' : nav[t]}
            </button>
          ))}
      </TitleFilters>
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
        <ResultGrid key={url} url={url} sort={sort} limits={limits} />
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
  const [{ view, query }, setRoute] = useState(route)
  const focusAfterClear = useRef(false)
  useEffect(() => {
    if (!focusAfterClear.current) return
    focusAfterClear.current = false
    document.querySelector<HTMLInputElement>('form[role="search"] input')?.focus({ preventScroll: true })
  }, [view, query])
  const [selected, open] = useState<Title | null>(null)
  const [about, showAbout] = useState(false)
  const [stored, changePrefs, prefsFailed] = useLocal(
    'teleboom.preferences',
    initialPreferences(readLocal('teleboom.services', null)),
  )
  // Preserve the saved switch position from before it was renamed.
  const [mineOnly, setMineOnly, filterFailed] = useLocal('teleboom.freeOnly', false)
  const prefs = preferences(stored)
  const hasOptions = prefs.subscriptions.length > 0 || prefs.includeFree
  const [country, setCountry, countryFailed] = useLocal('teleboom.region', 'US')
  const region = config.regions.some((r) => r.code === country) ? country : 'US'
  const [saved, setSaved, failed] = useLocal<Title[]>('teleboom.watchlist', [])

  const go: Navigate = (next, term) => {
    // Count consecutive searches so clearing returns to the original browse page
    // while Back can still step through each individual search.
    const depth = history.state?.searchDepth ?? (history.state?.fromApp && view === 'search' ? 1 : 0)
    if (next === 'search' && !term) {
      focusAfterClear.current = true
      if (depth) {
        history.go(-depth)
      } else {
        // A directly opened results link has no previous Teleboom page.
        history.replaceState(null, '', '/')
        setRoute(route())
        window.scrollTo(0, 0)
      }
      return
    }
    const path = term
      ? '?q=' + encodeURIComponent(term)
      : isGenre(next)
        ? '?genre=' + next
        : isAward(next)
          ? '?award=' + next
          : next === 'discover'
            ? '/'
            : '?view=' + next
    if (path === location.pathname + location.search || path === location.search) return
    const hasOrigin = view !== 'search' || depth > 0
    const searchDepth = next === 'search' && hasOrigin ? depth + 1 : 0
    history.pushState({ fromApp: true, searchDepth }, '', path)
    setRoute(route())
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    function back() {
      open(null)
      showAbout(false)
      setRoute(route())
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])
  function toggle(item: Title) {
    setSaved((list) =>
      list.some((t) => key(t) === key(item))
        ? list.filter((t) => key(t) !== key(item))
        : [{ ...item, offers: [], link: '' }, ...list],
    )
  }
  function navButton(v: keyof typeof nav) {
    return (
      <button
        key={v}
        className={v}
        aria-current={view === v || (v === 'discover' && isGenre(view)) ? 'page' : undefined}
        onClick={() => go(v)}
        aria-label={nav[v]}
      >
        {v === 'saved' && <Bookmark size={18} />}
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
          <nav>{(['discover', 'movie', 'tv', 'free'] as const).map(navButton)}</nav>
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
        </div>
      </header>
      {(failed || prefsFailed || countryFailed || filterFailed) && (
        <div className="hint" role="alert">
          {'Storage unavailable. Changes will only last for this session.'}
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
        ) : (
          <Browse key={view + query} view={view} query={query} go={go} setMineOnly={setMineOnly} />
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
      {selected && <TitleDialog item={selected} close={() => open(null)} />}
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
          </div>
        </Modal>
      )}
    </LibraryContext.Provider>
  )
}

function Root() {
  const { data, error, retry } = useData<Config>('config')
  return error ? <Failure error={error} retry={retry} /> : data ? <App config={data} /> : <Loading />
}
const tvTest = new URLSearchParams(location.search).get('view') === 'tv-test'
createRoot(document.getElementById('root')!).render(tvTest ? <TvTestPage /> : <Root />)
