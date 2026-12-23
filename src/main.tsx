import { useContext, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Bookmark,
  ChevronDown,
  CirclePlay,
  Globe2,
  Info,
  Search,
  SearchX,
  Settings as Gear,
  Tv,
  TrendingUp,
  X,
} from 'lucide-react'
import '@fontsource-variable/dm-sans/index.css'
import './style.css'
import { key, type Config, type Filter, type Results, type Title } from './catalog.ts'
import { get, useData, useLocal, usePages } from './data.ts'
import { Settings } from './Settings.tsx'
import { defaults, matchesCollection, preferences, watchParams } from './services.ts'
import { Card, Failure, LibraryContext, Loading, Modal, Shelf, TitleDialog } from './Titles.tsx'

const nav = {
  discover: 'Discover',
  movie: 'Movies',
  tv: 'TV Shows',
  free: 'Free to watch',
  saved: 'Watchlist',
  trending: 'Trending now',
  settings: 'Settings',
  mine: 'My Subscriptions',
  public: 'Free services',
}
type View = keyof typeof nav | 'search'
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
  const view = params.get('view') ?? ''
  return { query, view: (query ? 'search' : Object.hasOwn(nav, view) ? view : 'discover') as View }
}

function SearchBox({ query, go }: { query: string; go: Navigate }) {
  const [value, set] = useState(query)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.key !== '/' ||
        document.querySelector('dialog[open]') ||
        document.activeElement === ref.current
      )
        return
      e.preventDefault()
      ref.current?.focus()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim()) go('search', value.trim())
        else ref.current?.focus()
      }}
    >
      <Search className="magnifier" size={23} />
      <input
        type="text"
        inputMode="search"
        aria-label="Search movies and TV shows"
        ref={ref}
        placeholder="Search movies and TV shows..."
        value={value}
        maxLength={150}
        onChange={(e) => set(e.target.value)}
      />
      {value && (
        <button
          type="button"
          className="clear"
          onClick={() => {
            set('')
            ref.current?.focus()
          }}
          aria-label="Clear search"
        >
          <X size={19} />
        </button>
      )}
      <button className="action" type="submit">
        Search
      </button>
    </form>
  )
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
        <SearchBox query="" go={go} />
        <div className="popular">
          Popular
          {suggestions.map((t) => (
            <button key={t} onClick={() => go('search', t)}>
              {t}
            </button>
          ))}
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

function ResultGrid({ url, ranked }: { url: string; ranked: boolean }) {
  const { items, loading, more, next, error, retry } = usePages(url, ranked)
  return (
    <>
      {!!items.length && (
        <div className="grid">
          {items.map((t) => (
            <Card preview item={t} key={key(t)} />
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

function Watchlist({ type, mineOnly }: { type: Filter; mineOnly: boolean }) {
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
  const matches = current.filter(
    (t) => (type === 'all' || t.type === type) && (!mineOnly || matchesCollection(t, 'mine')),
  )
  if (!saved.length) return <Empty>Use the bookmark on a title to save it here.</Empty>
  return (
    <>
      {matches.length > 0 && (
        <div className="grid">
          {matches.map((t) => (
            <Card preview item={t} key={key(t)} />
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
  mineOnly,
  setMineOnly,
}: {
  view: Exclude<View, 'discover' | 'settings'>
  query: string
  go: Navigate
  mineOnly: boolean
  setMineOnly: (enabled: boolean) => void
}) {
  const { region, sample, params, hasOptions, prefs } = useContext(LibraryContext)
  const [type, setType] = useState<Filter>(view === 'tv' || view === 'movie' ? view : 'all')
  const fixedCollection = view === 'free' || view === 'mine' || view === 'public'
  const subscriptions = view === 'mine' || (!fixedCollection && mineOnly)
  const collection = subscriptions ? 'mine' : view === 'public' ? 'public' : 'all'
  const free = fixedCollection || mineOnly
  const setupMessage =
    subscriptions && !prefs.subscriptions.length
      ? 'Select at least one subscription in Settings to see titles included in your plans.'
      : view === 'public' && !prefs.includeFree
        ? 'Enable free services in Settings to see these titles.'
        : view === 'free' && !hasOptions
          ? 'Choose your subscriptions or enable free services to see what you can watch.'
          : null
  const url =
    'catalog?' + params + '&' + new URLSearchParams({ query, type, free: String(free), collection })

  return (
    <div className="wrap browse">
      <SearchBox key={query} query={query} go={go} />
      <div className="row results-head">
        <h1>{view === 'search' ? 'Results for “' + query + '”' : nav[view]}</h1>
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
      <div className="filters">
        {view !== 'movie' &&
          view !== 'tv' &&
          (['all', 'movie', 'tv'] as const).map((t) => (
            <button key={t} aria-pressed={type === t} onClick={() => setType(t)}>
              {t === 'all' ? 'All' : nav[t]}
            </button>
          ))}
        <small>
          {query && !free && hasOptions && 'Free first · '}
          {sample ? 'Sample catalog · US' : 'Streaming in ' + region}
        </small>
      </div>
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
        <Watchlist key={params} type={type} mineOnly={mineOnly} />
      ) : (
        <ResultGrid key={url} url={url} ranked={!!query || free} />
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
  const [selected, open] = useState<Title | null>(null)
  const [about, showAbout] = useState(false)
  const [stored, changePrefs, prefsFailed] = useLocal('teleboom.services', defaults)
  // Preserve the saved switch position from before it was renamed.
  const [mineOnly, setMineOnly, filterFailed] = useLocal('teleboom.freeOnly', false)
  const prefs = preferences(stored)
  const hasOptions = prefs.subscriptions.length > 0 || prefs.includeFree
  const [country, setCountry, countryFailed] = useLocal('teleboom.region', 'US')
  const region = config.regions.some((r) => r.code === country) ? country : 'US'
  const [saved, setSaved, failed] = useLocal<Title[]>('teleboom.watchlist', [])

  const go: Navigate = (next, term) => {
    const path = term ? '?q=' + encodeURIComponent(term) : next === 'discover' ? '/' : '?view=' + next
    if (path === location.pathname + location.search || path === location.search) return
    history.pushState({ fromApp: true }, '', path)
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
        aria-current={view === v ? 'page' : undefined}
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
        params: watchParams(region, prefs),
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
            className="region"
            aria-label="Watch region and data source"
            onClick={() => showAbout(true)}
          >
            <Globe2 size={18} />
            {region}
            <ChevronDown size={15} />
          </button>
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
          <Browse
            key={view + query}
            view={view}
            query={query}
            go={go}
            mineOnly={mineOnly}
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
      {selected && <TitleDialog item={selected} close={() => open(null)} />}
      {about && (
        <Modal label="Watch region" close={() => showAbout(false)}>
          <div className="settings">
            <h2>Watch region</h2>
            <p>Streaming options vary by country. Choose where you’re watching from.</p>
            <select
              aria-label="Country"
              value={region}
              disabled={config.sample}
              onChange={(e) => {
                setCountry(e.target.value)
                showAbout(false)
              }}
            >
              {config.regions.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </select>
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
createRoot(document.getElementById('root')!).render(<Root />)
