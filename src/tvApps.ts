// How to open a streaming app or title on an LG TV. The PC sends these over the
// network, and the TV app uses them itself.
export class TvError extends Error {}

export const tvApps = {
  prime: 'amazon',
  disney: 'com.disney.disneyplus-prod',
  hbo: 'com.wbd.stream',
  'apple-tv': 'com.apple.appletv',
  'youtube-tv': 'youtube.leanback.ytv.v1',
}
export type AppRequest = { app: keyof typeof tvApps; target?: string }

export function launchPayload(request?: string | AppRequest) {
  if (typeof request !== 'object') return netflixPayload(request)
  const { app, target } = request
  if (!Object.hasOwn(tvApps, app)) throw new TvError('Unsupported TV app.')
  const id = tvApps[app]
  if (!target) return { id }
  // Match LG Search. HBO MAX opens its home screen for anything else.
  const contentId = app === 'hbo' ? 'bolt-' + target + '?utm_source=universal_search' : target
  const params =
    app === 'hbo' || app === 'disney'
      ? { contentTarget: contentId, handledBy: 'app' }
      : { contentTarget: contentId }
  return { id, contentId, params }
}

export function netflixPayload(titleId?: string) {
  if (!titleId) return { id: 'netflix' }
  if (!/^\d{5,12}$/.test(titleId)) throw new TvError('Invalid Netflix title ID.')
  // Netflix's webOS launch argument, as used by LG Connect SDK. This is
  // passed to the app as a string, never fetched by the Teleboom server.
  const contentId =
    'm=' +
    encodeURIComponent('http://api.netflix.com/catalog/titles/movies/' + titleId) +
    '&source_type=4'
  return { id: 'netflix', contentId, params: { contentId } }
}

// The TV's own launcher reads the title from params. Netflix needs it under a
// different name there, and shows its home screen otherwise.
export function ownLaunchPayload(request?: string | AppRequest) {
  const payload = launchPayload(request)
  if (!('contentId' in payload)) return payload
  const { id, contentId, params } = payload
  return { id, params: typeof request === 'string' ? { contentTarget: contentId } : params }
}
