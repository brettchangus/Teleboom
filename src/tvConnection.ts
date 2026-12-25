// Accept only canonical dotted IPv4 addresses on a private network.
export function isLocalTv(address: unknown): address is string {
  if (typeof address !== 'string' || address.length > 15) return false
  const parts = address.split('.')
  if (parts.length !== 4 || parts.some((p) => !/^(0|[1-9]\d{0,2})$/.test(p) || Number(p) > 255))
    return false
  const [a, b] = parts.map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

export type TvResult = 'confirmed' | 'open' | 'timeout' | 'blocked' | 'failed' | 'cancelled'
export type TvPort = 3001 | 3000

// Only the webOS greeting is sent. Never register, pass a pairing key or launch an app here.
export function checkTv(
  address: string,
  port: TvPort,
  signal: AbortSignal,
  connect = (url: string) => new WebSocket(url),
): Promise<TvResult> {
  if (!isLocalTv(address) || (port !== 3000 && port !== 3001))
    throw new Error('Enter a private IPv4 address.')
  if (signal.aborted) return Promise.resolve('cancelled')
  return new Promise((resolve) => {
    let socket: WebSocket
    try {
      socket = connect((port === 3001 ? 'wss://' : 'ws://') + address + ':' + port + '/')
    } catch (error) {
      resolve(error instanceof Error && error.name === 'SecurityError' ? 'blocked' : 'failed')
      return
    }

    let opened = false
    let finished = false
    const timeout = setTimeout(() => finish(opened ? 'open' : 'timeout'), 10000)
    const cancel = () => finish('cancelled')
    function finish(result: TvResult) {
      if (finished) return
      finished = true
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null
      socket.close()
      resolve(result)
    }
    signal.addEventListener('abort', cancel, { once: true })
    socket.onopen = () => {
      opened = true
      try {
        socket.send(JSON.stringify({ id: 'hello', type: 'hello', payload: {} }))
      } catch {
        finish('open')
      }
    }
    socket.onmessage = ({ data }) => {
      if (!opened || typeof data !== 'string' || data.length > 65536) return finish('open')
      try {
        const reply = JSON.parse(data)
        const hello = reply?.type === 'hello' && reply.payload && typeof reply.payload === 'object'
        finish(hello ? 'confirmed' : 'open')
      } catch {
        finish('open')
      }
    }
    socket.onerror = socket.onclose = () => finish(opened ? 'open' : 'failed')
  })
}
