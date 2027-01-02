# Teleboom

Find a movie or TV show and see which of your subscriptions already covers it. Teleboom puts included titles first, separates rentals and purchases, and can open streaming apps on a paired LG webOS TV.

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

### TMDB (default)

1. Sign in to [TMDB API settings](https://www.themoviedb.org/settings/api), request API access if needed and copy your API Read Access Token.
2. In the project directory, create `.env.local` from [.env.example](.env.example). Skip this step if the file already exists.

   | Shell | Command |
   | --- | --- |
   | Windows PowerShell | `Copy-Item .env.example .env.local` |
   | macOS or Linux | `cp .env.example .env.local` |

3. In `.env.local`, paste your token after `TMDB_READ_TOKEN=`. If you use a v3 API key instead, fill in `TMDB_API_KEY=`. Leave the other field empty.
4. Restart `npm run dev` and select your watch region under **Settings → Location**. The default is the United States.

The Node server contacts TMDB and caches successful responses for 15 minutes. Keep credentials in the ignored `.env.local` file. If port 5173 is busy, set `PORT` to an available port in that file and use the address printed at startup.

### Watchmode

Get an API key from [Watchmode](https://api.watchmode.com/). In the existing `.env.local` file, set both variables below and restart the server. Keep the key on the server.

```dotenv
CATALOG_PROVIDER=watchmode
WATCHMODE_API_KEY=your-key-here
```

Select an enabled country in **Settings**. Search for a saved title, check its streaming offers and open a direct link. Switching back only requires setting `CATALOG_PROVIDER=tmdb` and restarting. The Watchmode key alone never changes the active catalog. Selecting Watchmode without its key stops startup.

Watchmode charges by API request and requested data. Discover can load several shelves at once. Each catalog page fetches details and regional availability for up to eight titles. Typing uses a separate autocomplete request without individual title lookups. Each running server shares identical requests and caches successful responses for 15 minutes. Monitor usage in your Watchmode account, especially on serverless deployments where caches are separate.

Watchmode uses its own ratings, cast, links and regional release calendar. Listings without a verified playback destination remain visible as text. Holiday filters use a title search. The optional IMDb ratings download and TMDB playback overrides run only with the TMDB adapter. The bundled artwork, sample data and award maintenance script still have separate dependencies.

## Find something to watch

- **Search** in the title bar, the floating bar on phones and the Discover banner opens the same search box at the top of the screen. It suggests titles and games as you type. Search for a team, league or event, such as *Warriors* or *Sun Bowl*, to see its games for the next seven days and where they’re on. As with titles, search shows every service, not just yours. Press <kbd>/</kbd> to open it from a keyboard, and go back to return to the page you were browsing.
- The **Discover** banner rotates through the titles trending now.
- With TMDB, **Coming soon** on Discover lists popular movies with a streaming or digital date in the next 90 days, your subscriptions first. Movie tiles and details show the date too. **Digital** means no service is named, which usually means rent or buy. Dates cover US movies, come from TMDB’s contributors and can change.
- **Discover**, **Movies** and **TV Shows** offer popular titles by genre. Select a genre again in Movies or TV Shows to clear it. They start sorted by **Popularity**, a mix of current popularity, rating and vote count.
- **Halloween** appears with the genres in October, and **Christmas** from November 15 through January 1.
- **Oscars** and **Emmys** list nominees, newest first, and label the winners. Movies has Oscars and TV Shows has Emmys. Oscars covers every competitive category. Emmys covers the drama, comedy and limited series awards since 1976. See [Update the award lists](#update-the-award-lists).
- **Sort** orders Movies, TV Shows and genre pages by popularity, rating or release date. Rating needs at least 300 votes. Release date shows the newest first and uses the series premiere for TV shows.
- **Filters** set a minimum release year and viewer rating, and a maximum movie length. Movie length doesn’t affect TV shows. Returning series also qualify by the premiere date of their latest season. You can select multiple US content rating groups, such as PG-13 / TV-14 and R / TV-MA.
- **Sports** shows which service has each live and upcoming NFL, NBA, MLB, NHL and college game for the next seven days. Select a sport to see only its games. With **My Subscriptions** off, NFL, NBA, MLB and NHL games without a national channel appear too.
- **Watchlist** saves titles in this browser. The watchlist, preferences and saved Netflix links are local to the browser and site address. When Teleboom is [online](#deploy-on-netlify), your account keeps the watchlist and preferences for all your devices.

<p align="center">
  <img src="docs/mobile.jpg" alt="Popular crime titles and filters on a phone" width="36%">
  <img src="docs/title.jpg" alt="Stranger Things details with cast, Netflix availability and Watch on TV" width="53%">
</p>

### Where sports listings come from

Games, scores and channels come from ESPN’s public scoreboards, which need no key but are undocumented and may change. Scores refresh every 30 seconds while the page is open. Teleboom matches US national channels to the services that include them, using the list in [src/sports.ts](src/sports.ts). Update that list if a service gains or loses a channel. YouTube TV means its base plan, and TNT, TBS and truTV games on HBO MAX need its Standard or Premium plan. League passes, NFL Sunday Ticket and MLB Network are left out.

ABC, CBS, Fox and NBC split some games between their local stations, such as Sunday afternoon NFL games. To see the ones you get, enter your ZIP code under **Settings → Location** on any device. Teleboom picks the nearest station for each network, and you can change any that don’t match YouTube TV. The ZIP code is saved in `~/.teleboom/stations.json` on the PC, or with your account when Teleboom is [online](#deploy-on-netlify), and is never sent to another service.

Station listings come from [epgshare01](https://epgshare01.online/), a free community guide that covers about the next three days. It’s about 60 MB, so Teleboom reads it only when games are split, checks for a new copy at most every three hours, and keeps only your stations’ games. An online copy may read it again after a quiet spell. **Your local game** lists the possible games when there’s no ZIP code, your station isn’t in the guide or its listing isn’t out yet. Stations and ZIP code locations are saved in `server/stations.json`, built from Wikipedia and US Census data. Run `npm run stations` to rebuild it when stations change networks.

Team channels are listed only for Bay Area ZIP codes so far: Warriors and Giants games on NBC Sports Bay Area, and Sharks games on NBC Sports California, both under YouTube TV. ESPN doesn’t always name these channels, so Teleboom assumes a team’s own channel has every regular season and playoff game that isn’t exclusive to a national channel. The list is in [server/sports.ts](server/sports.ts). Check it before each season.

Single national games, including the 4:25 PM Eastern NFL window, are listed on their own. NHL and MLB games on ESPN+ or ESPN Unlimited are blacked out in the teams’ home areas. College lists every top-division football game and basketball games with ranked teams.

## Choose your subscriptions

In **Settings**, select Netflix, YouTube TV, HBO MAX, Amazon Prime, Disney+ or Apple TV. These start on, and **Free Services** starts off. Selections save automatically.

| Option | What appears |
| --- | --- |
| **My Subscriptions** | Titles included with your selected plans. This switch starts on for browsing and your watchlist. Turn it off to see everything. Searching by title always looks everywhere. Separate add-on channels, store rentals and purchases do not qualify. |
| **Free Services** | Free and ad-supported offers. Some services, such as Kanopy, may require a library card or account. |

Open a title for its trailer, cast, synopsis and viewing options. YouTube TV is listed after your other subscriptions because it often has commercials. **More like this** lists similar titles, with the ones on your subscriptions first. Select a cast member to see their other movies and shows. Trailers play from YouTube. Trailers and cast pages need live search. Other plans appear under **Subscription**. Availability can vary by region and season. **View on TMDB** opens the regional watch page.

Stars show the active catalog’s user scores. With TMDB, a title’s details also show its **IMDb** rating, from the [ratings file](https://data.imdb.com/non-commercial-datasets/) IMDb publishes daily for personal, non-commercial use. The server downloads the file (about 9 MB) when you first open a title, then once a day while it’s running.

![Subscription switches, LG TV pairing and watch region in Settings](docs/settings.jpg)

## Watch now

Open a title and select **Watch now** next to a provider to open that title on your current device. **Watch episode** opens a specific episode. The service may ask you to sign in or choose a profile. If a direct link is unavailable, **Search** looks up the title on YouTube TV. With TMDB, other listings open TMDB’s regional watch page. Rentals, purchases and add-on channels keep their own listings.

Teleboom checks the title’s regional offers before showing links. In the US, opening a title in live mode can send its IMDb ID to [WatchHub](https://watchhub.strem.io/manifest.json) to find additional provider links. Enabling free services also allows links for Kanopy, Pluto TV and Tubi.

On the local server, choose a service above the listings if several are available. **Watch on TV** sends a title identifier to the LG app when one is available. This is experimental on HBO MAX, Prime Video, Disney+ and Apple TV. Apple TV titles and HBO MAX movies open to their page, where you press Play. **Open app on TV** launches the service so you can find the title with your remote. YouTube TV supports the app launch only. Pairing instructions are below.

## Watch on TV from your phone

On Windows, double-click **Start Teleboom.cmd** to start the home server with the current build. Keep the window open. Run `npm run build` after changing the app.

On the paired PC, run `npm run build` and then `npm run home`. If you have more than one private network adapter, choose the PC’s home Wi-Fi address with `npm run home -- <PC-IP>`. Leave this server running. It serves the same app on the PC and your home network on port 4173 by default.

1. On the PC, open [Teleboom Settings](http://127.0.0.1:4173/?view=settings). Pair the LG TV if needed, then choose **Connect phone**.
2. Scan the QR code with the phone’s camera and open the link. Teleboom connects the phone and shows **Connected** in **Settings**. The PC replaces the QR code with the number of connected phones. The QR code works once and expires after five minutes or five wrong guesses.
3. Select a streaming service, choose an episode when available and tap the TV button. The PC sends the command while the browser stays on the title. If HBO MAX asks for a profile, select it and tap the episode again.

Use only on trusted home Wi-Fi. The PC serves the catalog to its local subnet over HTTP. The connection code and browser cookie travel over that network without encryption. Do not forward the port. Browser access lasts up to 30 days. The server stores only token hashes and expiration times in `~/.teleboom/browsers.json`. Choose **Disconnect this browser** on your phone or **Disconnect All** on the PC to revoke access. TV discovery and pairing are available only on the PC, at either address.

The previous [a-Shell mini extension](extensions/ashell/) is archived separately. Its scripts and links are excluded from the active build.

For supported US Disney+ and HBO MAX series, choose a season and episode in the TV controls. Teleboom looks up public episode listings on the provider’s site and caches the results for 15 minutes. The button shows the selected season and episode. It defaults to the first available episode of season 1. Your provider’s watch history is unavailable to Teleboom. **Play linked episode on TV** means the listing supplies a specific episode without a verified episode number. **Open app only** remains available if the TV ignores an episode link.

## Install the app on an LG TV

The TV app is a full-screen Teleboom you control with the remote. It opens the copy running on your PC, so the PC must be on with **Start Teleboom.cmd** running, or a copy [on Netlify](#deploy-on-netlify), which needs no PC. Updates to either appear on the TV without reinstalling. It needs webOS TV 22 or newer.

1. Create a free [LG developer account](https://webostv.developer.lge.com/). On the TV, install **Developer Mode** from the LG app store, sign in, turn on **Dev Mode Status** and let the TV restart. Open the app again and turn on **Key Server**.
2. On the PC, install LG’s command line tool and prepare the app.

   ```sh
   npm install -g @webos-tools/cli
   npm run tv-app
   ares-package dist-tv/app -o dist-tv
   ```

   For a copy on Netlify, use `npm run tv-app -- https://your-site.netlify.app` instead.

3. Add the TV with its IP address, then enter the passphrase shown in the Developer Mode app.

   ```sh
   ares-setup-device --add tv --info "host=<TV IP>" --info "port=9922" --info "username=prisoner"
   ares-novacom --device tv --getkey
   ```

4. Install and open Teleboom.

   ```sh
   ares-install --device tv dist-tv/com.teleboom.tv_1.0.0_all.ipk
   ares-launch --device tv com.teleboom.tv
   ```

LG’s Developer Mode expires after up to 1,000 hours, and the TV then removes the app. Open **Developer Mode** on the TV and choose **Extend** before then. If the PC’s address changes, repeat steps 2 and 4. Reserving the address in your router avoids this.

The TV app opens streaming apps itself, so it doesn’t need pairing. [Pair the TV](#watch-netflix-on-an-lg-tv) only to control it from the PC or your phone.

With Teleboom on a PC, subscriptions and the watchlist are saved separately on the TV. To preview the TV layout in a desktop browser, open Teleboom with `/?tv=1` and use the arrow keys, Enter and Escape. It lasts until you close the tab.

## Update the award lists

TMDB has no award data, so nominees are saved in `server/awards.json`. After new nominations or winners are announced, run `npm run awards -- oscars` or `npm run awards -- emmys`. This needs `TMDB_READ_TOKEN` in `.env.local`. The Oscar list takes about three minutes. Look over any titles the script reports as missing or unsure, and add fixes to `corrections` in `scripts/awards.ts`.

Oscar nominations come from [DLu/oscar_data](https://github.com/DLu/oscar_data) (BSD 2-Clause). Emmy nominations come from Wikipedia’s [drama](https://en.wikipedia.org/wiki/Primetime_Emmy_Award_for_Outstanding_Drama_Series), [comedy](https://en.wikipedia.org/wiki/Primetime_Emmy_Award_for_Outstanding_Comedy_Series) and [limited series](https://en.wikipedia.org/wiki/Primetime_Emmy_Award_for_Outstanding_Limited_or_Anthology_Series) pages (CC BY-SA 4.0).

## Watch Netflix on an LG TV

TV control is optional. Open Teleboom at `localhost` or `127.0.0.1` on the computer running the server. That computer and the TV must be on the same home network.

1. Turn on the LG webOS TV and sign in to Netflix on the TV.
2. In **Settings → LG TV**, choose **Find TV**. Teleboom tries up to three times. If discovery fails, enter the TV’s local IPv4 address from its network settings.
3. Choose **Pair TV** and accept the prompt with your remote. **Open Netflix** tests the connection.
4. Open a title that lists Netflix and select **Watch on TV**. Some TV versions may ask you to choose a profile, select an episode or press Play.

With the TMDB adapter, Teleboom tries verified mappings and TMDB’s Netflix link first. When needed, it checks the exact IMDb ID with [WatchHub](https://watchhub.strem.io/manifest.json) and the Wikidata entity for a [Netflix ID](https://www.wikidata.org/wiki/Property:P1874). Successful matches are cached for 15 minutes.

If there’s no clear match, use **Options → Search Netflix**, paste the title link or numeric ID, then choose **Send & save**. A watch link may identify a single episode. Choose **Forget link** to restore automatic matching.

**Pairing and privacy.** Teleboom uses SSDP discovery and a secure WebSocket on port 3001. It stores the TV address, certificate fingerprint and pairing key in `~/.teleboom/lg-tv.json` under the server user’s home directory. Anyone using Teleboom on that computer can send streaming app launch requests. **Forget TV** deletes the local pairing. Pair again if the TV’s address or certificate changes. Teleboom never asks for your streaming passwords.

## Test and build

| Command | Purpose |
| --- | --- |
| `npm test` | Run the local tests with simulated API and TV responses. No credentials or TV are required. |
| `npm run build` | Check TypeScript and build the React client in `dist/`. |
| `npm start` | Run the Node server with the built client. Run the build first. |

The React client calls the Express server through same-origin `/api` routes. A static upload of `dist/` alone will leave those routes unavailable. The server listens on the local computer by default.

### Catalog providers

The local, home and Netlify servers all call [createCatalogProvider](server/providers.ts) at startup. Unless Watchmode is selected, either TMDB credential selects live data. Without a TMDB credential in default mode, the bundled sample catalog runs offline for movie and TV searches. Netlify requires sign-in for every live catalog.

To add a provider, implement [CatalogProvider](server/catalogProvider.ts), register it in the factory and test it through the Express router as shown in [providers.test.ts](tests/providers.test.ts). Keep credentials, upstream genre IDs and plan IDs inside the adapter. Map direct subscriptions to Teleboom service keys. Use `service: null` for unrecognized plans and add-ons so a similar name cannot accidentally mark them as included. Omit `service` only for name-only listings.

Map free and ad-supported offers to the supported playback keys (`kanopy`, `pluto`, `tubi`). Provide at least one watch region. Providers with `sample: true` must support the US, because the API rejects any other region for them. Teleboom prefers the saved region, then the US, then the first supported region. API requests without a `region` default to `US`, even if the provider doesn't support it. Set each provider's public attribution links, logo and credit text in its `source` configuration. See [the TMDB example](server/tmdbSource.ts).

#### Title IDs

The app saves a Teleboom key such as `tv/549` in watchlists, Netflix links and award lists. The API translates between these keys and each catalog's own title IDs using [TitleIds](server/titleIds.ts). TMDB and the sample catalog retain their original numbers, so existing saves need no migration. Person IDs, service IDs and playback targets remain separate.

The [Watchmode adapter](server/watchmode.ts) learns ID pairs from search and details responses. Titles with an explicit null TMDB ID use 10,000,000,000 plus their Watchmode ID. On a fresh server, the adapter checks a saved legacy key through Watchmode’s external ID search. It checks a Watchmode-only key against the returned title details. Neither operation requires a TMDB request.

Mappings are held in memory. Conflicting assignments are rejected within a running server. An ambiguous or missing external match leaves a saved title unavailable. Award pages resolve only the requested slice of saved nominees and retain nomination and win years.

## Deploy on Netlify

Online, Teleboom works on your phone, computer and [LG TV](#install-the-app-on-an-lg-tv) without a PC running at home.

1. Connect the repository to a Netlify project. [netlify.toml](netlify.toml) builds the client into `dist/` and runs the Express API as one [Netlify Function](https://docs.netlify.com/build/functions/overview/).
2. In the project’s environment variables, add `TMDB_READ_TOKEN` or set both Watchmode variables from [the setup instructions](#watchmode). Never commit credentials.
3. Turn on [Netlify Identity](https://docs.netlify.com/manage/security/secure-access-to-sites/identity/overview/) for the project and set **Registration** to **Invite only**. Teleboom refuses sign-ins until you do, so strangers can’t use up your catalog and Netlify allowances. For **Continue with Google**, add Google under **External providers**.
4. Deploy, then invite people from the project’s **Identity** page, starting with yourself. The email opens Teleboom, where they choose a password or continue with Google.

On the TV, type an email and password with the remote, or scan the QR code and approve the sign-in on a phone. Google sign-in needs the phone, because Google blocks it inside TV apps.

Each device stays signed in for 180 days after it was last used. Select your icon at the top of the page for a menu with **Profile**, **Watchlist**, **Settings** and **Log Out**. Profile changes your first name and icon. The name starts as the first name on your Google account, if you use one. After you delete someone from **Identity**, their devices are signed out within about an hour. Sessions are kept in [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/) with the person’s email and a hash of the device’s key.

Teleboom on a home PC doesn’t use accounts. An online copy using the sample catalog allows public access.

Each account keeps its first name, icon, watchlist, subscriptions, country, ZIP code and station choices in Netlify Blobs, so they’re the same on every device. A device that’s already open gets changes from the others when you come back to it. Signing out clears them from that device. Deleting someone from **Identity** deletes them the next time one of their devices opens Teleboom.

The first Sports page after a quiet spell takes a few seconds longer when it needs station listings.

Controlling the TV from a phone or computer needs Teleboom on a home PC, because a website can’t reach your TV. The TV app opens streaming apps itself.

## Credits and license

Teleboom’s original source code is available under the [MIT License](LICENSE).

The Watchmode adapter uses [Watchmode](https://www.watchmode.com/) for catalog data and availability. The default catalog’s movie and TV metadata and artwork come from [TMDB](https://www.themoviedb.org/). This product uses the TMDB API but is not endorsed or certified by TMDB. IMDb ratings: Information courtesy of IMDb (https://www.imdb.com). Used with permission. Streaming availability is provided by [JustWatch](https://www.justwatch.com/) via TMDB.

The MIT license covers Teleboom’s own work. Third-party posters, backdrops, logos, trademarks and catalog data remain subject to their respective owners’ rights, including material in `public/art/`, `public/tmdb.svg`, `server/sample.json` and the screenshots. Review [TMDB’s attribution and licensing guidance](https://developer.themoviedb.org/docs/faq) before redistributing those assets or using the service commercially.
