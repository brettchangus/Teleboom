import { useEffect, useRef, useState } from 'react'
import { Check, LoaderCircle, ScanLine, Tv } from 'lucide-react'
import { encode } from 'uqr'
import { key, type Title } from './catalog.ts'
import { get, useData, useLocal } from './data.ts'
import { Choice } from './Choice.tsx'
import { isTv, openApp, opensApps } from './tv.ts'
import { useTvEpisodes } from './TvEpisodes.tsx'
import type { services, WatchLinks } from './services.ts'
import type { AppRequest } from './tvApps.ts'

type Status = {
  address?: string | null
  remote?: boolean
  connected?: boolean
  homeUrl?: string
  phones?: number
}

async function tvRequest<T>(action: string, body: object = {}, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/lg/' + action, {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Teleboom': 'tv' },
    body: JSON.stringify(body),
  })
  const result = await response.json()
  if (response.status === 401) throw new BrowserExpired()
  if (!response.ok) throw new Error(result.error ?? 'Unable to contact the TV.')
  return result as T
}

class BrowserExpired extends Error {}

function message(error: unknown) {
  if (error instanceof TypeError)
    return 'Check that the PC is running Teleboom and connected to Wi-Fi.'
  return error instanceof Error ? error.message : 'The TV request failed. Please try again.'
}

// The code stays in the URL fragment, which browsers don't send to the server.
const connectHash = '#connect='

function ConnectQr({ url }: { url: string }) {
  const { size, data } = encode(url, { border: 4 })
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? 'M' + x + ' ' + y + 'h1v1h-1z' : '')))
    .join('')
  return (
    <svg className="qr" viewBox={'0 0 ' + size + ' ' + size} role="img" aria-label="Phone connection QR code">
      <path d={path} />
    </svg>
  )
}

function BrowserControls({ status, refresh }: { status: Status; refresh: () => void }) {
  const [code, setCode] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [phones, setPhones] = useState(status.phones ?? 0)
  const phonesBefore = useRef(0)
  const panel = useRef<HTMLDivElement>(null)
  const remote = status.remote
  useEffect(() => {
    if (!code) return
    const timer = setTimeout(() => setCode(''), 300000)
    return () => clearTimeout(timer)
  }, [code])
  // Phones connect from their own page, so the PC has to check for them.
  useEffect(() => {
    if (remote) return
    const controller = new AbortController()
    const timer = setInterval(() => {
      get<Status>('lg', controller.signal)
        .then(({ phones = 0 }) => {
          if (controller.signal.aborted) return
          setPhones(phones)
          if (phones > phonesBefore.current) setCode('')
        })
        .catch(() => {})
    }, 2000)
    return () => {
      clearInterval(timer)
      controller.abort()
    }
  }, [remote, code])
  useEffect(() => {
    if (!remote || !location.hash.startsWith(connectHash)) return
    const scanned = location.hash.slice(connectHash.length)
    // Codes work once, so remove it before a reload or bookmark can reuse it.
    history.replaceState(history.state, '', location.pathname + location.search)
    panel.current?.scrollIntoView({ block: 'center' })
    if (!status.connected) run('connect', scanned)
  }, [])
  async function run(action: 'code' | 'connect' | 'disconnect' | 'revoke', scanned?: string) {
    setBusy(true)
    setNotice('')
    try {
      const result = await tvRequest<{ code?: string; phones?: number }>(
        action,
        scanned ? { code: scanned } : {},
      )
      phonesBefore.current = result.phones ?? 0
      setPhones(phonesBefore.current)
      setCode(result.code ?? '')
      if (remote) refresh()
      else if (action === 'revoke') setNotice('All browsers disconnected.')
    } catch (e) {
      if (e instanceof BrowserExpired) refresh()
      else setNotice(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="browser-tv" ref={panel}>
      {isTv ? (
        <p>
          {status.connected
            ? 'This TV opens apps through your PC. Keep Teleboom running there while you watch.'
            : 'On your PC, open Teleboom Settings and pair this TV under LG TV.'}
        </p>
      ) : remote ? (
        status.connected ? (
          <>
            <p>
              {status.address
                ? 'Connected through your PC. Keep Teleboom running there while you watch.'
                : 'Pair the LG TV in Teleboom Settings on your PC.'}
            </p>
            <button className="tv-text" disabled={busy} onClick={() => run('disconnect')}>
              Disconnect this browser
            </button>
          </>
        ) : busy ? (
          <p role="status">Connecting to your PC…</p>
        ) : (
          <p>
            On your PC, open Teleboom Settings and choose <b>Connect phone</b> under LG TV. Scan the
            QR code with this phone’s camera.
          </p>
        )
      ) : (
        <>
          {phones > 0 ? (
            <p className="phones" role="status">
              <Check size={16} /> {phones} {phones === 1 ? 'phone' : 'phones'} connected
            </p>
          ) : (
            <p>Control this TV from a phone on your home Wi-Fi.</p>
          )}
          <div className="tv-controls">
            <button className="outline" disabled={busy} onClick={() => run('code')}>
              {code ? 'New QR code' : phones > 0 ? 'Connect another phone' : 'Connect phone'}
            </button>
            <button className="tv-text" disabled={busy} onClick={() => run('revoke')}>
              Disconnect All
            </button>
          </div>
          {code && (
            <div role="status">
              <p>Scan with your phone’s camera within 5 minutes. Each code connects one phone.</p>
              <ConnectQr url={status.homeUrl + '/?view=settings' + connectHash + code} />
            </div>
          )}
        </>
      )}
      {notice && (
        <div className="tv-notice" role="status">
          {notice}
        </div>
      )}
    </div>
  )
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
            <Check size={14} /> {data.remote ? 'Connected' : 'Paired'}
          </span>
        )}
      </div>
      {data?.remote ? (
        <BrowserControls status={data} refresh={retry} />
      ) : data?.address ? (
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
          {data.homeUrl && <BrowserControls status={data} refresh={retry} />}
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
            <button
              className="action"
              disabled={!!busy || !address.trim()}
              onClick={() => run('pair')}
            >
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

type TvApp = (typeof services)[number]

export function WatchOnTv({
  item,
  region,
  apps,
  links,
  loading,
}: {
  item: Title
  region: string
  apps: TvApp[]
  links?: WatchLinks
  loading: boolean
}) {
  const { data: pairing, error, retry } = useData<Status>(opensApps ? null : 'lg')
  const data = opensApps ? { address: 'this TV' } : pairing
  const [savedLinks, saveLinks, saveFailed] = useLocal<Record<string, string>>(
    'teleboom.netflix',
    {},
  )
  const savedId = savedLinks[key(item)]
  const [selection, select] = useState('')
  // Until one is chosen, prefer a service that can open the title itself.
  const app =
    apps.find((s) => s.key === selection) ??
    apps.find(
      (s) => s.key === 'netflix' || links?.[s.key]?.tvTarget || links?.[s.key]?.episodePicker,
    ) ??
    apps[0]
  const netflix = app.key === 'netflix'
  const {
    picker,
    pending,
    launchLink: linkInfo,
    selection: episodeSelection,
    label,
  } = useTvEpisodes(item.id, region, app.key, links?.[app.key])
  const direct = netflix || (linkInfo?.tvTarget && !linkInfo.episode)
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
      if (!netflix) {
        const appOnly = mode === 'app' || !direct
        if (opensApps)
          await openApp({
            app: app.key as AppRequest['app'],
            target: appOnly ? undefined : linkInfo?.tvTarget,
          })
        else
          await tvRequest('launch', {
            service: app.key,
            type: item.type,
            id: item.id,
            region,
            appOnly,
            ...episodeSelection,
          })
        setNotice(
          opensApps
            ? 'Opening ' + app.name + '.'
            : appOnly
              ? 'Opening ' + app.name + ' on your TV.'
              : 'Sent to ' + app.name + ' on your TV.',
        )
        return
      }
      let netflixId = mode === 'link' ? link.trim() : savedId
      if (mode === 'title' && !savedId) {
        const controller = new AbortController()
        lookup.current = controller
        const result = opensApps
          ? await get<{ netflixId: string | null }>('netflix/' + key(item), controller.signal)
          : await tvRequest<{ netflixId: string | null }>(
              'resolve',
              { type: item.type, id: item.id },
              controller.signal,
            )
        if (controller.signal.aborted) return
        if (!result.netflixId) {
          setNotice(
            'Couldn’t verify a Netflix link for ' +
              item.title +
              (isTv ? '. Open Netflix to search for it.' : '. You can save one below.'),
          )
          setManual(true)
          return
        }
        netflixId = result.netflixId
      }
      if (opensApps) {
        await openApp(mode === 'app' ? undefined : netflixId)
        setNotice('Opening Netflix.')
        return
      }
      const result = await tvRequest<{ netflixId?: string }>(
        'launch',
        mode === 'app' ? { appOnly: true } : { netflixId },
      )
      if (mode === 'link' && result.netflixId) {
        saveLinks({ ...savedLinks, [key(item)]: result.netflixId })
        setLink('')
      }
      setNotice(
        mode === 'app'
          ? 'Netflix launch accepted.'
          : 'Title sent. If Netflix opens its home screen, select the title with your remote.',
      )
    } catch (e) {
      if (e instanceof BrowserExpired) {
        retry()
        return
      }
      setNotice(message(e))
      setManual(true)
    } finally {
      setBusy(false)
    }
  }
  const watchLabel = isTv ? 'Watch on ' + app.name : 'Watch on TV'
  if (pairing?.remote && !pairing.address)
    return (
      <div className="tv-watch">
        {!isTv && <strong>Watch on TV</strong>}
        <BrowserControls status={pairing} refresh={retry} />
      </div>
    )
  return (
    <div className="tv-watch">
      <div className="tv-controls">
        {apps.length > 1 && (
          <Choice
            label="TV streaming service"
            value={app.key}
            disabled={busy}
            change={(service) => {
              select(service)
              setNotice('')
              setManual(false)
            }}
            options={apps.map((s) => ({ value: s.key, label: s.name }))}
          />
        )}
        {picker}
        <button
          className="action"
          disabled={!data || busy || (!netflix && (loading || pending))}
          onClick={() => watch('title')}
        >
          {busy ? <LoaderCircle className="spin" size={17} /> : <Tv size={17} />}
          {netflix
            ? watchLabel
            : loading || pending
              ? 'Checking TV link…'
              : direct
                ? (label ?? watchLabel)
                : isTv
                  ? 'Open ' + app.name
                  : 'Open app on TV'}
        </button>
        {!isTv && (
          <span>
            {apps.length === 1 && app.name + ' · '}
            {!data
              ? 'Checking TV…'
              : data.address
                ? netflix && savedId
                  ? 'Saved link'
                  : 'LG TV'
                : 'Pair LG TV'}
          </span>
        )}
        {!netflix && direct && data?.address && (
          <button className="tv-text" disabled={busy} onClick={() => watch('app')}>
            Open app only
          </button>
        )}
        {netflix && data?.address && isTv && (
          <button className="tv-text" disabled={busy} onClick={() => watch('app')}>
            Open app only
          </button>
        )}
        {netflix && data?.address && !isTv && (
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
      {netflix && manual && data?.address && !isTv && (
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
                const next = { ...savedLinks }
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
