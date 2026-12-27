import express from 'express'
import serverless from 'serverless-http'
import { requireCode } from '../../server/access.ts'
import { api } from '../../server/api.ts'

const token = process.env.TMDB_READ_TOKEN?.trim()
const apiKey = process.env.TMDB_API_KEY?.trim()
const app = express()
app.disable('x-powered-by')
app.use(
  '/api',
  requireCode(process.env.TELEBOOM_ACCESS_CODE?.trim(), !!(token || apiKey)),
  api(token, apiKey, { localTV: false }),
)
export const handler = serverless(app)
