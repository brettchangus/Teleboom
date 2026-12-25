import { networkInterfaces } from 'node:os'
import { isLocalTv } from '../src/tvConnection.ts'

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
