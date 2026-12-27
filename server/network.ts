import { networkInterfaces } from 'node:os'

// Accept only canonical dotted IPv4 addresses on a private network.
export function isLocalTv(address: unknown): address is string {
  if (typeof address !== 'string' || address.length > 15) return false
  const parts = address.split('.')
  if (parts.length !== 4 || parts.some((p) => !/^(0|[1-9]\d{0,2})$/.test(p) || Number(p) > 255))
    return false
  const [a, b] = parts.map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

// The private network adapter that other devices at home use to reach this PC.
export function homeAdapter(requested: string | undefined, command: string) {
  const adapters = Object.values(networkInterfaces()).flatMap((list) =>
    (list ?? []).filter((a) => !a.internal && isLocalTv(a.address)),
  )
  const host = requested ?? (adapters.length === 1 ? adapters[0].address : undefined)
  const adapter = adapters.find((a) => a.address === host)
  const prefix = Number(adapter?.cidr?.split('/')[1])
  if (!adapter || !(prefix >= 16 && prefix <= 32)) {
    throw new Error(
      'Choose a private network with npm run ' +
        command +
        ' -- <PC IP>. Available: ' +
        adapters.map((a) => a.address).join(', '),
    )
  }
  return { host: adapter.address, netmask: adapter.netmask, prefix }
}
