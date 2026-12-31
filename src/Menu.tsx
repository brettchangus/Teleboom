import { useEffect, useRef, type ReactNode } from 'react'

// A dialog keeps the TV remote and Tab key inside the menu.
export function Menu({
  label,
  start,
  under,
  close,
  children,
}: {
  label: string
  // Lines up with the left of its button instead of the right.
  start?: boolean
  under: HTMLElement
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    // The TV app is zoomed, and older TV browsers leave that out of these sizes.
    const from = el.getBoundingClientRect()
    const to = under.getBoundingClientRect()
    const zoom = from.width / el.offsetWidth
    el.style.top = (to.bottom - from.top) / zoom + 12 + 'px'
    // Starting at the left can run off a small phone.
    const left = Math.min(to.left, innerWidth - from.width - 8)
    if (start) el.style.left = (left - from.left) / zoom + 'px'
    else el.style.right = (from.right - to.right) / zoom + 'px'
    el.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
    // The menu stays put, so it would come away from its button.
    const moved = ['scroll', 'resize', 'popstate']
    for (const event of moved) window.addEventListener(event, close)
    return () => {
      for (const event of moved) window.removeEventListener(event, close)
      el.close()
      under.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={start ? 'menu start' : 'menu'}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div>{children}</div>
    </dialog>
  )
}
