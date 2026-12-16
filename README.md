<p align="center"><img src="icons/icon-192.png" alt="Luas next tram icon" width="96" /></p>

# Luas — next tram

**How long until the next Luas going your way?** Enter where you're going and
the app finds your nearest stop, works out which direction to travel, and shows
a calm, unmissable countdown to the next tram that will actually pass through
your destination — plus the few after it. Any stop on Dublin's Red and Green
Lines works as a destination, and you can always pick your starting stop by
hand if location isn't available.

A small **Progressive Web App** (single-page app) built from plain HTML, CSS
and ES modules. No framework, no bundler, no `node_modules` at run time. It
installs to a phone's home screen, opens offline, and is published to GitHub
Pages from the `public` branch. Live forecasts pass through a ~40-line
Cloudflare Worker that fixes the feed's missing CORS headers.

Live site: <https://ptaylor.github.io/luas/>

```
┌─────────────────────────────────────────────────┐
│  ● Green Line                                   │
│                                                 │
│  Next tram from Ranelagh         ╭─────────╮    │
│  to Broombridge                  │    1    │    │
│                                  │   min   │    │
│                                  ╰─────────╯    │
│                                        ↻        │
├─────────────────────────────────────────────────┤
│  NEXT TIMES FROM RANELAGH                       │
│  Faded rows do not reach Broombridge            │
│  1 min                        to Broombridge     │
│  11 min                       to Broombridge     │
└─────────────────────────────────────────────────┘
```

**Design:** warm paper/stone background in light mode, deep charcoal in dark,
and always-dark countdown card with the Luas tram-band **yellow**
(`#f4d93a`) as the signature colour — top band, countdown ring, minutes
number and icon band. Deliberately minimal: no Inbound/Outbound labels, no
"service normal" badge (shown only when disrupted), no "updated" text, no
"Refresh" label (icon only, bottom right), no manual-pick note and no “N
trams” count under the destination (the feed cannot reliably say a tram is
the last of the day, so the count is omitted); the larger countdown ring and
compact card keep the next tram unmissable.

## What it does

- **Destination first, searchable on mobile and desktop.** Type part of any
  station name or 3-letter code into **Going to** and pick from the filtered
  list — search ignores case, accents and punctuation (e.g. `busaras`,
  `stephens`, `ran`). Works with touch, mouse or keyboard (↑/↓ to move, Enter
  to choose, Esc to dismiss); no dependence on the native select type-ahead.
  The app knows the network topology — the Green Line has a one-way city-centre
  loop around O'Connell Street and Abbey Street (northbound/Inbound via
  Westmoreland → O'Connell - GPO → O'Connell Upper; southbound/Outbound via
  Parnell → Marlborough → Trinity), and the Red Line is a trunk (The Point →
  Belgard) that forks at Belgard to Tallaght and Saggart — so it works out
  Inbound/Outbound direction and filters the live forecast to trams that
  actually pass through your destination. Short turns (a tram terminating at
  Parnell, Connolly, Belgard or Sandyford) and the other Red Line branch are
  excluded.
- **Nearest stop automatically.** Browser geolocation finds the closest stop
  that can reach your destination (directly, or on the other line via the city
  interchange). The nearest stop and its distance are shown under **From**,
  e.g. *Nearest stop to you: Ranelagh · 420 m away*, and in the result card.
- **Cross-line journeys via the direction-aware city interchange.** If the
  nearest stop is on the other Luas line than the destination — e.g. standing
  near **Balally** (Green Line) with a destination of **Smithfield** (Red Line)
  — the app rides the nearer line to the crossover stop as its tram
  destination. Because of the one-way city loop:
  - **From the south (Green Inbound)**: the crossover is **O’Connell - GPO**
    (Green), about 120 m from **Abbey Street** (Red).
  - **From the north (Green Outbound)**: the crossover is **Marlborough**
    (Green), about 80 m from **Abbey Street** (Red).
  - **From the Red Line**: the tram destination is **Abbey Street** (Red), and
    the walking change is to **Marlborough** for southern Green destinations
    (Outbound) or **O’Connell - GPO** for northern Green destinations
    (Inbound).

  The result makes clear this is **not the final destination**: an
  *Interchange* badge and a callout say e.g. *Change to the Red Line at Abbey
  Street for Smithfield. Get off at O’Connell - GPO — Abbey Street is about
  120 m away. Then take an Outbound Red Line tram to Smithfield.* The **From**
  picker groups direct stops and other-line stops ("change for …"), and a
  manually chosen stop on the other line uses the same cross-line plan.
- **Always overridable.** If location is denied, unavailable, unsupported or
  just wrong, pick any valid starting stop from the **From** dropdown. The
  **Use my location** button retries geolocation at any time and puts you back
  on the nearest stop.
- **A countdown that means something.** The big ring and number tick down
  honestly from the moment the forecast arrived — if the feed says *DUE*, it
  says **Due**; if it says 7 minutes, it is 7 minutes and then 6, not frozen
  until the next refresh.
- **Earlier short turns, surfaced.** Lines split and many trams terminate
  early (e.g. a Sandyford tram when you want Central Park from Balally). The
  main countdown always shows the next tram that really reaches your
  destination; if an earlier tram stops at the closest reachable stop to your
  destination, an **Earlier option** card shows how soon it leaves, which stop
  it only goes as far as, and how many stops short that is (e.g. *Earlier
  option · 1 stop short of Central Park · Only goes as far as Sandyford · 2 min*).
  The same works across the Red Line fork (a Tallaght tram from Heuston reaches
  Belgard, 5 stops short of Saggart). If no full tram is forecast at all, the
  closest short-turn option is still shown.
- **Full next-times board with unsuitable trams faded.** Under the countdown,
  every upcoming tram in your direction is listed in time order. Trams that
  reach your destination are shown normally and marked *reaches Central Park*;
  short turns and other-branch trams are faded (reduced saturation and
  opacity) and labelled e.g. *1 stop short · does not reach Central Park*, with
  a legend explaining the fading. So you can see all the times — including an
  earlier tram that is not quite going your way — without mistaking it for a
  direct one.
- **Refreshes itself.** Live times update every 30 seconds while the page is
  visible, immediately when you come back to the tab, and with the refresh
  icon in the bottom-right corner of the countdown card when you're impatient.
- **Honest failure states.** If the feed is unreachable, the app says so
  clearly and offers **Try again**. If you had times already, it keeps them
  visible with a "showing last known times" banner instead of silently going
  blank.
- **Shareable, resumable state.** Destination and start live in the URL
  (`?to=tal&from=heu`), so a bookmark or link opens the exact journey.
- **Built for a phone.** Safe-area insets, 44px tap targets, an accessible
  stop picker, `aria-live` countdown updates, light and dark themes that follow
  the system, and reduced-motion support.
- **Installable and offline-capable.** Web manifest, 180/192/512/maskable
  icons, and a cache-first app-shell service worker. The shell opens offline;
  live forecasts always need a connection and are never cached.

## Location and privacy

- Geolocation is requested only **after you choose a destination**, so the app
  knows which line/branch matters before asking. Your coordinates are used in
  the browser to rank valid stops by straight-line distance and are kept in
  page memory only — never stored, never persisted, and never sent to the
  Worker or anywhere else.
- The only request the app makes is for a forecast by 3-letter stop code
  (`?stop=ran`) through the Worker relay. There are no analytics, cookies,
  trackers or third-party assets.
- Location permission is optional: deny it, or fail to get a fix, and the
  **From** dropdown lets you pick any valid starting stop. **Use my location**
  asks again whenever you want.

## Run locally

The site is static. Serve the repository root over HTTP on **port 8000**:

```sh
python3 -m http.server 8000
# or: npm start
```

then open <http://localhost:8000>. Port 8000 matters: the Worker relay allows
`http://localhost:8000` and `http://127.0.0.1:8000` as CORS origins, so live
times work locally with no proxy. If you serve on another port, add that origin
to `ALLOWED_ORIGINS` in `worker/luas-forecast.js` and redeploy the Worker.
`http://localhost` is also a secure context, so geolocation works locally
(the browser will ask for permission the first time).

A service worker needs a secure context: `http://localhost` and
`http://127.0.0.1` count; `file://` and `http://192.168.x.x` do not. To test
the GitHub Pages subpath shape, serve the parent directory and open `/luas/`.

## Install on a phone

- **Android / desktop Chromium**: once the browser offers an install prompt, an
  **Install app** button appears in the top bar; before that, use the browser
  menu → *Install app* / *Add to Home screen*.
- **iOS / iPadOS**: there is no install prompt. Use Share → *Add to Home
  Screen*.
- **Already installed**: the install button is hidden when the app is running
  standalone.

## Publish to GitHub Pages

`main` is the working branch and is never published directly. `publish.sh` runs
the tests, stamps the version into `index.html` and bumps the service-worker
cache version in `sw.js`, tags `vX.(Y+1)`, and pushes a fixed whitelist of
static site files (`index.html`, `manifest.webmanifest`, `sw.js`, `js/`,
`icons/`) as a fresh snapshot to the `public` branch. Point GitHub Pages at
that branch once:

> **Settings → Pages → Build and deployment → Source: Deploy from a branch →
> Branch: `public`, `/(root)`**

Then:

```sh
./publish.sh --no-push   # show the next version and URL; changes nothing
./publish.sh             # test, stamp, tag, push main + tag + public
```

The site is served at <https://ptaylor.github.io/luas/>. All asset URLs are
relative (`./js/…`, `./manifest.webmanifest`, `./sw.js`), so the same tree works
at a domain root or under a project subpath.

## Live feed and CORS

Live times come from Transport Infrastructure Ireland's keyless Luas
Forecasting API:

```
https://luasforecasts.rpa.ie/xml/get.ashx?action=forecast&stop=<code>&encrypt=false
```

It returns a small XML document (`<stopInfo>`, `<direction>`, `<tram>`); the
parser and selection logic are complete and tested against captured snapshots
in `test/fixtures/`. The stop list was fetched once from `action=stops` and
vendored into `js/stops.js` by `tools/refresh-stops.sh`.

**Why a relay:** as of 15 December 2026 the forecast endpoint sends **no
`Access-Control-Allow-Origin` header**, so a browser cannot read it directly
from another origin — `fetch` is blocked by CORS before the app sees any bytes.
The app therefore calls a small Cloudflare Worker:

```
https://luas-forcast.pftylr.workers.dev/forcast?action=forecast&stop=ran&encrypt=false
```

(the Worker hostname is spelled `luas-forcast`; the Worker ignores the path and
the extra `action`/`encrypt` parameters and only reads `stop`). The Worker,
whose source is committed in `worker/luas-forecast.js`, fetches the TII XML
server-side, returns it as `application/xml`, and sets
`Access-Control-Allow-Origin` only for allowed origins:

- `https://ptaylor.github.io` (GitHub Pages)
- `http://localhost:8000` and `http://127.0.0.1:8000` (local development)

The app's endpoint lives in `FORECAST_ENDPOINT` (`js/luas.js`) and is the only
network origin in the CSP `connect-src` (`index.html`). The Worker is deployed
separately from GitHub Pages and is **not** part of `SITE_FILES`.

### Updating or redeploying the Worker

Edit `worker/luas-forecast.js` and either paste it into the Cloudflare
dashboard (Workers & Pages → `luas-forcast` → Edit code → Deploy) or deploy
with Wrangler from the repo root:

```sh
npx wrangler deploy --config worker/wrangler.toml
```

If you rename the Worker, update `FORECAST_ENDPOINT` in `js/luas.js`, the CSP
in `index.html`, the relay assertions in `test/luas.test.js` and
`test/pwa.test.js`, and `worker/wrangler.toml`. The Worker needs no API key or
secrets.

The forecast URL still uses the old `rpa.ie` hostname (the Railway Procurement
Agency); the older `/xml/getstopinform.xml` path is gone and returns 404.

## How it works

| Path | What it is |
| --- | --- |
| `index.html` | The single page: markup, inline CSS, CSP, PWA meta tags, module entry, result container. |
| `js/luas.js` | Pure forecast engine: feed URL, XML parser, network topology (one-way Green city loop with directional Inbound/Outbound paths and a Parnell short-turn branch; Red trunk + Tallaght/Saggart branches), direction and reachable-origin logic, single-line and direction-aware cross-line planning (`journeyPlan`, `journeyOrigins`, `nearestJourneyOrigins`), `tramsToward` filtering, `departuresToward` full departure list, `shortTurnsToward`/`earlierOption` partial-route detection, `searchStops` destination search, haversine nearest-stop ranking, distance formatting, countdown maths. DOM-free, storage-free and network-free so Node can import it. |
| `js/stops.js` | Vendored lines and stops (67 stops, codes, order, park & ride, coordinates) generated by `tools/refresh-stops.sh` from the TII API. |
| `js/app.js` | DOM rendering, searchable destination combobox (touch/keyboard, mobile-friendly), destination-first flow, geolocation and nearest-stop selection across both lines with manual override, cross-line "Interchange / Not final destination" callout, URL state, live fetch and 30-second refresh, ticking countdown, full next-times list with faded unsuitable rows, service-worker registration, install prompt, offline/online handling. |
| `manifest.webmanifest` | Name, icons, colours, `display: standalone`, relative `start_url`/`scope`. |
| `sw.js` | Service worker: cache-first app shell keyed by `VERSION`; same-origin GETs only; never caches live forecasts. |
| `icons/` | Active **Signature** icon sources: `icon.svg` (transparent background, ink tram, cream windscreen, yellow `#f4d93a` band and rail) and `icon-maskable.svg` (ink ground, cream tram, yellow band) plus generated PNGs (180, 192, 512, 512 maskable). |
| `icons/alternatives/` | All twelve icon study variants saved as standalone full-bleed SVG files (`signature`, `current`, `sand`, `linen`, `slate`, `graphite`, `clay`, `moss`, `ink`, `profile-linen`, `profile-slate`, `profile-clay`). |
| `icons.html` | Self-contained icon study page (open `/icons.html` locally): Signature (marked in use), original purple icon, Sand, six front-on pantograph designs and three profile pantograph designs shown at app, maskable, circular and small sizes with a safe-zone guide. Not published. |
| `tools/make-icons.sh` | Rasterises the SVGs with ImageMagick and checks transparency/opacity. |
| `tools/refresh-stops.sh` | Fetches the TII stop list and regenerates `js/stops.js` (curl + Python 3 stdlib). |
| `worker/luas-forecast.js` | Cloudflare Worker relay: fetches the TII forecast XML server-side and adds CORS headers for the allowed origins. Deployed at `luas-forcast.pftylr.workers.dev`. |
| `worker/wrangler.toml` | Optional Wrangler config for deploying the Worker from the repo. |
| `test/luas.test.js` | `node --test` units for the stop list, relay URL, XML parsing, entity decoding, destination ordering, notice filtering and countdown maths. |
| `test/worker.test.js` | Unit tests for the relay with a mocked upstream: CORS allow-list, stop validation, preflight, method checks and upstream failures. |
| `test/pwa.test.js` | Checks the manifest, icons, CSP, service-worker shell, module boundaries, relay source, publish whitelist and tooling. |
| `test/fixtures/` | Captured live XML snapshots (Ranelagh, Heuston, Connolly) used as parser fixtures. |
| `publish.sh` | Tests, stamps the version, tags the release and publishes the whitelist to `public`. |
| `package.json` | `npm test` → `node --test`, `npm start` → static server; no dependencies. |
| `README.md`, `AGENTS.md`, `NOTICE`, `LICENSE` | Docs, attribution notice and MIT licence. |

### Feed shape and parsing rules

- `<stopInfo created stop stopAbv>` identifies the stop; `<message>` carries the
  service status ("… operating normally" or a disruption notice).
- Each `<direction name="Inbound|Outbound">` contains `<tram dueMins destination>`.
  `dueMins="DUE"` is normalised to `due: true`; numeric minutes stay integers.
- Pseudo-trams with a non-numeric `dueMins` (`No trams forecast`,
  `No Northbound Service`, …) are collected per direction as `notices` and are
  never offered as destinations or counted as services.
- Destinations are deduplicated across both directions and sorted by the
  soonest tram; `tramsTo()` returns every tram to a named terminus, while
  `tramsToward(forecast, from, to)` is what the app uses: it computes the
  direction from the network topology and keeps only trams heading that way
  whose destination is at or beyond the passenger's stop on a shared path.
- `shortTurnsToward(forecast, from, to)` finds direction-matching trams that
  stop short (early termination or the other Red branch). For each it reports
  `reach` — the stop nearest the destination that the tram does serve — and
  `stopsShort`. `earlierOption()` picks the closest-to-destination `reach`
  among partial trams arriving before the next full tram and returns those
  trams for the "Earlier option" card.
- `departuresToward(forecast, from, to)` returns every direction-matching tram
  sorted by time, with `reachesDestination`, `reach` and `stopsShort` — the
  full "Next times" list, where unsuitable rows are faded and labelled.
- One-way Green Line city loop: `journeyDirection(from, to)` walks
  direction-specific paths — Inbound (northbound) via Westmoreland →
  O’Connell - GPO → O’Connell Upper, plus a Parnell branch for inbound short
  turns; Outbound (southbound) via Parnell → Marlborough → Trinity. Northbound
  passengers therefore cannot ride to Marlborough/Trinity, and southbound
  passengers cannot ride to O’Connell - GPO/Upper/Westmoreland; `originsFor`,
  `tramsToward`, `shortTurnsToward` and `departuresToward` all use these paths.
- Cross-line planning: the Red and Green Lines cross without a shared stop,
  using **Abbey Street (Red) ↔ O’Connell - GPO (Green)** (~120 m) from the
  south/Inbound side and **Abbey Street (Red) ↔ Marlborough (Green)** (~80 m)
  from the north/Outbound side. `journeyPlan(from, destination)` returns
  either a `direct` plan or an `interchange` plan with `tramDestination` (the
  direction-appropriate crossover stop on the start line), `changeTo` (the
  stop on the destination line), `walkMeters` and `onwardDirection`.
  `journeyOrigins()` and `nearestJourneyOrigins()` rank valid stops on both
  lines together, so the nearer line wins and the countdown/list target
  `tramDestination` rather than the final destination. The UI keeps the final
  destination in the search box, shows *Interchange / Not final destination*
  and the change instructions, and disables nothing: manual other-line starts
  work the same way.
- `originsFor(destination)` lists every stop with a single-tram route to the
  destination (same line and branch, excluding the destination itself);
  `nearestOrigins(position, destination)` ranks those by great-circle distance
  from the browser's `{ latitude, longitude }`.
- Countdown labels come from `fetchedAt` (when the response arrived), not from
  the feed's naive local `created` timestamp, so clocks in other timezones do
  not distort the wait.

## Tests

```sh
npm test        # node --test, no dependencies
```

The 38 tests cover:

- the vendored stop list (counts, unique codes, both lines, lookup) and
  destination search (case/accent/punctuation-insensitive names, codes,
  prefix-first ranking, no-match);
- relay URL construction and unknown stop rejection;
- parsing the three captured forecast snapshots, including DUE handling,
  notice pseudo-trams, destination ordering and case-insensitive filtering;
- network topology: one-way Green Line city loop (Inbound vs Outbound stops,
  Parnell branch, against-loop unreachability), Red Line trunk and
  Tallaght/Saggart branches, impossible pairs, valid origins counts,
  nearest-stop ranking, haversine distances and distance formatting,
  stop-name matching;
- cross-line interchange: direction-aware pairs (O’Connell - GPO ~120 m from
  the south, Marlborough ~80 m from the north), Balally → Smithfield
  (via O’Connell - GPO), Dominick → Smithfield (via Marlborough), Heuston →
  Central Park / Broombridge, direct vs interchange plans, origins including
  both lines, nearest-line choice, and invalid/against-loop edge cases;
- tram filtering: short turns, both Red Line branches, direction labels and
  unreachable pairs via `tramsToward`; full departure lists with reach/short
  metadata via `departuresToward`; earlier-option detection for Sandyford
  short turns (Balally → Central Park), Connolly short turns and the Red Line
  fork, including DUE/late/none cases via `shortTurnsToward` and `earlierOption`;
- countdown labels across the minute boundaries and expiry to "Due", plus XML
  entity decoding and malformed-input errors;
- the Cloudflare Worker relay (mocked upstream): CORS allow-list for the site
  and localhost, origin restriction, stop validation, preflight, method checks
  and upstream failures;
- PWA invariants: manifest fields, PNG dimensions, CSP, no inline script,
  relative asset references, service-worker shell URLs and version agreement,
  no forecast caching, pure engine modules, publish whitelist, tooling, the
  active Signature icon, saved study alternatives, and the self-contained icon
  study page staying out of the published site.

## Limitations and next steps

- Live times depend on the Cloudflare Worker relay; if the Worker is renamed,
  disabled or hits its free-tier limits, the app shows its "Couldn't reach live
  times" card (and keeps last-known times with a banner if it had them).
- Cross-line journeys use the two city-centre walking interchanges — **Abbey
  Street (Red) ↔ O’Connell - GPO (Green)** (~120 m) for northbound/Inbound
  Green travel and **Abbey Street (Red) ↔ Marlborough (Green)** (~80 m) for
  southbound/Outbound Green travel. The countdown and next-times list show
  the first leg to the crossover stop plus instructions for the change and
  onward direction; the onward tram's own departure times are not fetched or
  combined into a total journey time.
- The Green Line city-centre loop is one-way, so stops on one side cannot be
  reached directly from the other (e.g. Balally → Marlborough or Balally →
  Trinity need a change at the city ends); the app offers only single-tram
  routes or the modelled Red/Green interchanges. Same-line Red Line branch
  changes (e.g. Cookstown → Saggart via Belgard) are also not modelled as
  transfers. Short-turn alternatives show how many stops short they end, but
  no walking time or onward connection is calculated.
- Nearest-stop distance is straight-line (haversine) from GPS, not walking
  distance, and GPS accuracy near dense stops can be tens of metres. The
  **From** dropdown is the override, and **Use my location** retries.
- Luas is a TII brand; check naming with the operator before running this as a
  public product.

## Licensing and attribution

- **Code and original documentation:** MIT — see [LICENSE](LICENSE).
- **Luas stop data and live forecasts:** Transport Infrastructure Ireland,
  Luas Forecasting API, licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: the stop
  XML is converted to an ES module by `tools/refresh-stops.sh`; forecasts are
  parsed in the browser and not stored. See [NOTICE](NOTICE).
- **Third-party assets:** none bundled. No external fonts, images, icons,
  libraries, trackers or cookies; the interface uses system fonts and
  hand-written SVG.
- This project is not affiliated with or endorsed by TII or Luas.

## AI assistance

Scaffolded and written with AI assistance: Claude Code (DeepSeek Flash /
deepseek-flash, effort: high). Feed behaviour, the live endpoint and the
Cloudflare Worker relay were checked on 15 December 2026; fixtures are real
snapshots. Any mistakes that remain are the maintainers' to fix.

## License

MIT — see [LICENSE](LICENSE). Luas data is CC BY 4.0 — see [NOTICE](NOTICE).
