import express from 'express'
import { api } from '../../server/api.ts'

const app = express()
app.disable('x-powered-by')
app.use(
  '/api',
  api(process.env.TMDB_READ_TOKEN?.trim(), process.env.TMDB_API_KEY?.trim(), { localTV: false }),
)
app.listen(Number(process.env.PORT || 3000))
