import { ArrowLeft, Check, Globe2, CirclePlay } from 'lucide-react'
import { services, type Preferences } from './services.ts'
import type { Config } from './catalog.ts'
import { Choice } from './Choice.tsx'
import { isTv, opensApps } from './tv.ts'
import { LgSettings } from './LgTv.tsx'
import { LocalChannels } from './LocalChannels.tsx'
import { AccountCard } from './SignIn.tsx'
import { TvConnectionTest } from './TvConnectionTest.tsx'

type SettingsProps = {
  prefs: Preferences
  change: (value: Preferences) => void
  region: string
  setRegion: (region: string) => void
  config: Config
  back: () => void
  failed: boolean
}

export function Settings({
  prefs,
  change,
  region,
  setRegion,
  config,
  back,
  failed,
}: SettingsProps) {
  const selected = prefs.subscriptions
  // The TV app opens apps itself, so there's nothing to pair.
  const pairing = config.localTV && !opensApps
  const account = !config.localTV && !config.sample
  return (
    <div className="wrap preference-page">
      <button className="return" onClick={back}>
        <ArrowLeft size={17} /> Back
      </button>
      <h1>Settings</h1>
      <p>Manage your streaming services{pairing ? ', TV' : ''} and location.</p>
      <div className="preference-grid">
        <section>
          <div className="section-title">
            <h2>My Subscriptions</h2>
            <span>
              {selected.length} of {services.length}
            </span>
          </div>
          <p>
            Titles included with your plans appear first in search. Rentals and purchases always cost
            extra.
          </p>
          {services.map((s) => {
            const active = selected.includes(s.key)
            return (
              <button
                className="service-control"
                role="switch"
                aria-checked={active}
                key={s.key}
                aria-label={s.name}
                onClick={() =>
                  change({
                    ...prefs,
                    subscriptions: active ? selected.filter((k) => k !== s.key) : [...selected, s.key],
                  })
                }
              >
                <img alt="" src={s.logo} />
                {s.name}
                <span className="switch">
                  <span />
                </span>
              </button>
            )
          })}
          <button
            className="service-control"
            role="switch"
            aria-checked={prefs.includeFree}
            onClick={() => change({ ...prefs, includeFree: !prefs.includeFree })}
          >
            <CirclePlay />
            Free Services
            <span className="switch">
              <span />
            </span>
          </button>
        </section>
        <div className="preference-side">
          {pairing && <LgSettings />}
          <section>
            <h2>
              <Globe2 />
              Location
            </h2>
            <p>Your country sets which streaming options you see.</p>
            <Choice
              label="Watch region"
              disabled={config.sample}
              value={region}
              change={setRegion}
              options={config.regions.map((r) => ({ value: r.code, label: r.name }))}
            />
            {region === 'US' && <LocalChannels onPc={config.localTV} account={account} />}
          </section>
          {account && <AccountCard />}
          {!isTv && <TvConnectionTest />}
        </div>
      </div>
      {!failed && (
        <small className="autosave">
          <Check size={15} /> Preferences save {account ? 'to your account' : isTv ? 'on this TV' : 'in this browser'}.
          {pairing && ' TV pairing stays on the host PC.'}
        </small>
      )}
    </div>
  )
}
