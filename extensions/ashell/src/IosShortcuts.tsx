import { useEffect, useRef, useState } from 'react'
import phoneScript from './teleboom.py?raw'
import scriptAsset from './teleboom.py?url&no-inline'
import { phoneInstallUrl } from './phoneInstall.ts'
import { isLocalTv } from '../../../src/tvConnection.ts'
import { ArrowUpRight, Layers, Tv } from 'lucide-react'
import { services, type WatchLink, type WatchLinks } from '../../../src/services.ts'
import { useTvEpisodes } from '../../../src/TvEpisodes.tsx'
import { netflixOnTvUrl, phoneLaunch, shortcutName, shortcutUrl } from './shortcuts.ts'

const example = { url: 'https://www.netflix.com/title/80057281' }
const isIPhone = /iPhone|iPod/.test(navigator.userAgent)
const installUrl = phoneInstallUrl(
  location.origin,
  scriptAsset,
  import.meta.env.PHONE_SCRIPT_SHA256,
)

export function ShortcutSettings({
  enabled,
  change,
}: {
  enabled: string[]
  change: (keys: string[]) => void
}) {
  const panel = useRef<HTMLElement>(null)
  const source = useRef<HTMLDetailsElement>(null)
  const [address, setAddress] = useState('')
  const [copyStatus, setCopyStatus] = useState('Copy Python script')
  async function copyScript() {
    const details = source.current
    const text = details?.querySelector('textarea')
    if (!details || !text) return
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(phoneScript)
      else {
        // LAN previews over HTTP do not expose the async clipboard API.
        const wasOpen = details.open
        details.open = true
        text.focus()
        text.select()
        text.setSelectionRange(0, text.value.length)
        if (!document.execCommand('copy')) throw new Error()
        text.blur()
        details.open = wasOpen
      }
      setCopyStatus('Copied')
    } catch {
      details.open = true
      text.focus()
      text.select()
      setCopyStatus('Select all and copy below')
    }
  }
  useEffect(() => {
    if (location.hash === '#ios-shortcuts') panel.current?.scrollIntoView()
  }, [])
  function toggle(service: (typeof services)[number]) {
    const active = enabled.includes(service.key)
    return (
      <button
        key={service.key}
        className="service-control"
        role="switch"
        aria-checked={active}
        onClick={() =>
          change(active ? enabled.filter((s) => s !== service.key) : [...enabled, service.key])
        }
      >
        <img alt="" src={service.logo} />
        {shortcutName(service)}
        <span className="switch">
          <span />
        </span>
      </button>
    )
  }
  return (
    <section className="ios-shortcuts" id="ios-shortcuts" ref={panel}>
      <h2>
        <Layers size={22} /> iPhone TV controls
      </h2>
      <p>Use Netflix, HBO MAX, Disney+, Prime Video and Apple TV over home Wi-Fi.</p>
      {installUrl && (
        <>
          <div className="tv-controls">
            <a className="action" href={installUrl}>
              Update TV controls <ArrowUpRight size={16} />
            </a>
          </div>
          <p>
            Tap once to install or replace <b>teleboom.py</b> in a-Shell mini. Your pairing stays in
            place. When you see <b>Teleboom ready</b>, return here and open a title.
          </p>
        </>
      )}
      <details>
        <summary>Test an app on your TV</summary>
        <p>
          Netflix may start Stranger Things. Other buttons open the app without choosing a title.
        </p>
        <div className="tv-controls">
          <a className="outline" href={netflixOnTvUrl(example)}>
            <Tv size={16} /> Test with Stranger Things
          </a>
          {services.map((service) => {
            const action = phoneLaunch(service.key)
            return (
              action && (
                <a key={service.key} className="outline" href={action.url}>
                  Open {service.name}
                </a>
              )
            )
          })}
        </div>
      </details>
      <details>
        <summary>Pair a new TV</summary>
        <p>
          Install{' '}
          <a
            href="https://apps.apple.com/us/app/a-shell-mini/id1543537943"
            className="setup-link"
            target="_blank"
            rel="noreferrer"
          >
            a-Shell mini
          </a>{' '}
          and use Update TV controls above. Enter the TV’s IP address below, then accept the prompt
          on your TV.
        </p>
        <div className="tv-controls">
          <input
            aria-label="LG TV address for iPhone"
            placeholder="TV IP address"
            inputMode="decimal"
            autoComplete="off"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </div>
        {isLocalTv(address.trim()) ? (
          <div className="tv-controls">
            <a
              className="action"
              href={
                'ashellmini:' + encodeURIComponent('python3 teleboom.py pair ' + address.trim())
              }
            >
              Pair with {address.trim()}
            </a>
          </div>
        ) : (
          address && <p role="alert">Enter a private IPv4 address.</p>
        )}
      </details>
      <details>
        <summary>View script or install manually</summary>
        <p>
          If the update didn’t work, copy the script and type these lines in a-Shell mini. Press
          Return after each and allow pasting when prompted.
        </p>
        <div className="tv-controls">
          <button className="action" onClick={copyScript}>
            {copyStatus}
          </button>
        </div>
        <details ref={source}>
          <summary>View Python script</summary>
          <textarea aria-label="Teleboom Python script" readOnly value={phoneScript} rows={6} />
        </details>
        <pre>{'cd ~shortcuts\npbpaste > teleboom.py'}</pre>
      </details>
      <details>
        <summary>Optional Apple Shortcuts fallback</summary>
        <p>Only set this up if the direct a-Shell mini link doesn’t open on your iPhone.</p>
        <ol>
          <li>
            Create an Apple shortcut named <b>TBNetflix</b>.
          </li>
          <li>
            Add <b>Match Text</b> on <b>Shortcut Input</b> using this pattern.
          </li>
        </ol>
        <pre>{'^[0-9]{5,12}$'}</pre>
        <p>
          Add a-Shell mini’s <b>Execute Command</b> action and choose <b>In App</b>. Enter the
          following command, inserting the <b>Matches</b> variable after the space. Only use the
          matched digits.
        </p>
        <pre>
          python3 teleboom.py netflix <b>Matches</b>
        </pre>
        <p>
          Save the shortcut and turn on TBNetflix below to show <b>Send title to Netflix</b> for
          matching titles.
        </p>
        {services.filter((s) => s.key === 'netflix').map(toggle)}
        <div className="tv-controls">
          <a className="outline" href={shortcutUrl('netflix', example)}>
            Test TBNetflix <ArrowUpRight size={16} />
          </a>
        </div>
      </details>
      <details>
        <summary>Forget this TV</summary>
        <p>Run this in a-Shell mini to delete this phone’s saved pairing.</p>
        <pre>python3 ~shortcuts/teleboom.py forget</pre>
      </details>
      <details>
        <summary>Optional app shortcuts</summary>
        <p>
          Create a shortcut with each name you enable below. Set its TV remote action to launch that
          app on your TV. These shortcuts open the app without selecting a title.
        </p>
        {services.filter((s) => s.key !== 'netflix').map(toggle)}
      </details>
    </section>
  )
}

function PhoneLaunch({
  app,
  link,
  id,
  region,
}: {
  app: (typeof services)[number]
  link?: WatchLink
  id: number
  region: string
}) {
  const { picker, pending, launchLink, label } = useTvEpisodes(id, region, app.key, link)
  const action = phoneLaunch(app.key, launchLink)
  if (!action) return null
  return (
    <div className="phone-launch">
      <div className="phone-provider">
        <img src={app.logo} width="30" height="30" alt="" />
        <span>{app.key === 'prime' ? 'Prime Video' : app.name}</span>
      </div>
      {picker}
      {!pending && (
        <a className={action.direct ? 'action' : 'outline'} href={action.url}>
          <Tv size={16} /> {action.direct ? (label ?? 'Watch on TV') : 'Open app on TV'}
        </a>
      )}
      {(action.fallback || pending) && (
        <a className="tv-text" href={action.fallback ?? action.url}>
          Open app only
        </a>
      )}
    </div>
  )
}

export function ShortcutActions({
  id,
  region,
  apps,
  enabled,
  links,
  loading,
}: {
  apps: typeof services
  id: number
  region: string
  enabled: string[]
  links?: WatchLinks
  loading: boolean
}) {
  const direct =
    isIPhone && !loading
      ? apps
          .filter((app) => phoneLaunch(app.key, links?.[app.key]))
          .map((app) => (
            <PhoneLaunch key={app.key} app={app} link={links?.[app.key]} id={id} region={region} />
          ))
      : []
  const actions = apps.map((app) => {
    if (!enabled.includes(app.key)) return null
    const url = shortcutUrl(app.key, links?.[app.key])
    if (!url) return null
    return (
      <a key={app.key} href={url} className="outline">
        <Tv size={16} />
        {app.key === 'netflix' ? 'Send title to Netflix' : 'Open ' + app.name}
        <ArrowUpRight size={14} />
      </a>
    )
  })
  if (!direct.length && !actions.some(Boolean)) return null
  return (
    <div className="tv-watch ios-actions">
      {direct.length > 0 && <div className="tv-controls">{direct}</div>}
      {actions.some(Boolean) && (
        <>
          <h4>On TV via iOS Shortcuts</h4>
          <div className="tv-controls">{actions}</div>
        </>
      )}
    </div>
  )
}
