import type { Medium } from './catalog.ts'

// TMDB assigns different genre IDs to movies and TV, including a shared
// Sci-Fi & Fantasy category for television.
export const genres = {
  'sci-fi': { label: 'Sci-Fi', movie: 878, tv: 10765 },
  drama: { label: 'Drama', movie: 18, tv: 18 },
  fantasy: { label: 'Fantasy', movie: 14, tv: 10765 },
  crime: { label: 'Crime', movie: 80, tv: 80 },
  comedy: { label: 'Comedy', movie: 35, tv: 35 },
  action: { label: 'Action', movie: 28, tv: 10759 },
}

export type Genre = keyof typeof genres

export function isGenre(value: string): value is Genre {
  return Object.hasOwn(genres, value)
}

// TMDB's full genre names are also used in the sample catalog.
export function genreName(genre: Genre, type: Medium) {
  if (type === 'tv') {
    if (genre === 'sci-fi' || genre === 'fantasy') return 'Sci-Fi & Fantasy'
    if (genre === 'action') return 'Action & Adventure'
  }
  return genre === 'sci-fi' ? 'Science Fiction' : genres[genre].label
}

// TMDB has no award data. The nominees come from server/awards.json.
export const awards = { oscars: 'Oscars', emmys: 'Emmys' }
export type Award = keyof typeof awards

export function isAward(value: string): value is Award {
  return Object.hasOwn(awards, value)
}
