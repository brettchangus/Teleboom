import { useState } from 'react'
import { useData } from './data.ts'
import type { TvSeason, WatchLink } from './services.ts'

// Both launch paths use the same selection. The local LG server resolves the
// numbers again. The iPhone script accepts the validated provider ID directly.
export function useTvEpisodes(id: number, region: string, service: string, link?: WatchLink) {
  const key = [id, region, service].join('/')
  const [choice, setChoice] = useState({ key, season: 1, episode: 0 })
  const season = choice.key === key ? choice.season : 1
  const { data, error, retry } = useData<TvSeason>(
    link?.episodePicker
      ? 'episodes/' + id + '/' + service + '/' + season + '?region=' + region
      : null,
  )
  const [last, setLast] = useState<{ key: string; seasons: number[] }>()
  const seasons = data?.seasons ?? (last?.key === key ? last.seasons : [])
  const selected =
    data?.episodes.find((e) => choice.key === key && e.number === choice.episode) ??
    data?.episodes[0]
  const pending = !!link?.episodePicker && !data && !error
  const picker = link?.episodePicker && (
    <div className="episode-choice">
      {seasons.length > 0 && (
        <select
          aria-label="TV season"
          value={season}
          onChange={(e) => {
            setLast({ key, seasons })
            setChoice({ key, season: Number(e.target.value), episode: 0 })
          }}
        >
          {seasons.map((n) => (
            <option key={n} value={n}>
              Season {n}
            </option>
          ))}
        </select>
      )}
      {selected && (
        <select
          aria-label="TV episode"
          value={selected.number}
          onChange={(e) => setChoice({ key, season, episode: Number(e.target.value) })}
        >
          {data?.episodes.map((ep) => (
            <option key={ep.number} value={ep.number}>
              {ep.number}. {ep.title}
            </option>
          ))}
        </select>
      )}
      {pending && <span role="status">Finding episodes…</span>}
      {error && (
        <span role="status">
          Episodes unavailable.{' '}
          <button className="setup-link" onClick={retry}>
            Retry
          </button>
        </span>
      )}
    </div>
  )
  const linked = link?.linkedEpisode ?? (link?.episode ? link.tvTarget : undefined)
  const target = selected?.tvTarget ?? linked
  return {
    picker,
    pending,
    launchLink: link && target ? { ...link, episode: false, tvTarget: target } : link,
    selection: selected
      ? { season, episode: selected.number }
      : linked
        ? { linkedEpisode: true }
        : {},
    label: selected
      ? 'Play S' + season + ' E' + selected.number + ' on TV'
      : linked
        ? 'Play linked episode on TV'
        : undefined,
  }
}
