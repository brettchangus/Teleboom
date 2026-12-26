import { useState, type FormEvent } from 'react'
import { Choice } from './Choice.tsx'
import { useData } from './data.ts'
import type { LocalStation } from './sports.ts'
import { isTv } from './tv.ts'

export function LocalChannels() {
  const { data, error: failed, retry } = useData<LocalStation[]>('stations')
  const [changed, setChanged] = useState<LocalStation[]>()
  const [zip, setZip] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const stations = changed ?? data

  // Buttons stay enabled while saving, or a TV remote would lose its place.
  async function save(body: object) {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      const response = await fetch('/api/stations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Teleboom': 'tv' },
        body: JSON.stringify(body),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      setChanged(result)
      setZip('')
    } catch (e) {
      setError(
        (!(e instanceof TypeError) && e instanceof Error && e.message) ||
          'Could not save. Check that Teleboom is running on your PC.',
      )
    } finally {
      setBusy(false)
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    // Leaving the box closes the TV's keyboard.
    if (isTv) e.currentTarget.querySelector('button')?.focus()
    save({ zip: zip.trim() })
  }

  return (
    <div className="local-channels">
      <p>
        Your ZIP code shows which regional games you get on YouTube TV. It’s saved only on your PC and
        works on all your devices.
      </p>
      <form className="tv-controls" onSubmit={submit} noValidate={isTv}>
        <input
          // LG TVs show a number pad for phone numbers.
          type={isTv ? 'tel' : 'text'}
          aria-label="ZIP code"
          placeholder={stations?.length ? 'New ZIP code' : 'ZIP code'}
          inputMode="numeric"
          autoComplete="postal-code"
          pattern="\d{5}"
          title="5-digit ZIP code"
          maxLength={5}
          required
          value={zip}
          onChange={(e) => setZip(e.target.value)}
        />
        <button className="outline">Save</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {failed && (
        <p role="alert">
          {failed} <button onClick={retry}>Try again</button>
        </p>
      )}
      {!!stations?.length && (
        <>
          <p>Change any station that doesn’t match YouTube TV.</p>
          {stations.map(({ network, id, options }) => (
            <div className="station" key={network}>
              <span>{network}</span>
              <Choice
                label={network + ' station'}
                value={id}
                change={(id) => save({ network, id })}
                options={options.map((o) => ({ value: o.id, label: o.name + ' – ' + o.place }))}
              />
            </div>
          ))}
          <button className="outline" onClick={() => save({ zip: '' })}>
            Remove ZIP code
          </button>
        </>
      )}
    </div>
  )
}
