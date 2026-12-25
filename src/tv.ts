// Remote control support for the LG TV app. Open /?tv=1 to preview it in a
// desktop browser, using the arrow keys, Enter and Escape.
function detect() {
  if (typeof navigator === 'undefined' || typeof location === 'undefined') return false
  if (navigator.userAgent.includes('Web0S')) return true
  try {
    if (new URLSearchParams(location.search).get('tv') === '1') sessionStorage.setItem('teleboom.tv', '1')
    return sessionStorage.getItem('teleboom.tv') === '1'
  } catch {
    return false
  }
}
export const isTv = detect()

export type Box = { left: number; top: number; right: number; bottom: number }
export type Direction = 'left' | 'right' | 'up' | 'down'

const directions: Record<string, Direction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
}

// The space between two ranges, or 0 when they overlap.
const gap = (a1: number, a2: number, b1: number, b2: number) => Math.max(0, b1 - a2, a1 - b2)
const middle = (box: Box) => (box.left + box.right) / 2

// Left and right stay in the same row, or take something close to it. Up and
// down favor the next row over whatever is straight ahead. Returns -1 when
// nothing is that way.
export function nextBox(from: Box, boxes: Box[], direction: Direction) {
  const sideways = direction === 'left' || direction === 'right'
  let best = -1
  let lowest = Infinity
  boxes.forEach((box, index) => {
    const ahead = {
      left: from.left - box.right,
      right: box.left - from.right,
      up: from.top - box.bottom,
      down: box.top - from.bottom,
    }[direction]
    // Allow for selected items being slightly enlarged.
    if (ahead < -3) return
    const aside = sideways
      ? gap(from.top, from.bottom, box.top, box.bottom)
      : gap(from.left, from.right, box.left, box.right)
    if (sideways && aside > 90) return
    const score = sideways
      ? ahead + (aside > 0 ? 10000 : 0)
      : ahead * 2 + aside / 2 + Math.abs(middle(from) - middle(box)) / 10
    if (score < lowest) {
      lowest = score
      best = index
    }
  })
  return best
}

const controls = 'button:not(:disabled):not(.close):not(.hide-keyboard), input:not(:disabled)'
// Rows that scroll sideways.
const strips = '.track, .filter-bar, .hero .genre-links'
// What to select first on a page or in a window.
const starts =
  '.tv-options [aria-current], .tv-watch .action:not(:disabled), main .card .title-link, main .service-control'

function visible(el: Element) {
  const box = el.getBoundingClientRect()
  return box.width > 0 && box.height > 0
}

type Webos = { platformBack?: () => void }

export function startRemote() {
  document.documentElement.classList.add('tv-app')
  const last = new WeakMap<Element, Box>()
  let automatic: Element | undefined
  let page = location.search

  function scope() {
    const open = document.querySelectorAll<HTMLElement>('dialog[open]')
    return open[open.length - 1] ?? document.body
  }
  function candidates(root: Element) {
    return [...root.querySelectorAll<HTMLElement>(controls)].filter(visible)
  }
  let keyboardUp = false
  let openedAt = 0
  // When the TV closed its keyboard while the text box stayed selected.
  let closedAt = 0
  // Search moves to the top of the screen while the TV's keyboard is open.
  function raise(input: HTMLInputElement, open: boolean) {
    const search = open && !!input.closest('[role="search"]')
    document.documentElement.classList.toggle('typing', search)
    if (search) window.scrollTo(0, 0)
  }
  function typingIn(input: Element | null, open: boolean) {
    if (!(input instanceof HTMLInputElement)) return
    closedAt = 0
    input.readOnly = !open
    raise(input, open)
  }
  function focus(el: HTMLElement) {
    // A selected text box would open the TV's keyboard. Wait for OK instead.
    typingIn(el, false)
    el.focus({ preventScroll: true })
    // Show the top of the page when the item fits there. Otherwise center it.
    const inPage = scope() === document.body
    if (inPage) {
      window.scrollTo(0, 0)
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    if (!inPage || window.scrollY > 0) el.scrollIntoView({ block: 'center', inline: 'nearest' })
    last.set(scope(), el.getBoundingClientRect())
  }
  function current(root: Element) {
    const el = document.activeElement
    if (!el || el === root || !root.contains(el) || el.matches('.close, dialog') || !visible(el)) return
    return el as HTMLElement
  }
  function closest(root: Element, items: HTMLElement[]) {
    const box = last.get(root)
    if (!box) return
    const distance = (el: Element) => {
      const b = el.getBoundingClientRect()
      return Math.hypot(b.left - box.left, b.top - box.top)
    }
    return items.sort((a, b) => distance(a) - distance(b))[0]
  }

  // Keep something selected as pages load, windows open and buttons disappear.
  function settle() {
    if (page !== location.search) {
      page = location.search
      last.delete(document.body)
    }
    const root = scope()
    const active = current(root)
    if (active && active !== automatic) return
    const start = [...root.querySelectorAll<HTMLElement>(starts)].find(visible)
    if (active) {
      if (!start || start === active) return
      // A better starting point has loaded, such as the Watch button.
      focus(start)
      automatic = start.matches('.action, .title-link') ? undefined : start
      return
    }
    const inWindow = root !== document.body
    const items = candidates(root)
    const target = closest(root, items) ?? start ?? (inWindow ? items[0] : undefined)
    if (!target) return
    focus(target)
    automatic = target === start ? undefined : target
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  new MutationObserver(() => {
    clearTimeout(timer)
    timer = setTimeout(settle, 40)
  }).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['open', 'disabled'],
  })

  function move(direction: Direction) {
    const root = scope()
    const items = candidates(root)
    const active = current(root)
    automatic = undefined
    if (!active) {
      const tab = root.querySelector<HTMLElement>('nav [aria-current]')
      const target = closest(root, [...items]) ?? tab ?? items[0]
      if (target) focus(target)
      return
    }
    const sideways = direction === 'left' || direction === 'right'
    const row = active.closest(strips)
    const others = items.filter((el) => {
      if (el === active) return false
      const strip = el.closest(strips)
      if (sideways && row?.matches('.track')) return strip === row
      // The end of a row of buttons shouldn't lead down into the tiles.
      if (sideways && !!el.closest('.card') !== !!active.closest('.card')) return false
      if (!strip || strip === row) return true
      // Tiles scrolled out of another row can't be picked from here.
      const a = strip.getBoundingClientRect()
      const b = el.getBoundingClientRect()
      return (b.left + b.right) / 2 > a.left && (b.left + b.right) / 2 < a.right
    })
    const next = (choices: HTMLElement[]) =>
      choices[
        nextBox(
          active.getBoundingClientRect(),
          choices.map((el) => el.getBoundingClientRect()),
          direction,
        )
      ]
    // Settings has two columns. Finish one before leaving it.
    const column = !sideways && active.closest('.preference-grid > *')
    const target = (column && next(others.filter((el) => column.contains(el)))) || next(others)
    if (target) focus(target)
  }

  function back() {
    const root = scope()
    if (root !== document.body) root.dispatchEvent(new Event('cancel', { cancelable: true }))
    else if (history.state?.fromApp) history.back()
    else if (location.search) location.assign('/')
    else {
      const tv = window as unknown as { webOSSystem?: Webos; PalmSystem?: Webos }
      const system = tv.webOSSystem ?? tv.PalmSystem
      if (system?.platformBack) system.platformBack()
      else window.close()
    }
  }

  window.addEventListener('keydown', (e) => {
    const input = document.activeElement
    const typing = input instanceof HTMLInputElement && !input.readOnly && !closedAt
    // 461 is Back on LG remotes. Windows already handle Escape.
    if (e.keyCode === 461 || (e.key === 'Escape' && !typing && scope() === document.body)) {
      e.preventDefault()
      // The same press may have just closed the keyboard.
      if (closedAt && Date.now() - closedAt < 500) return
      if (typing) typingIn(input, false)
      else back()
      return
    }
    if (e.key === 'Enter' && !e.defaultPrevented && input instanceof HTMLInputElement && !typing) {
      e.preventDefault()
      // Selecting it again opens the keyboard.
      openedAt = Date.now()
      input.blur()
      input.readOnly = false
      input.focus()
      input.click()
      return
    }
    const direction = directions[e.key]
    if (!direction || e.defaultPrevented) return
    if (typing && (direction === 'left' || direction === 'right')) return
    e.preventDefault()
    if (!document.querySelector('.trailer')) move(direction)
  })
  // LG TVs also submit the search with the same OK press that opens the keyboard.
  window.addEventListener(
    'submit',
    (e) => {
      if (Date.now() - openedAt > 500) return
      e.preventDefault()
      e.stopPropagation()
    },
    true,
  )
  window.addEventListener('focusout', (e) => {
    typingIn(e.target as Element, false)
  })
  // The pointer remote can select a text box directly.
  window.addEventListener('mousedown', (e) => {
    if (!(e.target instanceof HTMLInputElement)) return
    // The TV only opens its keyboard when a text box becomes selected, so
    // clicking one that already is needs to select it again.
    if (!keyboardUp) e.target.blur()
    e.target.readOnly = false
  })
  window.addEventListener('click', (e) => {
    if (e.target instanceof HTMLInputElement && !e.target.readOnly) typingIn(e.target, true)
  })
  // LG's own event. The voice button also hides the keyboard for a moment, so
  // leave the text box ready for what it hears.
  document.addEventListener('keyboardStateChange', (e) => {
    const { visibility } = (e as CustomEvent<{ visibility?: boolean }>).detail ?? {}
    if (visibility === undefined) return
    keyboardUp = visibility
    const input = document.activeElement
    if (!(input instanceof HTMLInputElement) || input.readOnly) return
    closedAt = visibility ? 0 : Date.now()
    raise(input, visibility)
  })
  settle()
}
