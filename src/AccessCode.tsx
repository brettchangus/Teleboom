import { useState, type FormEvent } from 'react'
import { codeKey } from './data.ts'
import { isTv } from './tv.ts'

// Asked once on each device when Teleboom runs online.
export function AccessCode({ message, retry }: { message: string; retry: () => void }) {
  const [code, setCode] = useState('')
  const [failed, setFailed] = useState(false)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    // Leaving the box closes the TV's keyboard.
    if (isTv) e.currentTarget.querySelector('button')?.focus()
    if (!code.trim()) return
    try {
      localStorage.setItem(codeKey, JSON.stringify(code.trim()))
      retry()
    } catch {
      setFailed(true)
    }
  }
  return (
    <main className="message access">
      <img src="/teleboom.svg" alt="" />
      <h1>Teleboom</h1>
      <p role="status">{failed ? 'Allow this site to save data, then try again.' : message}</p>
      <form className="tv-controls" onSubmit={submit}>
        <input
          aria-label="Access code"
          placeholder="Access code"
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <button className="action">Continue</button>
      </form>
    </main>
  )
}
