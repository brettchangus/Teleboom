import type { CatalogSource } from '../src/catalog.ts'

// Both the bundled snapshot and the live catalog use these sources.
export const tmdbSource: CatalogSource = {
  name: 'TMDB',
  url: 'https://www.themoviedb.org',
  logo: '/tmdb.svg',
  searchUrl: 'https://www.themoviedb.org/search?query=',
  availability: 'JustWatch',
  availabilityUrl: 'https://www.justwatch.com',
  notice: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
  credits: [
    {
      text: 'IMDb ratings: Information courtesy of IMDb (https://www.imdb.com). Used with permission.',
      url: 'https://www.imdb.com',
    },
  ],
}
