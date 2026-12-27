import { createHash, timingSafeEqual } from 'node:crypto'
import type { RequestHandler } from 'express'

const digest = (value: string) => createHash('sha256').update(value).digest()

// Teleboom online is open to anyone who finds its address. A private code keeps
// others from using up the owner's TMDB and hosting allowances.
export function requireCode(code: string | undefined, live: boolean): RequestHandler {
  // Browsers encode the code because headers only carry plain characters.
  const expected = code && digest(encodeURIComponent(code))
  return (req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    if (!expected) {
      if (!live) return next()
      return res
        .status(503)
        .json({ error: 'Set TELEBOOM_ACCESS_CODE where Teleboom is hosted, then publish it again.' })
    }
    const given = req.get('X-Teleboom-Code')
    if (given && timingSafeEqual(digest(given), expected)) return next()
    res.status(401).json({ error: given ? 'That code didn’t work. Try again.' : 'Enter your access code.' })
  }
}
