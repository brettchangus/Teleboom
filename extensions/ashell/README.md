# Archived a-Shell mini extension

This optional integration is outside the active app and build. It previously opened a-Shell mini on an iPhone to send LG commands without a running PC. The instructions below describe that version.

Run its tests from the repository root with `node --test extensions/ashell/tests/*.test.ts` and `python -B -m unittest discover -s extensions/ashell/tests`. To revisit the integration, see the components in `src/IosShortcuts.tsx`, the separate stylesheet and the Vite configuration in this directory. The components use the current app’s services and episode picker. The old Settings page stored enabled shortcuts in `teleboom.shortcuts`.

## Send titles from an iPhone

Open **Settings → iPhone TV controls** in Teleboom on your home Wi-Fi. Tap **Update TV controls** and allow [a-Shell mini](https://apps.apple.com/us/app/a-shell-mini/id1543537943) to open. This downloads the Python script from the current build, checks its SHA-256 digest and replaces `teleboom.py` in [a-Shell’s shared Shortcuts directory](https://github.com/holzschu/a-shell#shortcuts). Only use the update link from a trusted Teleboom site. It preserves your existing pairing. Return to Teleboom when a-Shell displays **Teleboom ready**. For a new phone, use **Pair a new TV** and accept the TV prompt.

Tap **Watch on TV** on a supported Netflix, HBO MAX, Prime Video, Disney+ or Apple TV listing. The [iPhone URL handler](https://github.com/holzschu/a-shell/blob/master/a-Shell/SceneDelegate.swift#L5602-L5623) runs the installed script with a service name and validated title ID. Direct launches beyond Netflix are experimental. A profile picker, app home page or title details may appear. **Open app only** skips the title. **Open app on TV** is available when there is no supported title ID, including series links that would otherwise select an episode.

**Test an app on your TV** checks each installed app. The Netflix test may start Stranger Things. Apple Shortcuts are optional, and existing shortcuts remain available. If using the TBNetflix fallback, only pass matched digits to the shell.

For supported US Disney+ and HBO MAX series, choose a season and episode in the TV controls. Teleboom looks up public episode listings on the provider’s site and caches the results for 15 minutes. The button shows the selected season and episode. It defaults to the first available episode of season 1. Your provider’s watch history is unavailable to Teleboom. **Play linked episode on TV** means the listing supplies a specific episode without a verified episode number. **Open app only** remains available if the TV ignores an episode link.

The phone stores the TV address, certificate fingerprint and launch key in a local JSON file at `~/Library/Application Support/Teleboom/lg-tv.json` inside a-Shell mini. Other scripts in that app can read it and device backups may include it. Keep the file private. The first pairing trusts the certificate presented by the TV. A known SHA-256 certificate fingerprint can optionally follow the IP in the pairing command. Later launches check the saved fingerprint before sending the key.

Run `python3 ~shortcuts/teleboom.py forget` in a-Shell mini to delete the local pairing. The desktop pairing is independent. The local preview requires the computer to serve the website. A hosted build can open a-Shell mini directly.

HBO MAX video links use the [LG Search format](https://github.com/rorygallagher2024/glasshouse/blob/main/test/fixtures/search-g3-dune.json) verified with an episode on an LG G3. If you installed the phone controls before this change, tap **Update TV controls** once. If HBO MAX asks for a profile, select it and tap the episode again.
