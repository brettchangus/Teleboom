import express from 'express'
import { api } from './api.ts'
import { createCatalogProvider } from './providers.ts'

const app = express()
const port = Number(process.env.PORT || 5173)
const provider = createCatalogProvider()
app.disable('x-powered-by')
app.use('/api', api(provider))

if (process.argv.includes('--dev')) {
  const { createServer } = await import('vite')
  const vite = await createServer({ server: { middlewareMode: true, hmr: false } })
  app.use(vite.middlewares)
} else {
  app.use(express.static('dist'))
}
app.listen(port, process.env.HOST || '127.0.0.1', () => {
  const name = provider.sample ? 'sample' : provider.source.name
  console.log('Teleboom (' + name + ') at http://127.0.0.1:' + port)
})
