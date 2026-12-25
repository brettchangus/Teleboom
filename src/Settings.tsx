import { ArrowLeft, Check, Globe2, CirclePlay } from 'lucide-react'
import { services, type Preferences } from './services.ts'
import type { Config } from './catalog.ts'
import { LgSettings } from './LgTv.tsx'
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
  return (
    <div className="wrap preference-page">
      <button className="return" onClick={back}>
        <ArrowLeft size={17} /> Back
      </button>
      <h1>Settings</h1>
      <p>Manage your streaming services{config.localTV ? ', TV' : ''} and watch region.</p>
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
          {config.localTV && <LgSettings />}
          <TvConnectionTest />
          <section>
            <h2>
              <Globe2 />
              Watch region
            </h2>
            <p>See streaming options available in your country.</p>
            <select
              aria-label="Watch region"
              disabled={config.sample}
              value={region}
              onChange={(e) => setRegion(e.target.value)}
            >
              {config.regions.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </select>
          </section>
        </div>
      </div>
      {!failed && (
        <small className="autosave">
          <Check size={15} /> Preferences save in this browser.
          {config.localTV && ' TV pairing stays on the host PC.'}
        </small>
      )}
    </div>
  )
}
