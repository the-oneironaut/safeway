# Safeway

Compare night routes in Indian cities by what will be open, busy and close to help when you pass, then share the trip until you're home.

It is an installable web app that runs entirely on Cloudflare: static files, API, database and the every-minute alert check are one deployment.

## What it does

- **Compares routes** by a night score out of 100, weighted differently for walking, two-wheelers and cabs, and explains every point.
- **Checks opening at the minute you'd pass**, and separates "listed open" from "usually open". Most places in India have no listed hours.
- **Looks for livelier routes** by steering through busy areas, not only ranking the routing engine's alternatives.
- **Connects contacts once.** One invite links one phone. After that, trips and SOS reach them automatically, with or without a trip running.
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

`npm run data` rebuilds `public/data` from OpenStreetMap. Pass city ids to rebuild some of them, or `--missing` to resume. To add a city, add its bounding box to `shared/cities.json` and run the script. Refresh every month or two.

## Before a public launch

- **Routing.** `VALHALLA_URL` points at the free FOSSGIS server, which allows about one request a second in total. Use a hosted Valhalla or your own server before inviting many people. Photon search is also a shared free service.
- **Background location.** Browsers stop location when the phone locks. A Capacitor build of this same code would remove that limit.
- **Wording.** The score measures activity, not safety. Keep it that way in the interface and any marketing.

## Layout

| Path | What's there |
| --- | --- |
| `shared/` | Scoring, opening hours, geometry. No browser or server dependencies |
| `src/` | The app. `plan.ts` compares routes, `screens/` has one file per screen |
| `worker/` | API, trip alerts, Web Push |
| `scripts/` | City data builder, key generator |

Map data © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/). Files in `public/data` are derived from it and carry the same licence.
