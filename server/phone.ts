// Standalone diagnostic for a phone on the same LAN. No API, TV credentials or .env files.
import express from 'express'
import { existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { resolve } from 'node:path'
import { isLocalTv } from '../src/tvConnection.ts'

const interfaces = Object.values(networkInterfaces()).flatMap((list) =>
  (list ?? []).filter((ip) => !ip.internal && isLocalTv(ip.address)).map((ip) => ip.address),
)
const host = process.argv[2] ?? (interfaces.length === 1 ? interfaces[0] : undefined)
if (!host || !interfaces.includes(host))
  throw new Error(
    'Choose a local interface with npm run tv-test -- <address>. Available: ' + interfaces.join(', '),
  )
if (!existsSync('dist/index.html')) throw new Error('Run npm run build first.')

const app = express()
app.disable('x-powered-by')
app.use((req, res, next) => {
  if (req.hostname !== host || !isLocalTv(req.socket.remoteAddress)) return res.sendStatus(403)
  res.set('Cache-Control', 'no-store')
  res.set('X-Frame-Options', 'DENY')
  next()
})
app.get('/', (req, res) => {
  if (req.query.view !== 'tv-test') return res.redirect('/?view=tv-test')
  res.sendFile(resolve('dist/index.html'))
})
app.get('/teleboom.svg', (_req, res) => res.sendFile(resolve('dist/teleboom.svg')))
app.use('/assets', express.static('dist/assets', { index: false }))
app.listen(4174, host, () => {
  console.log('Open http://' + host + ':4174/ on your phone. Press Ctrl+C to stop serving the test.')
})
