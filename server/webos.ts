import WebSocket from 'ws'
import type { TLSSocket } from 'node:tls'
import { isLocalTv } from './discovery.ts'

export type Pairing = { address: string; fingerprint: string; clientKey: string }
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
  // Match LG Search. HBO MAX opens its home screen for a bare video UUID.
  const contentId = app === 'hbo' ? 'bolt-video-' + target + '?utm_source=universal_search' : target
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

function openSocket(address: string) {
  // webOS uses a self-signed certificate. Trust it on first pairing and
  // check the saved fingerprint before sending any subsequent credentials.
  return new WebSocket('wss://' + address + ':3001/', {
    rejectUnauthorized: false,
    handshakeTimeout: 5000,
    maxPayload: 128 * 1024,
    perMessageDeflate: false,
  })
}

export function webos(
  device: string | Pairing,
  titleId?: string | AppRequest,
  connect = openSocket,
): Promise<Pairing> {
  const pairing = typeof device === 'string' ? null : device
  const address = typeof device === 'string' ? device : device.address
  if (!isLocalTv(address)) throw new TvError('Enter the TV’s local IPv4 address.')
  const launch = launchPayload(titleId)
  return new Promise((resolve, reject) => {
    const socket = connect(address)
    let fingerprint = ''
    let sent = false
    let finished = false
    const timeout = setTimeout(
      () =>
        fail(
          pairing
            ? 'The TV did not respond. Check its power and network connection.'
            : 'Pairing timed out. Try again and accept the prompt on the TV.',
        ),
      pairing ? 12000 : 60000,
    )
    function finish() {
      finished = true
      clearTimeout(timeout)
      socket.close()
    }
    function fail(message: string) {
      if (finished) return
      finish()
      reject(new TvError(message))
    }
    socket.once('upgrade', (response) => {
      fingerprint = (response.socket as TLSSocket).getPeerCertificate()?.fingerprint256
    })
    socket.once('error', () => fail('Cannot reach the LG TV. Check its address and make sure it is on.'))
    socket.once('close', () =>
      fail('The TV closed the connection. Check the pairing prompt and try again.'),
    )
    socket.once('open', () => {
      if (!fingerprint || (pairing && fingerprint !== pairing.fingerprint))
        return fail('TV identity changed. Check the address, forget this TV and pair again.')
      socket.send(
        JSON.stringify({
          type: 'register',
          id: 'register',
          payload: {
            forcePairing: false,
            pairingType: 'PROMPT',
            manifest: { manifestVersion: 1, appVersion: '1.0', permissions: ['LAUNCH'] },
            ...(pairing ? { 'client-key': pairing.clientKey } : {}),
          },
        }),
      )
    })
    socket.on('message', (raw) => {
      if (finished) return
      let msg
      try {
        msg = JSON.parse(raw.toString())
      } catch {
        return fail('The TV returned an invalid response.')
      }
      if (msg?.type === 'error' || msg?.payload?.returnValue === false)
        return fail(
          sent
            ? 'The TV rejected the request. Check that the app is installed and signed in.'
            : 'Pairing was not accepted. Pair the TV again in Settings.',
        )
      if (msg?.type === 'registered' && !sent) {
        if (!pairing) {
          const clientKey = msg.payload?.['client-key']
          if (typeof clientKey !== 'string' || !clientKey)
            return fail('No pairing key received. Please retry.')
          finish()
          resolve({ address, clientKey, fingerprint })
          return
        }
        sent = true
        socket.send(
          JSON.stringify({
            type: 'request',
            id: 'launch',
            uri: 'ssap://system.launcher/launch',
            payload: launch,
          }),
        )
      } else if (sent && msg?.type === 'response' && msg.id === 'launch' && pairing) {
        if (msg.payload?.returnValue !== true) return fail('The TV did not confirm the launch request.')
        finish()
        resolve(pairing)
      }
    })
  })
}
