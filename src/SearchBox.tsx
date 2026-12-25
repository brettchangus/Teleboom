import { useContext, useEffect, useId, useRef, useState } from 'react'
import { Clapperboard, KeyboardOff, Search, X } from 'lucide-react'
import { key, type Title } from './catalog.ts'
import { useData } from './data.ts'
import { isTv } from './tv.ts'
import { LibraryContext, Meta } from './Titles.tsx'

export function SearchBox({ query, onSearch }: { query: string; onSearch: (term: string) => void }) {
  const { open, params, mineOnly, prefs } = useContext(LibraryContext)
  const [value, set] = useState(query)
  const [show, setShow] = useState(false)
  const [active, setActive] = useState(-1)
  const [debounced, setDebounced] = useState('')
  const listId = useId()
  const list = useRef<HTMLDivElement>(null)
  const term = show ? value.trim() : ''
  const needsPlans = mineOnly && !prefs.subscriptions.length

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
    ready && !needsPlans
      ? 'suggestions?' + params + '&' + new URLSearchParams({ query: term, mineOnly: String(mineOnly) })
      : null,
  )
  const items = data ?? []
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
    if (query) onSearch('')
    else ref.current?.focus()
  }
  function choose(item: Title) {
    dismiss()
    set(item.title)
    open(item)
  }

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
        aria-label="Search movies and TV shows"
        ref={ref}
        placeholder="Search movies and TV shows..."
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
            <div id={listId} ref={list} role="listbox" aria-label="Suggested titles">
              {items.map((item, index) => (
                <div
                  key={key(item)}
                  id={listId + '-' + index}
                  role="option"
                  aria-selected={index === active}
                  onClick={() => choose(item)}
                >
                  {item.poster ? <img src={item.poster} alt="" /> : <Clapperboard size={19} />}
                  <div>
                    <strong>{item.title}</strong>
                    <Meta item={item} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div role="status">
              {needsPlans
                ? 'Choose subscriptions in Settings to see matches.'
                : error
                  ? 'Suggestions unavailable. Press Enter to search.'
                  : !data
                    ? 'Looking for titles…'
                    : mineOnly
                      ? 'No matches on your subscriptions.'
                      : 'No matching titles.'}
            </div>
          )}
        </div>
      )}
    </form>
  )
}
