import { encode } from 'uqr'

export function Qr({ url, label }: { url: string; label: string }) {
  const { size, data } = encode(url, { border: 4 })
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? 'M' + x + ' ' + y + 'h1v1h-1z' : '')))
    .join('')
  return (
    <svg className="qr" viewBox={'0 0 ' + size + ' ' + size} role="img" aria-label={label}>
      <path d={path} />
    </svg>
  )
}
