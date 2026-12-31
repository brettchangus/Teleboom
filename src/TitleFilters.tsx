import { useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownWideNarrow, Check, SlidersHorizontal, Star, X } from 'lucide-react'
import {
  contentGroups,
  duration,
  ratings,
  releaseYears,
  runtimes,
  sorts,
  type Limits,
  type Medium,
  type Sort,
} from './catalog.ts'
import { Menu } from './Menu.tsx'

// A 10 is already the top score.
const minimum = (value: number) => (value === 10 ? '10' : value + '+')
const longest = (minutes: number) => 'Up to ' + duration(minutes)

function Options({
  label,
  values,
  selected,
  select,
  format = minimum,
}: {
  label: string
  values: number[]
  selected?: number
  select: (value?: number) => void
  format?: (value: number) => string
}) {
  return (
    <div className="limit-row" role="group" aria-label={label}>
      <span>{label}</span>
      <div>
        {[...values, undefined].map((value) => (
          <button key={value ?? 'all'} aria-pressed={value === selected} onClick={() => select(value)}>
            {value ? format(value) : 'All'}
          </button>
        ))}
      </div>
    </div>
  )
}

export function SortButton({ sort, change }: { sort: Sort; change: (sort: Sort) => void }) {
  const [menu, setMenu] = useState<HTMLElement>()
  const close = () => setMenu(undefined)
  return (
    <>
      <button
        className="filter-toggle"
        aria-haspopup="dialog"
        aria-expanded={!!menu}
        aria-label={'Sort by ' + sorts[sort]}
        onClick={(e) => setMenu(e.currentTarget)}
      >
        <ArrowDownWideNarrow size={16} /> {sort === 'popularity' ? 'Sort' : sorts[sort]}
      </button>
      {/* Outside the filters, whose button styles don't suit these. */}
      {menu &&
        createPortal(
          <Menu start label="Sort by" under={menu} close={close}>
            {(Object.keys(sorts) as Sort[]).map((name) => (
              <button
                key={name}
                aria-pressed={name === sort}
                onClick={() => {
                  close()
                  change(name)
                }}
              >
                {sorts[name]} {name === sort && <Check size={18} aria-hidden="true" />}
              </button>
            ))}
          </Menu>,
          document.body,
        )}
    </>
  )
}

export function TitleFilters({
  children,
  limits,
  change,
  note,
  medium,
}: {
  children: ReactNode
  limits: Limits
  change: (limits: Limits) => void
  note: string
  medium?: Medium
}) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const opener = useRef<HTMLButtonElement>(null)
  const { minYear, minRating, maxRuntime, contentRatings = [] } = limits
  const groups = contentGroups.filter((group) => !medium || group[medium].length)
  const selected = groups.filter((group) => contentRatings.includes(group.id))
  const count = Number(!!minYear) + Number(!!minRating) + Number(!!maxRuntime) + selected.length
  function toggleGroup(id: string) {
    const next = contentRatings.includes(id)
      ? contentRatings.filter((value) => value !== id)
      : [...contentRatings, id]
    change({ ...limits, contentRatings: next })
  }
  const year = (minYear?: number) => change({ ...limits, minYear })
  const rating = (minRating?: number) => change({ ...limits, minRating })
  const runtime = (maxRuntime?: number) => change({ ...limits, maxRuntime })
  function close() {
    setExpanded(false)
    opener.current?.focus({ preventScroll: true })
  }
  const toggle = (
    <button
      ref={opener}
      className="filter-toggle"
      aria-expanded={expanded}
      aria-controls={id}
      onClick={() => setExpanded(!expanded)}
    >
      <SlidersHorizontal size={16} /> Filters
      {count > 0 && (
        <span aria-label={count === 1 ? '1 active filter' : count + ' active filters'}>{count}</span>
      )}
    </button>
  )
  return (
    <div className="filters">
      <div className="filter-bar">
        {medium ? (
          // Filters stays in view while the genres beside it scroll.
          <div className="genre-row">
            {toggle}
            {children}
          </div>
        ) : (
          <>
            {toggle}
            {children}
          </>
        )}
        {count > 0 && (
          <div className="active-limits">
            {minYear && (
              <button onClick={() => year()} aria-label="Clear release date filter">
                {minimum(minYear)} <X size={14} />
              </button>
            )}
            {minRating && (
              <button onClick={() => rating()} aria-label="Clear rating filter">
                <Star size={13} fill="currentColor" /> {minimum(minRating)} <X size={14} />
              </button>
            )}
            {maxRuntime && (
              <button onClick={() => runtime()} aria-label="Clear movie length filter">
                {longest(maxRuntime)} <X size={14} />
              </button>
            )}
            {selected.map(({ id, label }) => (
              <button key={id} onClick={() => toggleGroup(id)} aria-label={'Remove ' + label}>
                {label} <X size={14} />
              </button>
            ))}
          </div>
        )}
        {note && <small>{note}</small>}
      </div>
      <div id={id} className="limit-panel" hidden={!expanded}>
        <button className="limit-close" aria-label="Close filters" title="Close" onClick={close}>
          <X size={18} />
        </button>
        <Options label="Release Date" values={releaseYears} selected={minYear} select={year} />
        <Options label="User Rating" values={ratings} selected={minRating} select={rating} />
        {medium !== 'tv' && (
          <Options
            label="Movie Length"
            values={runtimes}
            selected={maxRuntime}
            select={runtime}
            format={longest}
          />
        )}
        <div className="limit-row" role="group" aria-label="Content Rating">
          <span>Content Rating</span>
          <div>
            {groups.map(({ id, label }) => {
              const active = contentRatings.includes(id)
              return (
                <button key={id} aria-pressed={active} onClick={() => toggleGroup(id)}>
                  {active && <Check size={14} aria-hidden="true" />} {label}
                </button>
              )
            })}
            <button
              aria-pressed={!contentRatings.length}
              onClick={() => change({ ...limits, contentRatings: [] })}
            >
              All
            </button>
          </div>
        </div>
        <div className="limit-footer">
          <span>Select any combination of US content ratings.</span>
          {count > 0 && <button onClick={() => change({})}>Reset filters</button>}
        </div>
      </div>
    </div>
  )
}
