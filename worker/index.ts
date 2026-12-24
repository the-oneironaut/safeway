import { Hono, type Context } from 'hono'
import { dist } from '../shared/geo.ts'
import { REPORT_KINDS, type LL, type Mode, type ReportKind, type TripStatus, type TripView } from '../shared/types.ts'
import cities from '../shared/cities.json'
import { browserName, scrub } from '../shared/scrub.ts'
import { cityId, istDay, type Metric } from '../shared/stats.ts'
import { b64, send, validEndpoint, type Subscription } from './push.ts'
import { findRoutes, thin } from '../shared/routing.ts'
import { findPlaces, reverseUrl, searchUrl } from '../shared/search.ts'

const UA = { 'user-agent': 'safeway/0.1' }

interface Env {
  DB: D1Database; ASSETS: Fetcher; LOOKUPS: RateLimit; READS: RateLimit; WRITES: RateLimit
  VALHALLA_URL: string; PHOTON_URL: string
  VAPID_PUBLIC?: string; VAPID_PRIVATE?: string; VAPID_SUBJECT?: string; ADMIN_TOKEN?: string; HASH_SALT?: string
}
type C = Context<{ Bindings: Env }>
interface TripRow {
  id: string; owner_hash: string; name: string; dest: string; dest_lat: number; dest_lon: number; shape: string; mode: Mode
  status: TripStatus; started_at: number; eta_at: number; ended_at: number | null
  last_lat: number | null; last_lon: number | null; last_time: number | null; last_seen: number | null; last_acc: number | null; battery: number | null
  trail: string; warned_overdue: number; warned_lost: number; solo: number
}

const CITY_IDS = new Set(cities.map(x => x.id))
const MIN = 60_000, DAY = 86_400_000
const OVERDUE_GRACE = 10 * MIN
const LOST_AFTER = 10 * MIN
const MAX_TRIP = 12 * 60 * MIN
const app = new Hono<{ Bindings: Env }>().basePath('/api')

const sha = async (s: string) => b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
const token = (n = 18) => b64(crypto.getRandomValues(new Uint8Array(n)))
const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi
const inIndia = (p: unknown): p is LL => Array.isArray(p) && p.length === 2 && num(p[0], 6, 37.5) && num(p[1], 68, 97.5)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const bad = (c: C, error: string, status: 400 | 401 | 403 | 404 | 409 | 429 | 502 = 400) => c.json({ error }, status)
const ip = (c: C) => c.req.header('cf-connecting-ip') ?? 'local'
const body = async (c: C): Promise<Record<string, unknown>> => {
  try { const b: unknown = await c.req.json(); return b && typeof b === 'object' ? b as Record<string, unknown> : {} } catch { return {} }
}

/** Adds to today's totals. Counting must never slow down or break the thing being counted. */
async function count(env: Env, where: LL | string | null, metrics: Partial<Record<Metric, number>>) {
  const day = istDay(Date.now()), city = typeof where === 'string' ? where : where ? cityId(where) : ''
  const rows = Object.entries(metrics).filter(([, n]) => n > 0)
  if (!rows.length) return
  await env.DB.batch(rows.map(([m, n]) => env.DB.prepare('INSERT INTO stats VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET n=n+excluded.n').bind(day, m, city, n))).catch(e => console.error('count', (e as Error).message))
}
const tally = (c: C, where: LL | string | null, metrics: Partial<Record<Metric, number>>) => c.executionCtx.waitUntil(count(c.env, where, metrics))

app.onError((e, c) => { console.error(e.message); return c.json({ error: 'Something went wrong. Try again.' }, 500) })
app.use('*', async (c, next) => {
  // Mobile networks here put many people behind one address, so limits are per kind of request and
  // generous. Running trips and anything that is an SOS are never limited.
  const path = c.req.path, exempt = /^\/api\/trips\/./.test(path) || (path === '/api/trips' && c.req.query('sos') === '1')
  if (!exempt) {
    const reading = c.req.method === 'GET' || /^\/api\/connect\/[^/]+$|\/watching$/.test(path)
    const limiter = path === '/api/routes' || path === '/api/search' ? c.env.LOOKUPS : path === '/api/trips' || reading ? c.env.READS : c.env.WRITES
    const { success } = await limiter.limit({ key: `${path === '/api/trips' ? 'trip' : ''}${ip(c)}` })
    if (!success) return bad(c, 'Too many requests. Wait a minute and try again.', 429)
  }
  await next()
  c.res.headers.set('cache-control', c.res.headers.get('cache-control') ?? 'no-store')
})

/** Sent once a day by the app itself. Carries no identity, only whether this phone has been here before. */
app.post('/seen', async c => {
  const b = await body(c), city = CITY_IDS.has(b.city as string) ? b.city as string : ''
  tally(c, city, { active: 1, fresh: b.first === true ? 1 : 0 })
  return c.json({ ok: true })
})
app.get('/config', c => c.json({ push: c.env.VAPID_PRIVATE ? c.env.VAPID_PUBLIC : null }))

// ---- Search and routing. Proxied so providers see our server, not the traveller. ----
app.get('/search', async c => {
  const q = text(c.req.query('q'), 100), at = [Number(c.req.query('lat')), Number(c.req.query('lon'))]
  const box = (c.req.query('bbox') ?? '').split(',').map(Number)
  if (q.length < 2 || !inIndia(at)) return bad(c, 'Type at least two letters.')
  return places(c, searchUrl(c.env.PHOTON_URL, q, at, box))
})
app.get('/reverse', async c => {
  const at = [Number(c.req.query('lat')), Number(c.req.query('lon'))]
  if (!inIndia(at)) return bad(c, 'That point is outside India.')
  return places(c, reverseUrl(c.env.PHOTON_URL, at))
})
const places = (c: C, url: string) => findPlaces(url, 3, UA).then(r => c.json(r)).catch(e => { console.warn((e as Error).message); tally(c, null, { search_failed: 1 }); return bad(c, 'Place search is unavailable right now.', 502) })
app.post('/routes', async c => {
  const { from, to, mode, via } = await body(c)
  if (!inIndia(from) || !inIndia(to) || (via != null && !inIndia(via))) return bad(c, 'Choose a start and a destination.')
  if (mode !== 'walk' && mode !== 'two' && mode !== 'car') return bad(c, 'Choose how you are travelling.')
  const d = dist(from, to)
  if (d < 50) return bad(c, 'Those two places are almost the same spot.')
  if (d > (mode === 'walk' ? 15_000 : 80_000)) return bad(c, mode === 'walk' ? 'That is too far to walk. Try a cab or two-wheeler.' : 'Choose places within the same city.')
  // Detours are part of the same search, so only the first request counts
  if (!via) tally(c, from, { search: 1 })
  try { return c.json(await findRoutes(c.env.VALHALLA_URL, from, to, mode, (via as LL) ?? undefined, UA)) } catch (e) {
    tally(c, from, { route_failed: 1 })
    console.error((e as Error).message)
    return bad(c, 'Routes are unavailable right now. Try again in a minute.', 502)
  }
})

// ---- Trips ----
const status = (t: TripRow): TripStatus => t.status !== 'active' ? t.status : t.warned_lost ? 'lost' : t.warned_overdue ? 'overdue' : 'active'
const find = (c: C, id: string) => c.env.DB.prepare('SELECT * FROM trips WHERE id = ?').bind(id).first<TripRow>()

app.post('/trips', async c => {
  const b = await body(c), shape = b.shape, name = text(b.name, 40) || 'Someone', dest = text(b.dest, 80) || 'Destination', now = Date.now()
  if (!inIndia(b.destAt) || !Array.isArray(shape) || shape.length < 2 || shape.length > 20_000 || !shape.every(inIndia)) return bad(c, 'This route could not be shared.')
  if (!num(b.etaAt, now, now + MAX_TRIP)) return bad(c, 'The arrival time looks wrong.')
  const id = token(), secret = token(24), mode = b.mode === 'walk' || b.mode === 'two' ? b.mode : 'car'
  await c.env.DB.prepare('INSERT INTO trips (id, owner_hash, name, dest, dest_lat, dest_lon, shape, mode, started_at, eta_at, last_seen) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, await sha(secret), name, dest, b.destAt[0], b.destAt[1], JSON.stringify(thin(shape)), mode, now, Math.round(b.etaAt), now).run()
  // Connected contacts get the trip without anyone having to send a link
  const owner = await ownerHash(c)
  const told = await include(c.env, id, name, owner, b.links)
  if (told.length) c.executionCtx.waitUntil(notify(c.env, { id, name, dest, eta_at: b.etaAt }, b.sos === true ? 'sos' : 'started'))
  if (b.sos === true) await c.env.DB.prepare("UPDATE trips SET status='sos', solo=1 WHERE id=?").bind(id).run()
  tally(c, shape[0], b.sos === true ? { sos: 1, sos_solo: 1 } : { start: 1, [`start_${mode}`]: 1, told: told.length ? 1 : 0 })
  return c.json({ id, secret, told })
})

const watch = (env: Env, trip: string, s: Subscription, link: string | null = null) => env.DB.prepare('INSERT INTO watchers (trip_id, endpoint, p256dh, auth, link_id) VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, link_id=COALESCE(excluded.link_id, link_id)').bind(trip, s.endpoint, s.p256dh, s.auth, link)

/** Adds the traveller's connected contacts to a trip and returns which ones */
async function include(env: Env, trip: string, name: string, owner: string | null, ids: unknown) {
  const wanted = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string').slice(0, MAX_LINKS) : []
  if (!wanted.length || !owner) return []
  const { results } = await env.DB.prepare(`UPDATE links SET owner_name=? WHERE owner_hash=? AND endpoint IS NOT NULL AND id IN (${wanted.map(() => '?').join()}) RETURNING *`).bind(name, owner, ...wanted).all<LinkRow>()
  if (results.length) await env.DB.batch(results.map(l => watch(env, trip, l as Subscription, l.id)))
  return results.map(l => l.id)
}

async function owned(c: C) {
  const t = await find(c, c.req.param('id')!)
  if (!t || t.owner_hash !== await sha((c.req.header('authorization') ?? '').replace('Bearer ', ''))) return null
  return t
}

app.post('/trips/:id/ping', async c => {
  const t = await owned(c)
  if (!t) return bad(c, 'Trip not found.', 404)
  if (t.ended_at) return bad(c, 'This trip has ended.', 409)
  const b = await body(c), now = Date.now()
  if (!inIndia(b.at)) return bad(c, 'Bad location.')
  const time = num(b.time, now - DAY, now + 5 * MIN) ? b.time : now
  const trail = JSON.parse(t.trail) as LL[], prev = trail[trail.length - 1]
  if (!prev || dist(prev, b.at) > 25) trail.push(b.at)
  await c.env.DB.prepare('UPDATE trips SET last_lat=?, last_lon=?, last_time=?, last_seen=?, last_acc=?, battery=?, trail=?, warned_lost=0 WHERE id=? AND ended_at IS NULL')
    .bind(b.at[0], b.at[1], time, now, num(b.accuracy, 0, 1e5) ? b.accuracy : null, num(b.battery, 0, 1) ? b.battery : null, JSON.stringify(trail.slice(-300)), t.id).run()
  if (t.warned_lost) c.executionCtx.waitUntil(notify(c.env, t, 'back'))
  return c.json({ status: status({ ...t, warned_lost: 0 }), etaAt: t.eta_at })
})
app.post('/trips/:id/extend', async c => {
  const t = await owned(c), { minutes } = await body(c)
  if (!t || t.ended_at) return bad(c, 'Trip not found.', 404)
  if (!num(minutes, 1, 180)) return bad(c, 'Choose how long to add.')
  const etaAt = Math.min(Math.max(t.eta_at, Date.now()) + minutes * MIN, t.started_at + MAX_TRIP)
  await c.env.DB.prepare('UPDATE trips SET eta_at=?, warned_overdue=0 WHERE id=?').bind(etaAt, t.id).run()
  c.executionCtx.waitUntil(notify(c.env, { ...t, eta_at: etaAt }, 'extended'))
  return c.json({ etaAt })
})
app.post('/trips/:id/sos', async c => {
  const t = await owned(c)
  if (!t || t.ended_at) return bad(c, 'Trip not found.', 404)
  const b = await body(c), now = Date.now()
  if (inIndia(b.at)) await c.env.DB.prepare('UPDATE trips SET last_lat=?, last_lon=?, last_time=?, last_seen=? WHERE id=?').bind(b.at[0], b.at[1], now, now, t.id).run()
  await c.env.DB.prepare("UPDATE trips SET status='sos' WHERE id=?").bind(t.id).run()
  // An SOS goes to every connected contact, including any left out of this trip
  if (typeof b.key === 'string' && b.key.length >= 32) await include(c.env, t.id, t.name, await sha(b.key), b.links).catch(e => console.error((e as Error).message))
  const watchers = await c.env.DB.prepare('SELECT COUNT(*) n FROM watchers WHERE trip_id=?').bind(t.id).first<{ n: number }>()
  if (t.status !== 'sos') {
    c.executionCtx.waitUntil(notify(c.env, t, 'sos'))
    tally(c, [t.dest_lat, t.dest_lon], { sos: 1 })
  }
  return c.json({ watchers: watchers?.n ?? 0 })
})
app.post('/trips/:id/clear', async c => {
  const t = await owned(c)
  if (!t || t.ended_at) return bad(c, 'Trip not found.', 404)
  await c.env.DB.prepare("UPDATE trips SET status='active' WHERE id=?").bind(t.id).run()
  if (t.status === 'sos') {
    c.executionCtx.waitUntil(notify(c.env, t, 'clear'))
    tally(c, [t.dest_lat, t.dest_lon], { clear: 1 })
  }
  return c.json({ ok: true })
})
app.post('/trips/:id/end', async c => {
  const t = await owned(c), { arrived } = await body(c)
  if (!t) return bad(c, 'Trip not found.', 404)
  if (t.ended_at) return c.json({ ok: true })
  const r = await c.env.DB.prepare('UPDATE trips SET status=?, ended_at=? WHERE id=? AND ended_at IS NULL').bind(arrived ? 'arrived' : 'ended', Date.now(), t.id).run()
  if (!r.meta.changes) return c.json({ ok: true })
  tally(c, [t.dest_lat, t.dest_lon], t.solo ? { sos_safe: arrived ? 1 : 0 } : arrived ? { arrived: 1 } : { ended: 1 })
  c.executionCtx.waitUntil(notify(c.env, t, arrived ? 'arrived' : 'ended'))
  return c.json({ ok: true })
})

app.get('/watch/:id', async c => {
  const t = await find(c, c.req.param('id'))
  if (!t) return bad(c, 'This link has expired.', 404)
  return c.json({
    name: t.name, dest: t.dest, destAt: [t.dest_lat, t.dest_lon], shape: JSON.parse(t.shape), mode: t.mode, status: status(t),
    startedAt: t.started_at, etaAt: t.eta_at, endedAt: t.ended_at, trail: JSON.parse(t.trail),
    last: t.last_lat == null ? null : { at: [t.last_lat, t.last_lon!], time: t.last_time!, accuracy: t.last_acc, battery: t.battery },
  } satisfies TripView)
})
// iPhones only allow alerts from a home-screen app, which opens wherever its manifest says
app.get('/watch/:id/manifest', c => tripManifest(c, 't'))
function tripManifest(c: C, kind: 't' | 'c') {
  const id = c.req.param('id')!
  if (!/^[\w-]{10,40}$/.test(id)) return bad(c, 'Not found.', 404)
  return manifest(c, `/${kind}/${id}`)
}
function manifest(c: C, path: string) {
  return c.json({ name: 'Safeway', short_name: 'Safeway', id: path, start_url: path, scope: '/', display: 'standalone', background_color: '#140d1a', theme_color: '#140d1a', icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }] })
}
app.post('/watch/:id/watching', async c => {
  const row = await c.env.DB.prepare('SELECT 1 FROM watchers WHERE trip_id=? AND endpoint=?').bind(c.req.param('id'), text((await body(c)).endpoint, 1000)).first()
  return c.json({ on: !!row })
})
app.post('/watch/:id/subscribe', async c => {
  const t = await find(c, c.req.param('id')), b = await body(c)
  if (!t || t.ended_at) return bad(c, 'This trip has ended.', 404)
  const endpoint = text(b.endpoint, 1000), p256dh = text(b.p256dh, 200), auth = text(b.auth, 100)
  if (!validEndpoint(endpoint) || !p256dh || !auth) return bad(c, 'This browser could not turn on alerts.')
  const n = await c.env.DB.prepare('SELECT COUNT(*) n FROM watchers WHERE trip_id=?').bind(t.id).first<{ n: number }>()
  if ((n?.n ?? 0) >= 20) return bad(c, 'This trip already has the most watchers allowed.')
  await watch(c.env, t.id, { endpoint, p256dh, auth }).run()
  return c.json({ ok: true })
})

// ---- Standing connections: one invite, one phone, until either side ends it ----
interface LinkRow { id: string; owner_hash: string; owner_name: string; created_at: number; endpoint: string | null; p256dh: string | null; auth: string | null }
const MAX_LINKS = 5
const ownerHash = async (c: C) => { const k = (c.req.header('authorization') ?? '').replace('Bearer ', ''); return k.length >= 32 ? sha(k) : null }
const vapidOf = (env: Env) => env.VAPID_PUBLIC && env.VAPID_PRIVATE ? { publicKey: env.VAPID_PUBLIC, privateKey: env.VAPID_PRIVATE, subject: env.VAPID_SUBJECT ?? 'mailto:admin@example.com' } : null
const linkById = (c: C) => c.env.DB.prepare('SELECT * FROM links WHERE id=?').bind(c.req.param('id')).first<LinkRow>()
const unlink = (env: Env, l: LinkRow) => env.DB.batch([env.DB.prepare('DELETE FROM watchers WHERE link_id=?').bind(l.id), env.DB.prepare('UPDATE links SET endpoint=NULL, p256dh=NULL, auth=NULL WHERE id=?').bind(l.id)])

app.get('/links', async c => {
  const owner = await ownerHash(c)
  if (!owner) return bad(c, 'Not allowed.', 401)
  const { results } = await c.env.DB.prepare('SELECT id, endpoint FROM links WHERE owner_hash=?').bind(owner).all<LinkRow>()
  return c.json(results.map(l => ({ id: l.id, on: !!l.endpoint })))
})
app.post('/links', async c => {
  const owner = await ownerHash(c), name = text((await body(c)).name, 40)
  if (!owner) return bad(c, 'Not allowed.', 401)
  if (!name) return bad(c, 'Add your name first, so they know who is inviting them.')
  const n = await c.env.DB.prepare('SELECT COUNT(*) n FROM links WHERE owner_hash=?').bind(owner).first<{ n: number }>()
  if ((n?.n ?? 0) >= MAX_LINKS) return bad(c, `You can connect up to ${MAX_LINKS} people.`)
  const id = token()
  await c.env.DB.prepare('INSERT INTO links (id, owner_hash, owner_name, created_at) VALUES (?,?,?,?)').bind(id, owner, name, Date.now()).run()
  tally(c, null, { invite: 1 })
  return c.json({ id })
})
app.post('/links/:id/:act{remove|test}', async c => {
  const l = await linkById(c)
  if (!l || l.owner_hash !== await ownerHash(c)) return c.req.param('act') === 'remove' && !l ? c.json({ ok: true }) : bad(c, 'Not found.', 404)
  if (c.req.param('act') === 'remove') {
    await unlink(c.env, l)
    await c.env.DB.prepare('DELETE FROM links WHERE id=?').bind(l.id).run()
    tally(c, null, { leave: l.endpoint ? 1 : 0 })
    return c.json({ ok: true })
  }
  const vapid = vapidOf(c.env)
  if (!l.endpoint || !vapid) return c.json({ sent: false })
  const r = await send(l as Subscription, vapid, { title: `Test from ${l.owner_name}`, body: 'Alerts are working. Nothing is wrong.', url: `/c/${l.id}`, tag: l.id }).catch(() => 'failed')
  if (r === 'gone') await unlink(c.env, l)
  return c.json({ sent: r === 'sent' })
})

// The contact's side. A live trip is only revealed to the phone that connected, never to whoever holds the invite.
app.post('/connect/:id', async c => {
  const l = await linkById(c), endpoint = text((await body(c)).endpoint, 1000)
  if (!l) return bad(c, 'This invite is no longer active.', 404)
  const you = !!l.endpoint && l.endpoint === endpoint
  const trip = you ? await c.env.DB.prepare('SELECT t.id FROM trips t JOIN watchers w ON w.trip_id=t.id WHERE w.link_id=? AND t.ended_at IS NULL ORDER BY t.started_at DESC').bind(l.id).first<{ id: string }>() : null
  return c.json({ name: l.owner_name, state: you ? 'you' : l.endpoint ? 'taken' : 'open', trip: trip?.id ?? null })
})
app.post('/connect/:id/:act{on|off}', async c => {
  const l = await linkById(c), b = await body(c)
  if (!l) return bad(c, 'This invite is no longer active.', 404)
  const endpoint = text(b.endpoint, 1000), p256dh = text(b.p256dh, 200), auth = text(b.auth, 100)
  if (c.req.param('act') === 'off') {
    if (l.endpoint && l.endpoint === endpoint) { await unlink(c.env, l); tally(c, null, { leave: 1 }) }
    return c.json({ ok: true })
  }
  if (!validEndpoint(endpoint) || !p256dh || !auth) return bad(c, 'This browser could not turn on alerts.')
  // The condition makes "first phone wins" hold even if two arrive together
  const r = await c.env.DB.prepare('UPDATE links SET endpoint=?1, p256dh=?2, auth=?3 WHERE id=?4 AND (endpoint IS NULL OR endpoint=?1)').bind(endpoint, p256dh, auth, l.id).run()
  if (!r.meta.changes) return bad(c, `This invite is already in use on another phone. Ask ${l.owner_name} for a new one.`, 409)
  // Turning alerts on again from the same phone is not a new connection
  if (!l.endpoint) tally(c, null, { accept: 1 })
  return c.json({ ok: true })
})
app.get('/connect/:id/manifest', c => tripManifest(c, 'c'))

type Event = 'started' | 'sos' | 'overdue' | 'lost' | 'back' | 'clear' | 'extended' | 'arrived' | 'ended'
function message(t: Pick<TripRow, 'name' | 'dest' | 'eta_at'>, e: Event) {
  const time = (ms: number) => new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(ms)
  const m: Record<Event, [string, string]> = {
    started: [`${t.name} is on the way`, `Heading to ${t.dest}, due by ${time(t.eta_at)}. Tap to follow.`],
    sos: [`${t.name} needs help now`, 'They pressed SOS. Open for their location and call them. Call 112 if you can’t reach them.'],
    overdue: [`${t.name} hasn’t checked in`, `They were due at ${t.dest} by ${time(t.eta_at)}. Give them a call.`],
    lost: [`Lost contact with ${t.name}`, 'No location for 10 minutes. Their phone may be locked, offline or out of battery. Try calling.'],
    back: [`${t.name} is back online`, 'Their location is updating again.'],
    clear: [`${t.name} cancelled the SOS`, 'They marked themselves safe. A quick call to confirm is still a good idea.'],
    extended: [`${t.name} is running later`, `New arrival time: ${time(t.eta_at)}.`],
    arrived: [`${t.name} arrived safely`, `They checked in at ${t.dest}.`],
    ended: [`${t.name} stopped sharing`, 'They ended the trip before checking in as arrived.'],
  }
  return { title: m[e][0], body: m[e][1], urgent: e === 'sos' || e === 'overdue' || e === 'lost' }
}
async function notify(env: Env, t: Pick<TripRow, 'id' | 'name' | 'dest' | 'eta_at'>, e: Event) {
  const vapid = vapidOf(env)
  if (!vapid) return
  const { results } = await env.DB.prepare('SELECT endpoint, p256dh, auth FROM watchers WHERE trip_id=?').bind(t.id).all<Subscription>()
  const sent = await Promise.all(results.map(async s => {
    const r = await send(s, vapid, { ...message(t, e), url: `/t/${t.id}`, tag: t.id }).catch(e => { console.error('trip alert', (e as Error).message); return 'failed' })
    // Clearing the connection too means the traveller sees it needs setting up again
    if (r === 'gone') await env.DB.batch([env.DB.prepare('DELETE FROM watchers WHERE endpoint=?').bind(s.endpoint), env.DB.prepare('UPDATE links SET endpoint=NULL, p256dh=NULL, auth=NULL WHERE endpoint=?').bind(s.endpoint)])
    return r === 'sent'
  }))
  const good = sent.filter(Boolean).length
  await count(env, null, { push_sent: good, push_failed: sent.length - good })
}

// ---- Community reports: fixed categories only, so there is no text to abuse or to identify anyone by ----
const snapTo = (x: number) => Math.round(x * 2000) / 2000
const today = () => Math.floor(Date.now() / DAY)
const REPORT_DAYS = 90
app.get('/reports', async c => {
  const [s, w, n, e] = (c.req.query('bbox') ?? '').split(',').map(Number)
  if (![s, w, n, e].every(Number.isFinite) || n - s > 1.2 || e - w > 1.2) return bad(c, 'Bad area.')
  const { results } = await c.env.DB.prepare(`SELECT r.id, r.kind, r.lat, r.lon, COUNT(v.device_hash) count FROM reports r LEFT JOIN report_votes v ON v.report_id = r.id
    WHERE r.lat BETWEEN ? AND ? AND r.lon BETWEEN ? AND ? AND r.updated_day > ? AND r.status = 'shown' GROUP BY r.id LIMIT 1000`)
    .bind(s, n, w, e, today() - REPORT_DAYS).all<{ id: number; kind: ReportKind; lat: number; lon: number; count: number }>()
  c.header('cache-control', 'public, max-age=300')
  return c.json(results.map(r => ({ id: r.id, kind: r.kind, at: [r.lat, r.lon], count: r.count })))
})
app.post('/reports', async c => {
  const b = await body(c), device = text(b.device, 64)
  if (!inIndia(b.at) || !REPORT_KINDS.includes(b.kind as ReportKind) || device.length < 16) return bad(c, 'Choose a place and what happened.')
  const lat = snapTo(b.at[0]), lon = snapTo(b.at[1]), hash = await sha(`${c.env.HASH_SALT ?? 'local'}:${device}`)
  let r = await c.env.DB.prepare("SELECT id, status FROM reports WHERE kind=? AND ABS(lat-?)<0.0011 AND ABS(lon-?)<0.0011 AND updated_day>? ORDER BY ABS(lat-?)+ABS(lon-?) LIMIT 1")
    .bind(b.kind, lat, lon, today() - REPORT_DAYS, lat, lon).first<{ id: number; status: string }>()
  r ??= await c.env.DB.prepare('INSERT INTO reports (kind, lat, lon, created_day, updated_day) VALUES (?,?,?,?,?) RETURNING id, status').bind(b.kind, lat, lon, today(), today()).first<{ id: number; status: string }>()
  const [vote] = await c.env.DB.batch([
    c.env.DB.prepare('INSERT OR IGNORE INTO report_votes VALUES (?,?)').bind(r!.id, hash),
    c.env.DB.prepare('UPDATE reports SET updated_day=? WHERE id=?').bind(today(), r!.id),
    // Shown once two different devices agree. A moderator's removal always stands.
    c.env.DB.prepare("UPDATE reports SET status='shown' WHERE id=? AND status='pending' AND (SELECT COUNT(*) FROM report_votes WHERE report_id=?)>=2").bind(r!.id, r!.id),
  ])
  const now = await c.env.DB.prepare('SELECT status FROM reports WHERE id=?').bind(r!.id).first<{ status: string }>()
  const wentLive = r!.status === 'pending' && now?.status === 'shown'
  // The same phone repeating itself is not another report
  if (vote.meta.changes) tally(c, b.at, { report: 1, [`report_${b.kind as ReportKind}`]: 1, report_live: wentLive ? 1 : 0 })
  c.executionCtx.waitUntil(reportAlerts(c.env, wentLive ? b.kind as ReportKind : null))
  return c.json({ shown: now?.status === 'shown' })
})

// ---- Telling the team ----
const KIND_NAME: Record<ReportKind, string> = { dark: 'No street lights', deserted: 'Deserted stretch', harassment: 'Harassment', followed: 'Someone was followed', blocked: 'Path blocked' }
const BURST = 5
async function tellTeam(env: Env, title: string, body: string, tag: string) {
  const vapid = vapidOf(env)
  if (!vapid) return
  const { results } = await env.DB.prepare('SELECT * FROM moderators').all<Subscription>()
  await Promise.all(results.map(async s => {
    const r = await send(s, vapid, { title, body, url: '/moderate', tag }).catch(e => { console.error('team alert', (e as Error).message); return 'failed' })
    console.log('team alert', tag, r)
    if (r === 'gone') await env.DB.prepare('DELETE FROM moderators WHERE endpoint=?').bind(s.endpoint).run()
  }))
}
async function reportAlerts(env: Env, live: ReportKind | null) {
  if (live) await tellTeam(env, 'A street report is now live', `${KIND_NAME[live]}. Two people confirmed it, so it’s on the map and affects scores.`, 'live')
  const hour = Math.floor(Date.now() / 3_600_000)
  const n = await env.DB.prepare('INSERT INTO meta VALUES (?, 1) ON CONFLICT DO UPDATE SET value=value+1 RETURNING value').bind(`reports:${hour}`).first<{ value: number }>()
  // Exactly once an hour, when the count reaches the threshold
  if (n?.value === BURST) await tellTeam(env, `${BURST} street reports within an hour`, 'That’s unusual. Check for a real incident or fake reports.', 'burst')
}
/** Once a day, from 10 am in India */
async function digest(env: Env, now: number) {
  const ist = now + 330 * MIN, day = Math.floor(ist / DAY)
  if (Math.floor((ist % DAY) / 3_600_000) < 10) return
  if (!await env.DB.prepare("INSERT INTO meta VALUES ('digest', ?) ON CONFLICT DO UPDATE SET value=excluded.value WHERE value<excluded.value RETURNING value").bind(day).first()) return
  await env.DB.prepare("DELETE FROM meta WHERE key LIKE 'reports:%' AND key != ?").bind(`reports:${Math.floor(now / 3_600_000)}`).run()
  const n = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM reports WHERE status='pending' AND created_day=?1) r, (SELECT COUNT(*) FROM feedback WHERE done=0 AND kind='message' AND created_at>?2) m, (SELECT COUNT(*) FROM feedback WHERE done=0 AND kind='crash' AND updated_at>?2) k")
    .bind(Math.floor(now / DAY) - 1, now - DAY).first<{ r: number; m: number; k: number }>()
  const y = await env.DB.prepare("SELECT COALESCE(SUM(CASE WHEN metric='start' THEN n END),0) s, COALESCE(SUM(CASE WHEN metric='arrived' THEN n END),0) a, COALESCE(SUM(CASE WHEN metric='sos' THEN n END),0) x FROM stats WHERE day=?").bind(day - 1).first<{ s: number; a: number; x: number }>()
  const some = (x: number, one: string, many: string) => x ? `${x} ${x === 1 ? one : many}` : ''
  const parts = n && y ? [some(y.s, 'trip', 'trips'), some(y.a, 'safe arrival', 'safe arrivals'), some(y.x, 'SOS', 'SOS presses'), some(n.r, 'unconfirmed street report', 'unconfirmed street reports'), some(n.m, 'message', 'messages'), some(n.k, 'kind of crash', 'kinds of crash')].filter(Boolean) : []
  if (parts.length) await tellTeam(env, 'Yesterday on Safeway', `${parts.join(', ')}. Tap to review.`, 'digest')
}

app.post('/feedback', async c => {
  const b = await body(c), crash = b.kind === 'crash', now = Date.now(), version = text(b.version, 20) || 'unknown', browser = browserName(c.req.header('user-agent') ?? '')
  const said = crash ? scrub(text(b.text, 1500)) : text(b.text, 1000)
  if (said.length < 3) return bad(c, 'Tell us a little about what went wrong.')
  tally(c, null, crash ? { crash: 1 } : { feedback: 1 })
  // The same crash in the same version is one row with a count
  await c.env.DB.prepare('INSERT INTO feedback (kind, text, version, browser, created_at, updated_at, fingerprint) VALUES (?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET count=count+1, updated_at=excluded.updated_at, browser=excluded.browser')
    .bind(crash ? 'crash' : 'message', said, version, browser, now, now, crash ? await sha(`${version}:${said.split('\n').slice(0, 2).join('\n')}`) : null).run()
  return c.json({ ok: true })
})

const admin = async (c: C) => !!c.env.ADMIN_TOKEN && await sha((c.req.header('authorization') ?? '').replace('Bearer ', '')) === await sha(c.env.ADMIN_TOKEN)
app.get('/admin/reports', async c => {
  if (!await admin(c)) return bad(c, 'Wrong moderator key.', 401)
  const { results } = await c.env.DB.prepare('SELECT r.*, COUNT(v.device_hash) count FROM reports r LEFT JOIN report_votes v ON v.report_id=r.id GROUP BY r.id ORDER BY r.updated_day DESC, r.id DESC LIMIT 200').all()
  return c.json(results)
})
app.post('/admin/reports/:id', async c => {
  if (!await admin(c)) return bad(c, 'Wrong moderator key.', 401)
  const { status } = await body(c)
  if (status !== 'shown' && status !== 'removed' && status !== 'pending') return bad(c, 'Bad status.')
  await c.env.DB.prepare('UPDATE reports SET status=? WHERE id=?').bind(status, c.req.param('id')).run()
  return c.json({ ok: true })
})
app.get('/admin/stats', async c => {
  if (!await admin(c)) return bad(c, 'Wrong moderator key.', 401)
  const today = istDay(Date.now())
  // Twice the longest range on offer, so any range can be compared with the one before it
  return c.json({ today, rows: (await c.env.DB.prepare('SELECT day, metric, city, n FROM stats WHERE day > ?').bind(today - 180).all()).results })
})
app.get('/admin/feedback', async c => {
  if (!await admin(c)) return bad(c, 'Wrong moderator key.', 401)
  return c.json((await c.env.DB.prepare('SELECT id, kind, text, version, browser, count, done, updated_at FROM feedback ORDER BY done, updated_at DESC LIMIT 200').all()).results)
})
app.post('/admin/feedback/:id', async c => {
  if (!await admin(c)) return bad(c, 'Wrong moderator key.', 401)
  await c.env.DB.prepare('UPDATE feedback SET done=? WHERE id=?').bind((await body(c)).done ? 1 : 0, c.req.param('id')).run()
  return c.json({ ok: true })
})
app.post('/admin/alerts/:act{on|off|check}', async c => {
  if (!await admin(c)) return bad(c, 'Wrong moderator key.', 401)
  const b = await body(c), act = c.req.param('act'), endpoint = text(b.endpoint, 1000), p256dh = text(b.p256dh, 200), auth = text(b.auth, 100)
  if (act === 'check') return c.json({ on: !!await c.env.DB.prepare('SELECT 1 FROM moderators WHERE endpoint=?').bind(endpoint).first() })
  if (act === 'off') { await c.env.DB.prepare('DELETE FROM moderators WHERE endpoint=?').bind(endpoint).run(); return c.json({ on: false }) }
  if (!validEndpoint(endpoint) || !p256dh || !auth) return bad(c, 'This browser could not turn on alerts.')
  await c.env.DB.prepare('INSERT OR REPLACE INTO moderators VALUES (?,?,?)').bind(endpoint, p256dh, auth).run()
  const vapid = vapidOf(c.env)
  if (vapid) c.executionCtx.waitUntil(send({ endpoint, p256dh, auth }, vapid, { title: 'Moderator alerts are on', body: 'You’ll hear when reports go live, and get a daily summary.', url: '/moderate', tag: 'on' }).catch(() => {}))
  return c.json({ on: true })
})
app.get('/moderate/manifest', c => manifest(c, '/moderate'))
app.all('*', c => bad(c, 'Not found.', 404))

/** Runs every minute: warns watchers about late or silent trips, and deletes old location data */
async function sweep(env: Env, now = Date.now()) {
  // Claiming the row in the UPDATE means each warning is sent once, even if two sweeps overlap
  const late = await env.DB.prepare("UPDATE trips SET warned_overdue=1 WHERE ended_at IS NULL AND status='active' AND warned_overdue=0 AND eta_at<? RETURNING *").bind(now - OVERDUE_GRACE).all<TripRow>()
  const lost = await env.DB.prepare('UPDATE trips SET warned_lost=1 WHERE ended_at IS NULL AND warned_lost=0 AND last_seen<? RETURNING *').bind(now - LOST_AFTER).all<TripRow>()
  await Promise.all([...late.results.map(t => notify(env, t, 'overdue')), ...lost.results.map(t => notify(env, t, 'lost'))])
  for (const t of late.results) await count(env, [t.dest_lat, t.dest_lon], { overdue: 1 })
  for (const t of lost.results) await count(env, [t.dest_lat, t.dest_lon], { lost: 1 })
  // Trips nobody closed are about to be deleted. RETURNING plus the update means each is counted once.
  const open = await env.DB.prepare("UPDATE trips SET ended_at=?1, status='ended' WHERE ended_at IS NULL AND started_at < ?2 RETURNING *").bind(now - DAY - 1, now - 2 * DAY).all<TripRow>()
  for (const t of open.results) await count(env, [t.dest_lat, t.dest_lon], t.solo ? { sos_open: 1 } : { abandoned: 1 })
  await digest(env, now)
  const old = 'SELECT id FROM trips WHERE ended_at < ?1 OR started_at < ?2'
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM watchers WHERE trip_id IN (${old})`).bind(now - DAY, now - 2 * DAY),
    env.DB.prepare(`DELETE FROM trips WHERE id IN (${old})`).bind(now - DAY, now - 2 * DAY),
    env.DB.prepare('DELETE FROM feedback WHERE updated_at < ?').bind(now - 90 * DAY),
    env.DB.prepare('DELETE FROM links WHERE endpoint IS NULL AND created_at < ?').bind(now - 30 * DAY),
    env.DB.prepare('DELETE FROM report_votes WHERE report_id IN (SELECT id FROM reports WHERE updated_day < ?)').bind(today() - REPORT_DAYS),
    env.DB.prepare('DELETE FROM reports WHERE updated_day < ?').bind(today() - REPORT_DAYS),
  ])
}

/** iPhones read the home-screen address from the page as delivered, so it has to be right before any script runs */
async function page(req: Request, env: Env) {
  const url = new URL(req.url), m = url.pathname.match(/^\/(t|c)\/([\w-]{10,40})$/)
  const manifest = m ? `/api/${m[1] === 't' ? 'watch' : 'connect'}/${m[2]}/manifest` : url.pathname === '/moderate' ? '/api/moderate/manifest' : null
  const res = await env.ASSETS.fetch(new URL('/', url))
  if (!manifest) return res
  // Pages differ only here, so the plain page's cache tag must not be reused for them
  const headers = new Headers(res.headers)
  headers.delete('etag'); headers.set('cache-control', 'no-cache')
  return new HTMLRewriter().on('link[rel=manifest]', { element: e => { e.setAttribute('href', manifest) } }).transform(new Response(res.body, { status: res.status, headers }))
}

export default {
  fetch: (req, env, ctx) => new URL(req.url).pathname.startsWith('/api/') ? app.fetch(req, env, ctx) : page(req, env),
  scheduled: (e, env, ctx) => ctx.waitUntil(sweep(env, e.scheduledTime)),
} satisfies ExportedHandler<Env>
