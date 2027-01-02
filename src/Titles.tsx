import { createContext, Fragment, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Bookmark,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  LoaderCircle,
  Play,
  Star,
  Video,
  X,
} from 'lucide-react'
import {
  duration,
  key,
  labels,
  offerGroups,
  posterTag,
  type Config,
  type Title,
  type Details,
  type Limits,
  type Upcoming,
} from './catalog.ts'
import { useData } from './data.ts'
import { nextUp, shortDate } from './upcoming.ts'
import {
  serviceCount,
  services,
  subscription,
  watchProvider,
  type Preferences,
  type WatchLinks,
} from './services.ts'
import { WatchOnTv } from './LgTv.tsx'
import { isTv, opensApps } from './tv.ts'

// From server/imdb.ts.
type ImdbRating = { url: string; rating: number; votes: number }

type Library = {
  mineOnly: boolean
  prefs: Preferences
  hasOptions: boolean
  params: string
  region: string
  source: Config['source']
  sample: boolean
  localTV: boolean
  saved: Title[]
  toggle: (item: Title) => void
  open: (item: Title) => void
  openSearch: () => void
  openPerson: (id: number) => void
}
export const LibraryContext = createContext<Library>(null!)

export function Failure({ error, retry }: { error: string; retry: () => void }) {
  return (
    <div className="message" role="alert">
      <p>{error}</p>
      <button className="outline" onClick={retry}>
        Try again
      </button>
    </div>
  )
}

export function Loading() {
  return (
    <div className="message" role="status">
      <LoaderCircle className="spin" aria-label="Loading" />
    </div>
  )
}

function Save({ item }: { item: Title }) {
  const { saved, toggle } = useContext(LibraryContext)
  const active = saved.some((t) => key(t) === key(item))
  const title = active
    ? 'Remove ' + item.title + ' from watchlist'
    : 'Add ' + item.title + ' to watchlist'
  return (
    <button
      className="outline save"
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={() => toggle(item)}
    >
      {active ? <Check size={18} /> : <Bookmark size={18} />}
      {active ? 'In watchlist' : 'Watchlist'}
    </button>
  )
}

function Imdb({ url, rating, votes }: ImdbRating) {
  const text = (
    <>
      <b>IMDb</b> {rating.toFixed(1)}
    </>
  )
  // The TV app has no browser to open links in.
  if (isTv) return <span className="rating">{text}</span>
  return (
    <span className="rating">
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        title={votes.toLocaleString('en-US') + ' IMDb votes'}
      >
        {text}
      </a>
    </span>
  )
}

export function Meta({
  item,
  minYear,
  imdb,
}: {
  item: Title
  minYear?: number
  // Set in the details window, which names the source of each rating.
  imdb?: ImdbRating | null
}) {
  const { source } = useContext(LibraryContext)
  const seasonYear = item.latestSeasonDate?.slice(0, 4)
  const matchedSeason = minYear && seasonYear && Number(item.year ?? 0) < minYear
  return (
    <div className="meta">
      {!!item.rating && (
        <span className="rating">
          <Star size={13} fill="currentColor" />
          {item.rating.toFixed(1)}
          {imdb && ' ' + source.name}
        </span>
      )}
      {imdb && <Imdb {...imdb} />}
      {matchedSeason ? (
        <span title={item.year ? 'Series premiere in ' + item.year : undefined}>
          {seasonYear} season
        </span>
      ) : (
        <>
          {item.year && <span>{item.year}</span>}
          <span>{item.type === 'tv' ? 'TV Show' : 'Movie'}</span>
        </>
      )}
    </div>
  )
}

function ComingDate({ next }: { next: Upcoming }) {
  const logo = services.find((s) => s.key === next.service)?.logo
  return (
    <>
      {logo ? <img loading="lazy" src={logo} alt="" /> : <CalendarDays size={18} />}
      <span>{next.name}</span>
      <time dateTime={next.date}>{shortDate(next.date)}</time>
    </>
  )
}

function ProviderPreview({ item }: { item: Title }) {
  const next = nextUp(item)
  if (next)
    return (
      <div className="preview" title={'Coming soon · ' + next.name}>
        <ComingDate next={next} />
      </div>
    )
  const first = item.offers[0]
  if (!first)
    return <div className="preview">{item.unavailable ? 'Availability unknown' : 'No listings'}</div>
  const count = serviceCount(item.offers) - 1
  return (
    <div className="preview" title={labels[first.kind] + ' · ' + first.name}>
      {first.logo && <img loading="lazy" src={first.logo} alt="" />}
      <span>{first.name}</span>
      {count > 0 && <small>+{count}</small>}
    </div>
  )
}

export function Card({ item, limits }: { item: Title; limits?: Limits }) {
  const { open } = useContext(LibraryContext)
  const [broken, setBroken] = useState(false)
  const tag = posterTag(item)
  const theatreLabel = tag === 'theatre' ? 'Only in theatres' : undefined
  const next = nextUp(item)
  const nextLabel = next && 'coming soon, ' + next.name + ' ' + shortDate(next.date)
  const wonLabel = item.award?.won ? 'Winner in ' + item.award.won : undefined
  return (
    <article className="card">
      <button
        className="title-link"
        onClick={() => open(item)}
        aria-label={['View ' + item.title, wonLabel, theatreLabel, nextLabel].filter(Boolean).join(', ')}
      >
        <div className="poster">
          {item.poster && !broken ? (
            <img src={item.poster} alt="" loading="lazy" onError={() => setBroken(true)} />
          ) : (
            <Clapperboard size={42} />
          )}
          {!!limits?.contentRatings?.length && item.contentRating && (
            <span className="certification" title="US content rating">
              {item.contentRating}
            </span>
          )}
          {wonLabel && (
            <span className="winner" title={wonLabel}>
              Winner
            </span>
          )}
          {tag && (
            <span className="poster-tag" data-kind={tag} title={theatreLabel}>
              {tag === 'theatre' ? 'In theatres' : labels[tag]}
            </span>
          )}
        </div>
        <strong>{item.title}</strong>
        <Meta item={item} minYear={limits?.minYear} />
        {(!theatreLabel || next) && <ProviderPreview item={item} />}
      </button>
    </article>
  )
}

export function Shelf({
  heading,
  items,
  all,
}: {
  heading: ReactNode
  items: Title[]
  all?: () => void
}) {
  const list = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ start: true, end: false })
  useEffect(() => {
    const el = list.current!
    function check() {
      setEdges({ start: el.scrollLeft < 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 })
    }
    const resize = new ResizeObserver(check)
    resize.observe(el)
    el.addEventListener('scroll', check)
    return () => {
      el.removeEventListener('scroll', check)
      resize.disconnect()
    }
  }, [items])
  function move(direction: number) {
    const el = list.current!
    const gap = parseFloat(getComputedStyle(el).columnGap)
    const step = el.children[0].getBoundingClientRect().width + gap
    el.scrollBy({ left: direction * step * Math.max(1, Math.floor((el.clientWidth + gap + 1) / step)) })
  }
  return (
    <section className="shelf">
      <div className="row">
        <h2>{heading}</h2>
        {all && !isTv && (
          <button className="see" onClick={all}>
            View all
          </button>
        )}
        {!(edges.start && edges.end) && (
          <div className="arrows">
            <button disabled={edges.start} aria-label="Previous titles" onClick={() => move(-1)}>
              <ChevronLeft size={18} />
            </button>
            <button disabled={edges.end} aria-label="Next titles" onClick={() => move(1)}>
              <ChevronRight size={18} />
            </button>
          </div>
        )}
      </div>
      <div className="track" ref={list}>
        {items.map((t) => (
          <Card key={key(t)} item={t} />
        ))}
        {/* With a remote, the end of the row is easier to reach than its heading. */}
        {all && isTv && (
          <button className="see-all" onClick={all}>
            View all <ChevronRight size={22} />
          </button>
        )}
      </div>
    </section>
  )
}

export function Modal({
  close,
  children,
  label,
}: {
  close: () => void
  children: ReactNode
  label: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      el.close()
      // Several windows can close at once. The last one lets the page scroll.
      if (!document.querySelector('dialog[open]')) document.body.style.overflow = ''
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="modal-inner">
        <button className="close" onClick={close} aria-label="Close">
          <X size={20} />
        </button>
        {children}
      </div>
    </dialog>
  )
}

function Similar({ item }: { item: Title }) {
  const { params } = useContext(LibraryContext)
  const { data, error, retry } = useData<Title[]>('similar/' + key(item) + '?' + params)
  if (error) return <Failure error={error} retry={retry} />
  if (!data) return <Loading />
  return data.length ? <Shelf heading="More like this" items={data} /> : null
}

// The dialog may be scrolled down when the trailer opens above its details.
function showTrailer(el: HTMLElement | null) {
  el?.scrollIntoView({ block: 'nearest' })
}

export function TitleDialog({ item, close }: { item: Title; close: () => void }) {
  const { region, sample, source, params, localTV, openPerson } = useContext(LibraryContext)
  const [playing, play] = useState(false)
  const { data, error, retry } = useData<Details>('title/' + key(item) + '?' + params)
  const { data: imdb } = useData<ImdbRating | null>('imdb/' + key(item) + '?region=' + region)
  const available = data?.offers.some(watchProvider)
  const {
    data: links,
    error: linkError,
    retry: retryLinks,
  } = useData<WatchLinks>(available ? 'watch/' + key(item) + '?' + params : null)
  const apps = [...new Set(data?.offers.map(subscription).filter((app) => app !== undefined))]
  const title = data ?? item
  const upcoming = data?.upcoming ?? item.upcoming
  const runtime = data?.runtime
  return (
    <Modal label={item.title} close={isTv && playing ? () => play(false) : close}>
      {playing && data?.trailer ? (
        <iframe
          ref={showTrailer}
          className="trailer"
          title={title.title + ' trailer'}
          src={'https://www.youtube-nocookie.com/embed/' + data.trailer + '?autoplay=1&playsinline=1'}
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          // YouTube refuses to play without a referrer.
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      ) : (
        title.backdrop && (
          <div className="backdrop">
            <img alt="" src={title.backdrop} />
          </div>
        )
      )}
      <div className="details">
        <div className="row">
          <h2>{title.title}</h2>
          <div className="title-actions">
            {data?.trailer && (
              <button className="outline save" aria-pressed={playing} onClick={() => play(!playing)}>
                {playing ? <X size={18} /> : <Video size={18} />}
                {playing ? 'Close trailer' : 'Trailer'}
              </button>
            )}
            <Save item={title} />
          </div>
        </div>
        <div className="facts">
          <Meta item={title} imdb={imdb} />
          {title.contentRating && (
            <strong className="certification" title="US content rating">
              {title.contentRating}
            </strong>
          )}
          {!!runtime && (
            <span>{duration(runtime)}</span>
          )}
          {!!data?.seasons && (
            <span>
              {data.seasons} {data.seasons === 1 ? 'season' : 'seasons'}
            </span>
          )}
          {!!data?.episodes && <span>{data.episodes} episodes</span>}
        </div>
        <div className="genres">{data?.genres.join(' · ')}</div>
        <p>{title.overview || 'No synopsis available.'}</p>
        {!!data?.cast.length && (
          <p className="cast">
            <b>Cast</b>
            {data.cast.map(({ id, name }, i) => (
              <Fragment key={id ?? name}>
                {i > 0 && ', '}
                {id ? (
                  <button title={'See more with ' + name} onClick={() => openPerson(id)}>
                    {name}
                  </button>
                ) : (
                  name
                )}
              </Fragment>
            ))}
          </p>
        )}
        {error ? (
          <Failure error={error} retry={retry} />
        ) : !data ? (
          <Loading />
        ) : (
          <>
            <div className="row where">
              <h3>
                Where to watch <span>{region}</span>
              </h3>
              {data.link && (
                <a className="see" href={data.link} target="_blank" rel="noreferrer">
                  View on {source.name} <ArrowUpRight size={16} />
                </a>
              )}
            </div>
            <small>
              Availability by {source.availability}{sample && ' · Sample listings'}.
              {!isTv && ' Watch now opens the provider. A subscription or sign-in may be required.'}
            </small>
            {(localTV || opensApps) && apps.length > 0 && (
              <WatchOnTv
                item={data}
                region={region}
                apps={apps}
                links={links}
                loading={!links && !linkError}
              />
            )}
            {available && !links && (
              <div className="tv-notice" role="status">
                {linkError ? (
                  <>
                    Watch links unavailable.{' '}
                    <button className="setup-link" onClick={retryLinks}>
                      Retry
                    </button>
                  </>
                ) : (
                  <>
                    <LoaderCircle size={15} className="spin" />
                    Finding watch links…
                  </>
                )}
              </div>
            )}
            {data.unavailable && <Failure error="Availability could not be loaded." retry={retry} />}
            {!data.unavailable && !data.offers.length && (
              <p>
                {data.theatreOnly
                  ? 'Only in theatres.'
                  : 'No providers match your settings in this region.'}
              </p>
            )}
            {!!upcoming?.length && (
              <div className="offers">
                <h4>Coming soon</h4>
                <div>
                  {upcoming.map((next) => (
                    <span className="coming" key={next.name}>
                      <ComingDate next={next} />
                    </span>
                  ))}
                </div>
                <small>
                  {upcoming.some((next) => next.name === 'Digital') &&
                    'Digital usually means rent or buy. '}
                  Dates can change.
                </small>
              </div>
            )}
            {offerGroups(data.offers).map(({ kind, label, offers }) => (
              <div className={'offers ' + kind} key={kind}>
                <h4>{label}</h4>
                <div>
                  {offers.map((o, i) => {
                    const provider = watchProvider(o)
                    const direct = provider && links?.[provider]
                    const search = provider === 'youtube-tv' && !direct
                    const href = direct
                      ? direct.url
                      : search
                        ? 'https://tv.youtube.com/search/' + encodeURIComponent(data.title)
                        : data.link
                    const action = direct
                      ? direct.episode
                        ? 'Watch episode'
                        : 'Watch now'
                      : search
                        ? 'Search'
                        : ''
                    return (
                      <a
                        key={i}
                        href={href || undefined}
                        target="_blank"
                        rel="noreferrer"
                        className={action ? 'watch-link' : undefined}
                        title={action ? action + ' on ' + o.name : href ? 'Find ' + o.name + ' on ' + source.name : undefined}
                      >
                        {o.logo && <img src={o.logo} alt="" />}
                        {o.name}
                        {o.note && <small>{o.note}</small>}
                        {action && (
                          <span>
                            {direct ? (
                              <Play size={13} fill="currentColor" />
                            ) : (
                              <ArrowUpRight size={14} />
                            )}{' '}
                            {action}
                          </span>
                        )}
                      </a>
                    )
                  })}
                </div>
              </div>
            ))}
            <Similar item={item} />
          </>
        )}
      </div>
    </Modal>
  )
}
