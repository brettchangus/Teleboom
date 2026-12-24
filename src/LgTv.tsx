import { useEffect, useRef, useState } from 'react'
import { Check, LoaderCircle, ScanLine, Tv } from 'lucide-react'
import { key, type Title } from './catalog.ts'
import { useData, useLocal } from './data.ts'

type Status = { address: string | null }

async function tvRequest<T>(action: string, body: object = {}, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/lg/' + action, {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Teleboom': 'tv' },
    body: JSON.stringify(body),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'Unable to contact the TV.')
  return result as T
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'The TV request failed. Please try again.'
}

export function LgSettings({ onPaired }: { onPaired?: () => void }) {
  const { data, error, retry } = useData<Status>('lg')
  const [address, setAddress] = useState('')
  const [found, setFound] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  async function run(action: 'pair' | 'discover' | 'forget' | 'launch') {
    setBusy(action)
    setNotice('')
    try {
      if (action === 'discover') {
        const { addresses } = await tvRequest<{ addresses: string[] }>('discover')
        setFound(addresses)
        if (addresses.length === 1) setAddress(addresses[0])
        if (!addresses.length)
          setNotice('No LG TV found. Enter its IP address from the TV network settings.')
      } else if (action === 'launch') {
        await tvRequest('launch', { appOnly: true })
        setNotice('The TV accepted the Netflix launch request.')
      } else {
        await tvRequest(action, action === 'pair' ? { address: address.trim() } : {})
        setAddress('')
        setFound([])
        retry()
        if (action === 'pair') onPaired?.()
      }
    } catch (e) {
      setNotice(message(e))
    } finally {
      setBusy('')
    }
  }
  return (
    <section className="lg-panel">
      <div className="section-title">
        <h2>
          <Tv size={22} /> LG TV
        </h2>
        {data?.address && (
          <span className="tv-paired">
            <Check size={14} /> Paired
          </span>
        )}
      </div>
      {data?.address ? (
        <>
          <p>LG webOS · {data.address}</p>
          <div className="tv-controls">
            <button className="outline" disabled={!!busy} onClick={() => run('launch')}>
              Open Netflix
            </button>
            <button className="tv-text" disabled={!!busy} onClick={() => run('forget')}>
              Forget TV
            </button>
          </div>
        </>
      ) : data ? (
        <>
          <p>Turn on your LG TV and connect it to the same network as this computer.</p>
          <div className="tv-controls">
            <button className="outline" disabled={!!busy} onClick={() => run('discover')}>
              <ScanLine size={16} /> Find TV
            </button>
            <input
              aria-label="LG TV IP address"
              placeholder="TV IP address"
              inputMode="decimal"
              value={address}
              maxLength={15}
              disabled={!!busy}
              onChange={(e) => setAddress(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && address.trim()) run('pair')
              }}
            />
            <button className="action" disabled={!!busy || !address.trim()} onClick={() => run('pair')}>
              Pair TV
            </button>
          </div>
          {!!found.length && (
            <div className="tv-choices">
              {found.map((ip) => (
                <button
                  key={ip}
                  aria-pressed={ip === address}
                  disabled={!!busy}
                  onClick={() => setAddress(ip)}
                >
                  <Tv size={15} /> {ip}
                </button>
              ))}
            </div>
          )}
        </>
      ) : error ? (
        <p role="alert">
          {error} <button onClick={retry}>Retry</button>
        </p>
      ) : (
        <p>Checking pairing…</p>
      )}
      {(busy || notice) && (
        <div className="tv-notice" role="status">
          {busy && <LoaderCircle size={17} className="spin" />}
          {busy === 'pair'
            ? 'Accept the pairing request on your TV with the remote.'
            : busy === 'discover'
              ? 'Looking for LG TVs…'
              : busy
                ? 'Connecting…'
                : notice}
        </div>
      )}
    </section>
  )
}

export function WatchOnTv({ item }: { item: Title }) {
  const { data, error, retry } = useData<Status>('lg')
  const [links, saveLinks, saveFailed] = useLocal<Record<string, string>>('teleboom.netflix', {})
  const savedId = links[key(item)]
  const [pair, setPair] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [link, setLink] = useState('')
  const [manual, setManual] = useState(false)
  const lookup = useRef<AbortController | null>(null)
  useEffect(() => () => lookup.current?.abort(), [item.type, item.id])
  async function watch(mode: 'title' | 'link' | 'app') {
    if (!data?.address) {
      setPair(true)
      return
    }
    setBusy(true)
    setNotice('')
    try {
      let netflixId = mode === 'link' ? link.trim() : savedId
      if (mode === 'title' && !savedId) {
        const controller = new AbortController()
        lookup.current = controller
        const result = await tvRequest<{ netflixId: string | null }>(
          'resolve',
          { type: item.type, id: item.id },
          controller.signal,
        )
        if (controller.signal.aborted) return
        if (!result.netflixId) {
          setNotice('Couldn’t verify a Netflix link for ' + item.title + '. You can save one below.')
          setManual(true)
          return
        }
        netflixId = result.netflixId
      }
      const result = await tvRequest<{ netflixId?: string }>(
        'launch',
        mode === 'app' ? { appOnly: true } : { netflixId },
      )
      if (mode === 'link' && result.netflixId) {
        saveLinks({ ...links, [key(item)]: result.netflixId })
        setLink('')
      }
      setNotice(
        mode === 'app'
          ? 'Netflix launch accepted.'
          : 'Title sent. If Netflix opens its home screen, select the title with your remote.',
      )
    } catch (e) {
      setNotice(message(e))
      setManual(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="tv-watch">
      <div className="tv-controls">
        <button className="action" disabled={!data || busy} onClick={() => watch('title')}>
          {busy ? <LoaderCircle className="spin" size={17} /> : <Tv size={17} />} Watch on TV
        </button>
        <span>Netflix · {data?.address ? (savedId ? 'Saved link' : 'LG TV') : 'Pair LG TV'}</span>
        {data?.address && (
          <button className="tv-text" onClick={() => setManual(!manual)} aria-expanded={manual}>
            Options
          </button>
        )}
      </div>
      {pair && !data?.address && (
        <LgSettings
          onPaired={() => {
            setPair(false)
            retry()
          }}
        />
      )}
      {manual && data?.address && (
        <div className="tv-controls tv-manual">
          <input
            aria-label="Netflix title link or ID"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="Netflix title link or ID"
          />
          <button className="outline" disabled={busy || !link.trim()} onClick={() => watch('link')}>
            Send &amp; save
          </button>
          {savedId && (
            <button
              className="tv-text"
              disabled={busy}
              onClick={() => {
                const next = { ...links }
                delete next[key(item)]
                saveLinks(next)
                setNotice('Saved link removed. Watch on TV will look up the title again.')
              }}
            >
              Forget link
            </button>
          )}
          <a
            className="tv-text"
            href={'https://www.netflix.com/search?q=' + encodeURIComponent(item.title)}
            target="_blank"
            rel="noreferrer"
          >
            Search Netflix
          </a>
          <button className="tv-text" disabled={busy} onClick={() => watch('app')}>
            Open Netflix
          </button>
        </div>
      )}
      {saveFailed && <div role="alert">This browser couldn’t save changes to Netflix links.</div>}
      {(notice || error) && (
        <div className="tv-notice" role="status">
          {notice || error}
        </div>
      )}
    </div>
  )
}
