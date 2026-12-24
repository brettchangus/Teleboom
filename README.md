# Teleboom

Find a movie or TV show and see which of your subscriptions already covers it. Teleboom puts included titles first, separates rentals and purchases, and can send a Netflix title directly to a paired LG webOS TV.

![Teleboom Discover page with search, genres and trending titles](docs/discover.jpg)

## Quick start

Install [Node.js 24 or newer](https://nodejs.org/) and [Git](https://git-scm.com/downloads). Run these commands in PowerShell, Terminal or a Linux shell.

```sh
git clone https://github.com/brettchangus/Teleboom.git
cd Teleboom
npm ci
npm run dev
```

Open [Teleboom on your computer](http://127.0.0.1:5173/). Leave the terminal running while you use the app. Press **Ctrl+C** to stop it.

**Try it without an API key.** The sample catalog has 34 titles, local artwork and a snapshot of US listings. In **Settings**, select **Apple TV**, then search for *Severance*. Open the title to see Apple TV under **My Subscriptions**. Sample availability can differ from current listings.

## Enable live search

1. Sign in to [TMDB API settings](https://www.themoviedb.org/settings/api), request API access if needed and copy your API Read Access Token.
2. In the project directory, create `.env.local` from [.env.example](.env.example). Skip this step if the file already exists.

   | Shell | Command |
   | --- | --- |
   | Windows PowerShell | `Copy-Item .env.example .env.local` |
   | macOS or Linux | `cp .env.example .env.local` |

3. In `.env.local`, paste your token after `TMDB_READ_TOKEN=`. If you use a v3 API key instead, fill in `TMDB_API_KEY=`. Leave the other field empty.
4. Restart `npm run dev` and select your watch region in **Settings**. The default is the United States.

The Node server contacts TMDB and caches successful responses for 15 minutes. Keep credentials in the ignored `.env.local` file. If port 5173 is busy, set `PORT` to an available port in that file and use the address printed at startup.

## Find something to watch

- **Search** suggests titles as you type. Clear the search to return to the page you were browsing.
- **Discover** offers popular titles by genre. Ranking considers popularity, rating and vote count.
- **Filters** set a minimum release year and viewer rating. Returning series also qualify by the premiere date of their latest season. You can select multiple US content rating groups, such as PG-13 / TV-14 and R / TV-MA.
- **Watchlist** saves titles in this browser. The watchlist, preferences and saved Netflix links are local to the browser and site address.

<p align="center">
  <img src="docs/mobile.jpg" alt="Popular crime titles and filters on a phone" width="36%">
  <img src="docs/title.jpg" alt="Stranger Things details with cast, Netflix availability and Watch on TV" width="53%">
</p>

## Choose your subscriptions

In **Settings**, select Netflix, YouTube TV, HBO MAX, Amazon Prime, Disney+ or Apple TV. All switches start off. Selections save automatically.

| Option | What appears |
| --- | --- |
| **My Subscriptions** | Titles included with your selected plans. Separate add-on channels, store rentals and purchases do not qualify. |
| **Include free services** | Free and ad-supported offers. Some services, such as Kanopy, may require a library card or account. |
| **Free to watch** | Your subscriptions plus any free services you enabled. |

Open a title for its cast, synopsis and viewing options. Other plans appear under **Subscription**. Availability can vary by region and season. **View on TMDB** opens the regional watch page.

![Subscription switches, LG TV pairing and watch region in Settings](docs/settings.jpg)

## Watch Netflix on an LG TV

TV control is optional. Open Teleboom at `localhost` or `127.0.0.1` on the computer running the server. That computer and the TV must be on the same home network.

1. Turn on the LG webOS TV and sign in to Netflix on the TV.
2. In **Settings → LG TV**, choose **Find TV**. Teleboom tries up to three times. If discovery fails, enter the TV’s local IPv4 address from its network settings.
3. Choose **Pair TV** and accept the prompt with your remote. **Open Netflix** tests the connection.
4. Open a title that lists Netflix and select **Watch on TV**. Some TV versions may ask you to choose a profile, select an episode or press Play.

Teleboom tries verified mappings and TMDB’s Netflix link first. When needed, it checks the exact IMDb ID with [WatchHub](https://watchhub.strem.io/manifest.json) and the Wikidata entity for a [Netflix ID](https://www.wikidata.org/wiki/Property:P1874). Successful matches are cached for 15 minutes.

If there’s no clear match, use **Options → Search Netflix**, paste the title link or numeric ID, then choose **Send & save**. A watch link may identify a single episode. Choose **Forget link** to restore automatic matching.

**Pairing and privacy.** Teleboom uses SSDP discovery and a secure WebSocket on port 3001. It stores the TV address, certificate fingerprint and pairing key in `~/.teleboom/lg-tv.json` under the server user’s home directory. Anyone using Teleboom on that computer can send Netflix launch requests. **Forget TV** deletes the local pairing. Pair again if the TV’s address or certificate changes. Teleboom never asks for your Netflix password.

## Test and build

| Command | Purpose |
| --- | --- |
| `npm test` | Run the local tests with simulated API and TV responses. No credentials or TV are required. |
| `npm run build` | Check TypeScript and build the React client in `dist/`. |
| `npm start` | Run the Node server with the built client. Run the build first. |

The React client calls the Express server through same-origin `/api` routes. A static upload of `dist/` alone will leave those routes unavailable. The server listens on the local computer by default. A cloud deployment would need a separate connection to the home network for TV control.

## Deploy on Netlify

Connect the repository to a Netlify project. [netlify.toml](netlify.toml) selects Node 24 and publishes the built client from `dist/`. [Netlify Server](https://docs.netlify.com/build/server/) handles `/api/*` with Express.

For live data, add `TMDB_READ_TOKEN` to that project's environment variables for the production context. Use the Functions scope when available. Keep the token server-side and out of Git. Redeploy after changing it. Check `/api/config` for `"sample": false`. Deployments without a credential use the sample catalog.

The hosted app omits the local TV controls. Run Teleboom on your home computer for LG pairing and playback.

## Credits and license

Teleboom’s original source code is available under the [MIT License](LICENSE).

Movie and TV metadata and artwork come from [TMDB](https://www.themoviedb.org/). This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming availability is provided by [JustWatch](https://www.justwatch.com/) via TMDB.

The MIT license covers Teleboom’s own work. Third-party posters, backdrops, logos, trademarks and catalog data remain subject to their respective owners’ rights, including material in `public/art/`, `public/tmdb.svg`, `server/sample.json` and the screenshots. Review [TMDB’s attribution and licensing guidance](https://developer.themoviedb.org/docs/faq) before redistributing those assets or using the service commercially.
