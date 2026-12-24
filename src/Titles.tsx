import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  LoaderCircle,
  Star,
  X,
} from 'lucide-react'
import { key, kinds, labels, posterTag, type Title, type Details, type Limits } from './catalog.ts'
import { useData } from './data.ts'
import { hasNetflix, type Preferences } from './services.ts'
import { WatchOnTv } from './LgTv.tsx'

type Library = {
  mineOnly: boolean
  prefs: Preferences
  hasOptions: boolean
  params: string
  region: string
  sample: boolean
  localTV: boolean
  saved: Title[]
  toggle: (item: Title) => void
  open: (item: Title) => void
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

function Save({ item, full = false }: { item: Title; full?: boolean }) {
  const { saved, toggle } = useContext(LibraryContext)
  const active = saved.some((t) => key(t) === key(item))
  const title = active
    ? 'Remove ' + item.title + ' from watchlist'
    : 'Add ' + item.title + ' to watchlist'
  return (
    <button
      className={full ? 'outline save' : 'save'}
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={() => toggle(item)}
    >
      {active && full ? (
        <Check size={18} />
      ) : (
        <Bookmark fill={active ? 'currentColor' : 'none'} size={18} />
      )}
      {full && (active ? 'In watchlist' : 'Watchlist')}
    </button>
  )
}

export function Meta({ item, minYear }: { item: Title; minYear?: number }) {
  const seasonYear = item.latestSeasonDate?.slice(0, 4)
  const matchedSeason = minYear && seasonYear && Number(item.year ?? 0) < minYear
  return (
    <div className="meta">
      {!!item.rating && (
        <span className="rating">
          <Star size={13} fill="currentColor" />
          {item.rating.toFixed(1)}
        </span>
      )}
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

function ProviderPreview({ item }: { item: Title }) {
  const first = item.offers[0]
  if (!first)
    return <div className="preview">{item.unavailable ? 'Availability unknown' : 'No listings'}</div>
  const count = new Set(item.offers.map((o) => o.name)).size - 1
  return (
    <div className="preview" title={labels[first.kind] + ' · ' + first.name}>
      {first.logo && <img loading="lazy" src={first.logo} alt="" />}
      <span>{first.name}</span>
      {count > 0 && <small>+{count}</small>}
    </div>
  )
}

function MovieCamera() {
  return (
    <svg width="20" height="17" viewBox="0 0 24 20" fill="currentColor" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="2.75">
        <circle cx="5" cy="4" r="2.625" />
        <circle cx="14" cy="4" r="2.625" />
      </g>
      <rect x="1" y="9" width="16" height="11" rx="2.5" />
      <path d="M18.5 12 23 9.5q1-.5 1 .7v8.6q0 1.2-1 .7L18.5 17Z" />
    </svg>
  )
}

export function Card({
  item,
  preview = false,
  limits,
}: {
  item: Title
  preview?: boolean
  limits?: Limits
}) {
  const { open } = useContext(LibraryContext)
  const [broken, setBroken] = useState(false)
  const tag = posterTag(item)
  const theatreLabel = tag === 'theatre' ? 'Only in theatres' : undefined
  return (
    <article className="card">
      <button
        className="title-link"
        onClick={() => open(item)}
        aria-label={'View ' + item.title + (theatreLabel ? ', ' + theatreLabel : '')}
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
          {tag && (
            <span className="poster-tag" data-kind={tag} title={theatreLabel}>
              {tag === 'theatre' ? (
                <MovieCamera />
              ) : tag === 'ads' && !preview ? (
                labels.free
              ) : (
                labels[tag]
              )}
            </span>
          )}
        </div>
        <strong>{item.title}</strong>
        <Meta item={item} minYear={limits?.minYear} />
        {preview && !theatreLabel && <ProviderPreview item={item} />}
      </button>
      <Save item={item} />
    </article>
  )
}

export function Shelf({ heading, items, all }: { heading: ReactNode; items: Title[]; all: () => void }) {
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
        <button className="see" onClick={all}>
          View all
        </button>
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
      document.body.style.overflow = ''
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={close}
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

export function TitleDialog({ item, close }: { item: Title; close: () => void }) {
  const { region, sample, params, localTV } = useContext(LibraryContext)
  const { data, error, retry } = useData<Details>('title/' + key(item) + '?' + params)
  const title = data ?? item
  const runtime = data?.runtime
  return (
    <Modal label={item.title} close={close}>
      {title.backdrop && (
        <div className="backdrop">
          <img alt="" src={title.backdrop} />
        </div>
      )}
      <div className="details">
        <div className="row">
          <h2>{title.title}</h2>
          <Save item={title} full />
        </div>
        <div className="facts">
          <Meta item={title} />
          {title.contentRating && (
            <strong className="certification" title="US content rating">
              {title.contentRating}
            </strong>
          )}
          {!!runtime && (
            <span>
              {Math.floor(runtime / 60) || ''}
              {runtime >= 60 ? 'h ' : ''}
              {runtime % 60}m
            </span>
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
            <b>Cast</b> {data.cast.join(', ')}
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
              <a className="action" href={data.link} target="_blank" rel="noreferrer">
                View on TMDB <ArrowUpRight size={16} />
              </a>
            </div>
            <small>
              Availability by JustWatch{sample && ' · Sample listings'} · Follow the TMDB link for
              playback options.
            </small>
            {localTV && hasNetflix(data.offers) && <WatchOnTv item={data} />}
            {data.unavailable && <Failure error="Availability could not be loaded." retry={retry} />}
            {!data.unavailable && !data.offers.length && (
              <p>
                {data.theatreOnly
                  ? 'Only in theatres.'
                  : 'No providers match your settings in this region.'}
              </p>
            )}
            {kinds.map((kind) => {
              const offers = data.offers.filter((o) => o.kind === kind)
              return (
                offers.length > 0 && (
                  <div className={'offers ' + kind} key={kind}>
                    <h4>{labels[kind]}</h4>
                    <div>
                      {offers.map((o, i) => (
                        <a
                          key={i}
                          href={data.link}
                          target="_blank"
                          rel="noreferrer"
                          title={'Find ' + o.name + ' on TMDB'}
                        >
                          {o.logo && <img src={o.logo} alt="" />}
                          {o.name}
                        </a>
                      ))}
                    </div>
                  </div>
                )
              )
            })}
          </>
        )}
      </div>
    </Modal>
  )
}
