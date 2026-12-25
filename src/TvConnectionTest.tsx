import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, ChevronDown, CircleAlert, LoaderCircle, LockKeyhole, Radio, Wifi } from 'lucide-react'
import { checkTv, isLocalTv, type TvPort, type TvResult } from './tvConnection.ts'

const labels = {
  confirmed: 'webOS replied',
  open: 'Socket only',
  timeout: 'Timed out',
  blocked: 'Browser blocked',
  failed: 'Failed',
  cancelled: 'Cancelled',
  testing: 'Testing…',
}
const ports = [3001, 3000] as const
type Results = Partial<Record<TvPort, TvResult | 'testing'>>

function summary(results: Results) {
  const outcomes = Object.values(results)
  if (outcomes.includes('testing')) return 'Waiting for the TV. Allow local network access if prompted.'
  if (results[3001] === 'confirmed')
    return 'Your browser reached webOS securely. Pairing and playback are separate steps.'
  if (results[3000] === 'confirmed')
    return 'Only the unencrypted connection reached webOS. The secure connection is still unverified.'
  if (outcomes.includes('open'))
    return 'A connection opened, but the browser didn’t receive a webOS greeting.'
  if (outcomes.includes('cancelled')) return 'Test cancelled.'
  if (outcomes.includes('timeout'))
    return 'Check the TV’s IP address and power. Make sure both devices are on the same home network and avoid guest Wi-Fi.'
  return 'Check the IP address and Wi-Fi. The browser may have rejected the TV certificate or blocked local access. On iPhone, compare Chrome and Safari.'
}

export function TvConnectionTest({ open = false }: { open?: boolean }) {
  const [address, setAddress] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [results, setResults] = useState<Results>({})
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const busy = Object.values(results).includes('testing')
  const tested = Object.keys(results).length > 0

  function run() {
    const ip = address.trim()
    if (!isLocalTv(ip)) {
      setInvalid(true)
      return
    }
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    setResults({ 3001: 'testing', 3000: 'testing' })
    for (const port of ports) {
      checkTv(ip, port, controller.signal).then((result) => {
        if (active.current === controller) setResults((previous) => ({ ...previous, [port]: result }))
      })
    }
  }

  return (
    <section className="tv-test" aria-labelledby="tv-test-title">
      <details open={open}>
        <summary>
          <h2 id="tv-test-title">
            <Wifi size={22} /> Test TV Connection
          </h2>
          <ChevronDown size={18} />
        </summary>
        <p>
          Turn on your LG TV and connect this device to the same home network. Find the TV’s IP address in
          its network settings.
        </p>
        <label htmlFor="tv-test-ip">TV IP address</label>
        <div className="tv-controls">
          <input
            id="tv-test-ip"
            placeholder="192.168.1.20"
            inputMode="decimal"
            enterKeyHint="go"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            value={address}
            aria-invalid={invalid}
            aria-describedby={invalid ? 'tv-ip-error' : undefined}
            onChange={(event) => {
              setAddress(event.target.value)
              setInvalid(false)
              setResults({})
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur()
                run()
              }
            }}
          />
          <button className="action" onClick={busy ? () => active.current?.abort() : run}>
            {busy ? <LoaderCircle size={17} className="spin" /> : <Radio size={17} />}
            {busy ? 'Cancel test' : 'Test TV Connection'}
          </button>
        </div>
        {invalid && (
          <div id="tv-ip-error" role="alert">
            Enter a private IPv4 address, such as 192.168.1.20, without a port.
          </div>
        )}
        <div role="status" aria-live="polite" aria-atomic="true">
          {tested && (
            <>
              <div className="tv-results">
                {ports.map((port) => {
                  const result = results[port]!
                  const Icon =
                    result === 'testing'
                      ? LoaderCircle
                      : result === 'confirmed'
                        ? CheckCircle2
                        : CircleAlert
                  return (
                    <div key={port}>
                      <span>
                        {port === 3001 ? 'Secure' : 'Standard'} · {port}
                      </span>
                      <strong data-result={result}>
                        <Icon size={15} className={result === 'testing' ? 'spin' : ''} />
                        {labels[result]}
                      </strong>
                    </div>
                  )
                })}
              </div>
              <p>{summary(results)}</p>
            </>
          )}
        </div>
        <small>
          <LockKeyhole size={15} />
          Your browser sends a greeting directly to the TV over secure and unencrypted connections. This
          won’t pair the TV or start playback.
        </small>
      </details>
    </section>
  )
}

export function TvTestPage() {
  return (
    <main className="wrap preference-page tv-test-page">
      <h1 className="brand">
        <img src="/teleboom.svg" alt="" />
        Teleboom
      </h1>
      <div className="preference-grid">
        <TvConnectionTest open />
      </div>
    </main>
  )
}
