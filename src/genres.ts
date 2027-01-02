import type { Filter, Medium } from './catalog.ts'

export const genres = {
  halloween: 'Halloween',
  christmas: 'Christmas',
  'sci-fi': 'Sci-Fi',
  drama: 'Drama',
  fantasy: 'Fantasy',
  crime: 'Crime',
  comedy: 'Comedy',
  action: 'Action',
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
  return genres[genre]
}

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
