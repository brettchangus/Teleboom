import type { Filter, Medium } from './catalog.ts'

// TMDB assigns different genre IDs to movies and TV, including a shared
// Sci-Fi & Fantasy category for television.
export const genres = {
  // TMDB has no holiday genres, so these are keyword IDs.
  halloween: { label: 'Halloween', movie: 3335, tv: 3335 },
  christmas: { label: 'Christmas', movie: 207317, tv: 207317 },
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

export function genreName(genre: Genre, type: Filter) {
  if (type === 'tv') {
    if (genre === 'sci-fi' || genre === 'fantasy') return 'Sci-Fi & Fantasy'
    if (genre === 'action') return 'Action & Adventure'
  }
  return genres[genre].label
}
// TMDB's full genre name, as used in the sample catalog.
export function tmdbGenre(genre: Genre, type: Medium) {
  return genre === 'sci-fi' && type === 'movie' ? 'Science Fiction' : genreName(genre, type)
}

// TMDB has no award data. The nominees come from server/awards.json.
export const awards = { oscars: 'Oscars', emmys: 'Emmys' }
export type Award = keyof typeof awards

export function isAward(value: string): value is Award {
  return Object.hasOwn(awards, value)
}

export function isHoliday(genre: Genre) {
  return genre === 'halloween' || genre === 'christmas'
}
// Halloween is offered in October, and Christmas from November 15 through January 1.
function inSeason(genre: Genre, date: Date) {
  const day = (date.getMonth() + 1) * 100 + date.getDate()
  return genre === 'halloween' ? day >= 1001 && day <= 1031 : day >= 1115 || day === 101
}

// The genre and award choices for a page. Movies and TV Shows each list only
// their own award, and TV has one category for both sci-fi and fantasy. Pass
// the date to include any holiday that is in season.
export function pills(tab?: Medium, date?: Date): { name: Genre | Award; label: string }[] {
  return [
    ...Object.keys(genres)
      .filter(isGenre)
      .filter((genre) => !isHoliday(genre) || (date && inSeason(genre, date)))
      .filter((genre) => tab !== 'tv' || genre !== 'fantasy')
      .map((name) => ({ name, label: genreName(name, tab ?? 'all') })),
    ...Object.keys(awards)
      .filter(isAward)
      .filter((award) => !tab || award === (tab === 'tv' ? 'emmys' : 'oscars'))
      .map((name) => ({ name, label: awards[name] })),
  ]
}
