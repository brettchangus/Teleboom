import { createSocket } from 'node:dgram'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'

export function isLocalTv(address: unknown): address is string {
  if (typeof address !== 'string' || !isIPv4(address)) return false
  const [a, b] = address.split('.').map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

const service = 'urn:lge-com:service:webos-second-screen:1'
const request = [
  'M-SEARCH * HTTP/1.1',
  'HOST: 239.255.255.250:1900',
  'MAN: "ssdp:discover"',
  'MX: 2',
  'ST: ' + service,
  '',
  '',
].join('\r\n')

function findOnNetwork(address: string) {
  return new Promise<string[]>((resolve) => {
    const socket = createSocket('udp4')
    const found = new Set<string>()
    let finished = false
    const timer = setTimeout(done, 2600)
    function done() {
      if (finished) return
      finished = true
      clearTimeout(timer)
      socket.close()
      resolve([...found])
    }
    socket.once('error', done)
    socket.on('message', (message, peer) => {
      if (isLocalTv(peer.address) && message.toString().toLowerCase().includes(service))
        found.add(peer.address)
    })
    socket.bind(0, address, () => {
      try {
        socket.setMulticastTTL(1)
        socket.setMulticastInterface(address)
        socket.send(request, 1900, '239.255.255.250')
      } catch {
        done()
      }
    })
  })
}

async function searchNetworks() {
  const addresses = Object.values(networkInterfaces()).flatMap((list) =>
    (list ?? []).filter((ip) => !ip.internal && isLocalTv(ip.address)).map((ip) => ip.address),
  )
  return [...new Set((await Promise.all(addresses.map(findOnNetwork))).flat())]
}

export async function findTelevisions(search = searchNetworks) {
  // Each pass already waits 2.6 seconds for replies from all TVs.
  for (let attempt = 0; attempt < 3; attempt++) {
    const found = await search()
    if (found.length) return found
  }
  return []
}
