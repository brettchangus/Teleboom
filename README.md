# Teleboom

Find movies and TV shows, see where they’re available, and bookmark titles in this browser. Search results put your included titles first, then any enabled free services, other subscriptions, rentals and purchases. Select a title to see its synopsis, rating, cast, runtime or episode count, and providers.

## Personalize availability

Open **Settings** from the header. Choose Netflix, YouTube TV, HBO MAX, Amazon Prime or Disney+. Selections save automatically in this browser for this site address. All switches start off.

- **My Subscriptions** lists titles included in the selected services. In a title’s details, other subscription offers stay under **Subscription**. A rental, purchase or separate add-on channel never becomes included just because it shares a brand name.
- **Include free services** adds both free and ad-supported options such as Kanopy and Pluto TV. These appear separately from your subscriptions. Some require a library card or account.
- The **My Subscriptions** switch limits browsing, search and watchlist results to titles covered by at least one selected plan. Free services alone never qualify. This choice persists across pages and reloads. **Free to watch** still combines included titles and enabled free services.

## Start on Windows

Use Node.js 24 or newer. In PowerShell, run

```powershell
Set-Location D:\dev\public\Teleboom
npm ci
npm run dev
```

Open [Teleboom](http://127.0.0.1:5173). Press Ctrl+C in the terminal to stop it. If dependencies are already installed, you can skip `npm ci`. To change the port set `PORT` in `.env.local`.

With no credentials, Teleboom uses a local sample of 34 titles, including US provider listings and artwork. The sample is a snapshot, so availability may have changed. Select Amazon Prime, turn on free services and search for **Donnie Darko** to see a mix of providers. The sample’s trending shelf is curated.

## Enable live TMDB searches

1. Sign in to [TMDB API settings](https://www.themoviedb.org/settings/api). Request API access if needed and copy the **API Read Access Token**.
2. In the project folder, copy `.env.example` to `.env.local` if the file does not exist. In PowerShell, run `Copy-Item .env.example .env.local` for the first setup.
3. Edit `.env.local` and paste the token after `TMDB_READ_TOKEN=` without a `Bearer` prefix. As an alternative, fill in `TMDB_API_KEY` with a v3 API key. Leave the unused setting empty. Keep credentials server-side and out of source control.
4. Restart the server. Use the globe in the header to select a watch region. The default region is the United States.

The Node server uses [TMDB search](https://developer.themoviedb.org/reference/search-multi), trending, discover, details, credits and [watch providers](https://developer.themoviedb.org/reference/movie-watch-providers). It caches successful responses for 15 minutes. Additional pages are merged and ranked across loaded results. A subscription tier with ads still counts as a subscription.

TMDB returns a regional watch page with links to services. Provider buttons open that page. Availability can vary by season, language and time. Watchlist entries are saved in browser local storage, and listings refresh for the selected region when you open the watchlist.

## Verify and run the production build

- `npm test` runs local API, ordering, credential handling and sample asset tests. Live API calls are simulated in tests.
- `npm run build` checks TypeScript and builds the React client in `dist`.
- `npm start` runs the Node server and serves the built client. The client uses same-origin `/api` routes, so keep the server running.

## Credits

Movie and TV metadata and artwork come from [TMDB](https://www.themoviedb.org/). This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming availability is provided by [JustWatch](https://www.justwatch.com/) via TMDB. See [TMDB's attribution and licensing information](https://developer.themoviedb.org/docs/faq) before distributing or monetizing the app.
