import { useContext, useEffect, useId, useRef, useState } from 'react'
import { Clapperboard, KeyboardOff, Search, Trophy, X } from 'lucide-react'
import { key, type Title } from './catalog.ts'
import { useData } from './data.ts'
import { useSchedules, When } from './Sports.tsx'
import { findGames, type Game } from './sports.ts'
import { isTv, openKeyboard } from './tv.ts'
import { LibraryContext, Meta } from './Titles.tsx'

function GameOption({ game, term }: { game: Game; term: string }) {
  const searched = game.teams.find((team) => findGames([{ ...game, teams: [team] }], term).length)
  const { logo } = searched ?? game.teams[0] ?? {}
  const services = game.services.map((service) => service.name).join(', ')
  return (
    <>
      {logo ? <img className="team-logo" src={logo} alt="" /> : <Trophy size={19} />}
      <div>
        <strong>
          {game.oneOf ? 'Your local ' + game.league + ' game' : game.teams.map((t) => t.short).join(' at ')}
        </strong>
        <div className="meta">
          <span>
            <When game={game} dated />
          </span>
          {services && <span>{services}</span>}
        </div>
      </div>
    </>
  )
}

const searchLabel = 'Search movies, TV shows and sports'
const placeholder = 'Search movies, shows, sports...'

// One focus target for the whole box, including the search icon and button.
export function DiscoverSearch() {
  const { openSearch } = useContext(LibraryContext)
  return (
    <button
      type="button"
      className="search-box"
      aria-label={searchLabel}
      aria-haspopup="dialog"
      onClick={openSearch}
    >
      <Search className="magnifier" size={23} />
      <span className="search-placeholder">{placeholder}</span>
      <span className="action">Search</span>
    </button>
  )
}

// The search box at the top of the screen, opened from any page.
export function SearchDialog({
  query,
  onSearch,
  close,
}: {
  query: string
  onSearch: (term: string) => void
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    const input = el.querySelector('input')!
    if (isTv) openKeyboard(input)
    else input.focus()
    input.select()
  }, [])
  function cancel() {
    // Closing it here returns to whatever was selected before.
    ref.current!.close()
    close()
  }
  return (
    <dialog
      ref={ref}
      className="search-top"
      aria-label="Search"
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) cancel()
      }}
    >
      <SearchBox
        query={query}
        onSearch={(term) => {
          close()
          onSearch(term)
        }}
        opened={close}
      />
    </dialog>
  )
}

function SearchBox({
  query,
  onSearch,
  opened,
}: {
  query: string
  onSearch: (term: string) => void
  // Called when a suggested title opens.
  opened: () => void
}) {
  const { open, params } = useContext(LibraryContext)
  const [value, set] = useState(query)
  const [show, setShow] = useState(false)
  const [active, setActive] = useState(-1)
  const [debounced, setDebounced] = useState('')
  const listId = useId()
  const list = useRef<HTMLDivElement>(null)
  const term = show ? value.trim() : ''

  useEffect(() => {
    if (term.length < 2) {
      setDebounced('')
      return
    }
    const timer = setTimeout(() => setDebounced(term), 220)
    return () => clearTimeout(timer)
  }, [term])

  const ready = term.length >= 2 && term === debounced
  const { data, error } = useData<Title[]>(
    ready ? 'suggestions?' + params + '&' + new URLSearchParams({ query: term }) : null,
  )
  const schedules = useSchedules(term.length >= 3)
  const found = ready ? findGames(schedules, term).slice(0, 2) : []
  const titles = (data ?? []).map((title) => ({ id: key(title), title, game: undefined }))
  const games = found.map((game) => ({ id: game.id, title: undefined, game }))
  // A team's full name is probably about its games. "Star" is probably a title.
  const items = findGames(found, term, true).length ? [...games, ...titles] : [...titles, ...games]
  const selected = items[active]
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  function dismiss() {
    setShow(false)
    setActive(-1)
  }
  function clear() {
    dismiss()
    set('')
    ref.current?.focus()
  }
  function choose({ title }: (typeof items)[number]) {
    dismiss()
    // Close the TV's keyboard.
    if (isTv) ref.current?.blur()
    // The results start with the matching games.
    if (!title) return onSearch(value.trim())
    set(title.title)
    opened()
    open(title)
  }

  const ref = useRef<HTMLInputElement>(null)
  return (
    <form
      role="search"
      className="search-box"
      onSubmit={(e) => {
        e.preventDefault()
        dismiss()
        if (!value.trim()) return ref.current?.focus()
        // Close the TV's keyboard.
        if (isTv) ref.current?.blur()
        onSearch(value.trim())
      }}
    >
      <Search className="magnifier" size={23} />
      <input
        type="text"
        inputMode="search"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={items.length > 0}
        aria-controls={items.length ? listId : undefined}
        aria-activedescendant={selected ? listId + '-' + active : undefined}
        aria-label={searchLabel}
        ref={ref}
        placeholder={placeholder}
        value={value}
        maxLength={150}
        onClick={() => setShow(true)}
        onBlur={dismiss}
        onChange={(e) => {
          const composing = e.nativeEvent instanceof InputEvent && e.nativeEvent.isComposing
          if (!e.target.value.trim() && !composing) return clear()
          set(e.target.value)
          setActive(-1)
          setShow(true)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') dismiss()
          if (e.key === 'Enter' && selected) {
            e.preventDefault()
            choose(selected)
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            // On a TV, the arrows leave the box once past the suggestions.
            const last = e.key === 'ArrowDown' ? items.length - 1 : -1
            if (isTv && (!items.length || active === last)) return
            e.preventDefault()
            setShow(true)
            if (!items.length) return
            if (e.key === 'ArrowDown') setActive((active + 1) % items.length)
            else setActive(active <= 0 && !isTv ? items.length - 1 : active - 1)
          }
        }}
      />
      {value && (
        <button type="button" className="clear" onClick={clear} aria-label="Clear search">
          <X size={19} />
        </button>
      )}
      <button className="action" type="submit">
        Search
      </button>
      {/* Pressing this takes the cursor out of the box, which closes the keyboard. */}
      {isTv && (
        <button type="button" className="outline hide-keyboard" tabIndex={-1}>
          <KeyboardOff size={18} /> Press Back to close keyboard
        </button>
      )}
      {ready && (
        <div className="suggestions" onMouseDown={(e) => e.preventDefault()}>
          {items.length ? (
            <div id={listId} ref={list} role="listbox" aria-label="Suggestions">
              {items.map((item, index) => (
                <div
                  key={item.id}
                  id={listId + '-' + index}
                  role="option"
                  aria-selected={index === active}
                  onClick={() => choose(item)}
                >
                  {item.title ? (
                    <>
                      {item.title.poster ? (
                        <img src={item.title.poster} alt="" />
                      ) : (
                        <Clapperboard size={19} />
                      )}
                      <div>
                        <strong>{item.title.title}</strong>
                        <Meta item={item.title} />
                      </div>
                    </>
                  ) : (
                    <GameOption game={item.game} term={term} />
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div role="status">
              {error
                ? 'Suggestions unavailable. Press Enter to search.'
                : !data
                  ? 'Searching…'
                  : 'No matches.'}
            </div>
          )}
        </div>
      )}
    </form>
  )
}
