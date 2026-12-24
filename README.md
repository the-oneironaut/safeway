# Safeway

Compare night routes in Indian cities by what will be open, busy and close to help when you pass, then share the trip until you're home.

It is an installable web app that runs entirely on Cloudflare: static files, API, database and the every-minute alert check are one deployment.

## What it does

- **Compares routes** by a night score out of 100, weighted differently for walking, two-wheelers and cabs, and explains every point.
- **Checks opening at the minute you'd pass**, and separates "listed open" from "usually open". Most places in India have no listed hours.
- **Finds its own routes on the phone**, so there is no routing service to pay for, wait on or tell where someone is going. It weighs each street by what's open and what's been reported, not only by time.
- **Searches places on the phone** too, allowing for typos, initials and the many spellings of Indian names.
- **Connects contacts once.** One invite links one phone. After that, trips and SOS reach them automatically, with or without a trip running.
- **Lets you choose who gets each trip.** Everyone is selected to begin with, anyone can be added part way, and SOS always reaches all of them.
- **Shares live trips** by link with anyone else. Contacts can turn on alerts for SOS, late arrival (10 minutes) and lost contact (10 minutes).
- **During a trip:** next turn, quiet stretches ahead, off-route warning, nearest open help, pretend call, press-and-hold SOS.
- **Community reports** appear once two devices agree. Moderate them at `/moderate`.
- **Counts for the team:** `/moderate` charts trips, safe arrivals, SOS, late alerts, reports, invites and app health by day and city. Only daily totals are stored. Metrics live in `shared/stats.ts`.
- **Tells the team:** `/moderate` can send notifications when a report goes live or five arrive within an hour, plus a 10 am summary. It also collects app feedback and crashes, with personal details stripped.

## Run it locally

Needs Node 22 or later.

```sh
npm install
node scripts/make-keys.mjs mailto:you@example.com > .dev.vars
npm run db:local
npm run dev            # http://localhost:8787
```

Checks: `npm test`, `npm run build`. With `npm run dev` running: `npm run test:api` and `npm run test:e2e` (needs Google Chrome).

## Deploy

```sh
npx wrangler login
npx wrangler d1 create safeway          # put the printed database_id in wrangler.jsonc
npm run db:remote
npm run deploy
node scripts/make-keys.mjs mailto:you@example.com > .prod.vars
npx wrangler secret bulk .prod.vars     # keep ADMIN_TOKEN somewhere safe
```

Changing the `VAPID_*` keys later silently breaks alerts for anyone already subscribed.

## City data

Everything in `public/data` is built from one OpenStreetMap download for all of India (about 1.7 GB). Refresh it every month or two:

```sh
pip install osmium
curl -LO https://download.geofabrik.de/asia/india-latest.osm.pbf
python scripts/extract.py india-latest.osm.pbf cut      # about 6 minutes, 20 GB of memory
npm run data -- cut                                      # add city ids to build only some
```

To add a city, put its bounding box in `shared/cities.json` and run both steps. `pace` there is how freely traffic moves compared with Bengaluru (1), and it changes arrival times.

Each city has places in small squares, one file of main roads, side streets in small squares, and a search index. A phone loads only what a trip needs, usually under 1 MB, and keeps it. Roads and search sit in a folder named after their contents, so a phone never mixes two versions.

## Before a public launch

- **Map picture.** Tiles come from OpenFreeMap, which is free and has no request limit, but no guarantee either. Routes, search, trips and SOS work without it.
- **Background location.** Browsers stop location when the phone locks. A Capacitor build of this same code would remove that limit.
- **Wording.** The score measures activity, not safety. Keep it that way in the interface and any marketing.

## Layout

| Path | What's there |
| --- | --- |
| `shared/` | Scoring, opening hours, road files (`graph.ts`), route finding (`route.ts`), search (`find.ts`). No browser or server dependencies |
| `src/` | The app. `geo.worker.ts` runs routing and search off the main thread, `plan.ts` compares routes, `screens/` has one file per screen |
| `worker/` | API, trip alerts, Web Push |
| `scripts/` | City data builder, key generator |

Map data © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/). Files in `public/data` are derived from it and carry the same licence.
