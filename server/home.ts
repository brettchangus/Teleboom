import express from 'express'
import { BlockList } from 'node:net'
import { existsSync } from 'node:fs'
import { api } from './api.ts'
import { createCatalogProvider } from './providers.ts'
import { browserAccess } from './browserAccess.ts'
import { homeAdapter } from './network.ts'

// Explicit home mode only. The normal local server and Netlify never enable this.
const { host, netmask, prefix } = homeAdapter(process.argv[2], 'home')
if (!existsSync('dist/index.html')) throw new Error('Run npm run build first.')
const network = host
  .split('.')
  .map((b, i) => Number(b) & Number(netmask.split('.')[i]))
  .join('.')
const lan = new BlockList()
lan.addSubnet(network, prefix)
const port = Number(process.env.PORT || 4173)
const origin = 'http://' + host + ':' + port
const home = browserAccess(origin)
const app = express()
app.disable('x-powered-by')
app.use((req, res, next) => {
  res.set('X-Frame-Options', 'DENY')
  res.set('Referrer-Policy', 'no-referrer')
  if (req.socket.localAddress === host) {
    if (req.get('host') !== host + ':' + port || !lan.check(req.socket.remoteAddress ?? ''))
      return res.sendStatus(403)
    // The PC can open this address too. Only other devices need a code.
    res.locals.homeClient = req.socket.remoteAddress !== host
  } else if (!['127.0.0.1:' + port, 'localhost:' + port].includes(req.get('host') ?? '')) {
    return res.sendStatus(403)
  }
  next()
})
app.use('/api', api(createCatalogProvider(), { home }))
app.use(express.static('dist'))
app.listen(port, '127.0.0.1', () =>
  console.log('PC settings: http://127.0.0.1:' + port + '/?view=settings'),
)
app.listen(port, host, () => console.log('Phone: ' + origin))
