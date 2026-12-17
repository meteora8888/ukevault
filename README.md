# UkeVault

Free interactive ukulele tabs: playable fretboard, proportional 4/4 tab sheet, aligned lyrics, Web Audio playback and live microphone pitch detection. It is a static site hosted on GitHub Pages at https://ukevault.andrej-jasso.com/ (DNS: CNAME `ukevault` → `meteora8888.github.io` at the andrej-jasso.com registrar).

## Layout

| Path | What |
|---|---|
| `src/page.html` | Page template (`{{PLACEHOLDERS}}` filled by the build) |
| `src/app.js` | App logic (player, fretboard, mic practice, ads, routing) |
| `src/songs.json` | Song database: add songs here |
| `src/styles.css`, `tailwind.config.js` | Styles (Tailwind v3, compiled at build time) |
| `site.config.json` | Site URL, base path, AdSense IDs |
| `scripts/build.mjs` | Builds `docs/` |
| `docs/` | Built site, **committed**; Pages serves `main` → `/docs` |

## Build and check

```sh
node scripts/build.mjs        # writes docs/
node scripts/test-listen.mjs  # listening engine on synthesized ukulele audio
scripts/validate.sh           # runs both; must end with "status: PASS"
```

## Listening (Mic Practice and Tuner)

`src/listen.js` holds the analysis, shared by the page, the AudioWorklet (`src/onset-worklet.js`, the build prepends listen.js) and the tests:

- **Strikes** are found in the worklet with AudioContext timestamps: treble-weighted energy of the last ~21 ms against the loudest window before it, so ringing strings that beat against each other don't count as new strikes.
- **Notes/chords** are checked 100 ms after each strike from the spectrum: every target string must be present (one may be missing in 3-4 note chords), and nothing louder may be there that isn't a target, a harmonic of one, or a string still ringing from the previous step.
- **Grades** in Play Along: perfect (blue, within 45 ms), good (green, within 110 ms), early/late (yellow), wrong notes (red), missed (grey). A strike goes to the nearest step start; when it falls between two steps, the one whose notes match wins.
- Without headphones, playback and the click are muted while listening, so the mic doesn't grade the speakers.
- **Tuner**: McLeod pitch method with a median over 5 frames.

Commit `docs/` together with the source change. Asset URLs carry a content hash (`?v=`), so a new deploy is never served stale JS.

## Adding a song

Add an object to `src/songs.json`: `slug`, `title`, `artist`, `difficulty`, `tuning`, `capo`, `defaultBpm`, `initialBeatOffset`, `seoDescription` and `parts` (each part has `title`, `subtitle` and `steps` of `{ notes: { A|E|C|G: fret }, beats, lyric }`). The build gives it its own page at `/tabs/<slug>/` and adds it to the sitemap. The in-page song manager (open the site with `?admin`) can draft a song and copy the JSON.

## Ads

Ads are off while `adsenseClient` is empty: every ad placeholder, the ad rails and the adblock check are removed. To turn them on, set `adsenseClient` (`ca-pub-…`) and an ad-unit ID for each position in `adSlots`; positions without an ID stay removed. AdSense also needs an `ads.txt` at the domain root, so it needs a custom domain (not `github.io/ukevault`).

## Custom domain

Set `siteUrl` to `https://example.com` and `basePath` to `""` in `site.config.json`, set `cname` to `example.com`, rebuild, and set the domain under the repo's Settings → Pages.
