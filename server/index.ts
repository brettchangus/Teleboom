import express from 'express'
import { api } from './api.ts'

const app = express()
const port = Number(process.env.PORT || 5173)
const token = process.env.TMDB_READ_TOKEN?.trim()
const apiKey = process.env.TMDB_API_KEY?.trim()
app.disable('x-powered-by')
app.use('/api', api(token, apiKey))

if (process.argv.includes('--dev')) {
  const { createServer } = await import('vite')
  const vite = await createServer({ server: { middlewareMode: true, hmr: false } })
  app.use(vite.middlewares)
} else {
  app.use(express.static('dist'))
}
app.listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log('Teleboom (' + (token || apiKey ? 'TMDB' : 'sample') + ') at http://127.0.0.1:' + port)
})
