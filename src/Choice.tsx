import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Modal } from './Titles.tsx'
import { isTv } from './tv.ts'

// A menu that also works with a TV remote.
export function Choice<T extends string | number>({
  label,
  value,
  options,
  change,
  disabled,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  change: (value: T) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  if (!isTv)
    return (
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => change(options[e.target.selectedIndex].value)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    )
  const current = options.find((o) => o.value === value)?.label ?? ''
  return (
    <>
      <button
        className="outline"
        disabled={disabled}
        aria-label={label + ': ' + current}
        onClick={() => setOpen(true)}
      >
        {current} <ChevronDown size={16} />
      </button>
      {open && (
        <Modal label={label} close={() => setOpen(false)}>
          <div className="tv-options">
            <h2>{label}</h2>
            {options.map((o) => (
              <button
                key={o.value}
                aria-current={o.value === value ? 'true' : undefined}
                onClick={() => {
                  setOpen(false)
                  change(o.value)
                }}
              >
                {o.label}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  )
}
