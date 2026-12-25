import { services, type WatchLink } from '../../../src/services.ts'

export function shortcutName(service: (typeof services)[number]) {
  return service.key === 'netflix' ? 'TBNetflix' : 'Teleboom ' + service.name
}

function netflixTitleId(link?: WatchLink) {
  if (!link || link.episode) return
  return /^https:\/\/(?:www\.)?netflix\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?title\/(\d{5,12})\/?$/i.exec(
    link.url,
  )?.[1]
}

// a-Shell mini opens URL commands in its shared Shortcuts directory.
// Only digits can reach the fixed command. Never interpolate a URL or title.
export function netflixOnTvUrl(link?: WatchLink) {
  const id = netflixTitleId(link)
  if (id) return 'ashellmini:' + encodeURIComponent('python3 teleboom.py netflix ' + id)
}

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

// Send only a service-specific token. The phone constructs the webOS payload,
// including Disney's punctuation, outside the shell.
function phoneTarget(service: string, link?: WatchLink) {
  const target = link?.tvTarget
  if (link?.episode || !target || typeof target !== 'string') return
  switch (service) {
    case 'hbo':
      if (uuid.test(target)) return target
      break
    case 'disney': {
      const prefix = 'page=play&id='
      if (target.startsWith(prefix) && uuid.test(target.slice(prefix.length)))
        return target.slice(prefix.length)
      break
    }
    case 'prime':
      if (
        /^[A-Z0-9]{10,32}$/.test(target) ||
        (target.startsWith('amzn1.dv.gti.') && uuid.test(target.slice(13)))
      )
        return target
      break
    case 'apple-tv':
      if (/^umc\.cmc\.[a-z0-9]{15,36}$/i.test(target)) return target
  }
}

export function phoneLaunch(service: string, link?: WatchLink) {
  if (service === 'netflix') {
    const url = netflixOnTvUrl(link)
    if (url) return { url, direct: true, fallback: undefined }
    return
  }
  if (!['hbo', 'prime', 'disney', 'apple-tv'].includes(service)) return
  const app = 'ashellmini:' + encodeURIComponent('python3 teleboom.py ' + service)
  const target = phoneTarget(service, link)
  return target
    ? { url: app + '%20' + target, direct: true, fallback: app }
    : { url: app, direct: false, fallback: undefined }
}

// Use a direct link from a tap. Waiting for a fetch before navigating can
// lose the user gesture required to switch apps on iOS.
export function shortcutUrl(key: string, link?: WatchLink) {
  const service = services.find((s) => s.key === key)
  if (!service) return
  const url = 'shortcuts://run-shortcut?name=' + encodeURIComponent(shortcutName(service))
  if (key !== 'netflix') return url
  const id = netflixTitleId(link)
  if (id) return url + '&input=text&text=' + id
}
