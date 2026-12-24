import { Hono, type Context } from 'hono'
import { dist } from '../shared/geo.ts'
import { REPORT_KINDS, type LL, type Mode, type ReportKind, type TripStatus, type TripView } from '../shared/types.ts'
import { b64, send, validEndpoint, type Subscription } from './push.ts'
import { findRoutes, thin } from './routing.ts'

interface Env {
  DB: D1Database; ASSETS: Fetcher; LOOKUPS: RateLimit; WRITES: RateLimit
  VALHALLA_URL: string; PHOTON_URL: string
  VAPID_PUBLIC?: string; VAPID_PRIVATE?: string; VAPID_SUBJECT?: string; ADMIN_TOKEN?: string; HASH_SALT?: string
}
type C = Context<{ Bindings: Env }>
interface TripRow {
  id: string; owner_hash: string; name: string; dest: string; dest_lat: number; dest_lon: number; shape: string; mode: Mode
  status: TripStatus; started_at: number; eta_at: number; ended_at: number | null
  last_lat: number | null; last_lon: number | null; last_time: number | null; last_seen: number | null; last_acc: number | null; battery: number | null
  trail: string; warned_overdue: number; warned_lost: number
}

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

app.onError((e, c) => { console.error(e.message); return c.json({ error: 'Something went wrong. Try again.' }, 500) })
app.use('*', async (c, next) => {
  // Trip pings are authenticated and must never be dropped, least of all an SOS
  const ping = /^\/api\/trips\/./.test(c.req.path)
  if (!ping) {
    const { success } = await (c.req.method === 'GET' || c.req.path === '/api/routes' ? c.env.LOOKUPS : c.env.WRITES).limit({ key: ip(c) })
    if (!success) return bad(c, 'Too many requests. Wait a minute and try again.', 429)
  }
  await next()
  c.res.headers.set('cache-control', c.res.headers.get('cache-control') ?? 'no-store')
})

app.get('/config', c => c.json({ push: c.env.VAPID_PRIVATE ? c.env.VAPID_PUBLIC : null }))

// ---- Search and routing. Proxied so providers see our server, not the traveller. ----
app.get('/search', async c => {
  const q = text(c.req.query('q'), 100), at = [Number(c.req.query('lat')), Number(c.req.query('lon'))]
  const box = (c.req.query('bbox') ?? '').split(',').map(Number)
  if (q.length < 2 || !inIndia(at)) return bad(c, 'Type at least two letters.')
  const p = new URLSearchParams({ q, lat: String(at[0]), lon: String(at[1]), limit: '7', lang: 'en' })
  if (box.length === 4 && box.every(Number.isFinite)) p.set('bbox', `${box[1]},${box[0]},${box[3]},${box[2]}`)
  return places(c, `${c.env.PHOTON_URL}/api/?${p}`)
})
app.get('/reverse', async c => {
  const at = [Number(c.req.query('lat')), Number(c.req.query('lon'))]
  if (!inIndia(at)) return bad(c, 'That point is outside India.')
  return places(c, `${c.env.PHOTON_URL}/reverse?${new URLSearchParams({ lat: String(at[0]), lon: String(at[1]), lang: 'en' })}`)
})
async function places(c: C, url: string) {
  const r = await fetch(url, { headers: { 'user-agent': 'safeway/0.1' }, signal: AbortSignal.timeout(8000) }).catch(() => null)
  if (!r?.ok) return bad(c, 'Place search is unavailable right now.', 502)
  const { features } = await r.json() as { features: { geometry: { coordinates: LL }; properties: Record<string, string> }[] }
  const seen = new Set<string>()
  return c.json(features.map(f => {
    const p = f.properties, name = p.name ?? [p.housenumber, p.street].filter(Boolean).join(' ')
    const area = [...new Set([p.street, p.district, p.city ?? p.county])].filter(x => x && x !== name).join(', ')
    return { name: name || area, area, at: [f.geometry.coordinates[1], f.geometry.coordinates[0]] as LL }
  }).filter(p => { const k = p.name + p.area; if (!p.name || seen.has(k)) return false; seen.add(k); return true }))
}
app.post('/routes', async c => {
  const { from, to, mode, via } = await body(c)
  if (!inIndia(from) || !inIndia(to) || (via != null && !inIndia(via))) return bad(c, 'Choose a start and a destination.')
  if (mode !== 'walk' && mode !== 'two' && mode !== 'car') return bad(c, 'Choose how you are travelling.')
  const d = dist(from, to)
  if (d < 50) return bad(c, 'Those two places are almost the same spot.')
  if (d > (mode === 'walk' ? 15_000 : 80_000)) return bad(c, mode === 'walk' ? 'That is too far to walk. Try a cab or two-wheeler.' : 'Choose places within the same city.')
  try { return c.json(await findRoutes(c.env.VALHALLA_URL, from, to, mode, (via as LL) ?? undefined)) } catch (e) {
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
  return c.json({ id, secret })
})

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
  const watchers = await c.env.DB.prepare('SELECT COUNT(*) n FROM watchers WHERE trip_id=?').bind(t.id).first<{ n: number }>()
  if (t.status !== 'sos') c.executionCtx.waitUntil(notify(c.env, t, 'sos'))
  return c.json({ watchers: watchers?.n ?? 0 })
})
app.post('/trips/:id/clear', async c => {
  const t = await owned(c)
  if (!t || t.ended_at) return bad(c, 'Trip not found.', 404)
  await c.env.DB.prepare("UPDATE trips SET status='active' WHERE id=?").bind(t.id).run()
  if (t.status === 'sos') c.executionCtx.waitUntil(notify(c.env, t, 'clear'))
  return c.json({ ok: true })
})
app.post('/trips/:id/end', async c => {
  const t = await owned(c), { arrived } = await body(c)
  if (!t) return bad(c, 'Trip not found.', 404)
  if (t.ended_at) return c.json({ ok: true })
  await c.env.DB.prepare('UPDATE trips SET status=?, ended_at=? WHERE id=?').bind(arrived ? 'arrived' : 'ended', Date.now(), t.id).run()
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
app.get('/watch/:id/manifest', c => {
  const id = c.req.param('id')
  if (!/^[\w-]{10,40}$/.test(id)) return bad(c, 'Not found.', 404)
  return c.json({ name: 'Safeway trip', short_name: 'Safeway trip', id: `/t/${id}`, start_url: `/t/${id}`, scope: '/', display: 'standalone', background_color: '#140d1a', theme_color: '#140d1a', icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }] })
})
app.post('/watch/:id/subscribe', async c => {
  const t = await find(c, c.req.param('id')), b = await body(c)
  if (!t || t.ended_at) return bad(c, 'This trip has ended.', 404)
  const endpoint = text(b.endpoint, 1000), p256dh = text(b.p256dh, 200), auth = text(b.auth, 100)
  if (!validEndpoint(endpoint) || !p256dh || !auth) return bad(c, 'This browser could not turn on alerts.')
  const n = await c.env.DB.prepare('SELECT COUNT(*) n FROM watchers WHERE trip_id=?').bind(t.id).first<{ n: number }>()
  if ((n?.n ?? 0) >= 20) return bad(c, 'This trip already has the most watchers allowed.')
  await c.env.DB.prepare('INSERT OR REPLACE INTO watchers VALUES (?,?,?,?)').bind(t.id, endpoint, p256dh, auth).run()
  return c.json({ ok: true })
})

type Event = 'sos' | 'overdue' | 'lost' | 'back' | 'clear' | 'extended' | 'arrived' | 'ended'
function message(t: Pick<TripRow, 'name' | 'dest' | 'eta_at'>, e: Event) {
  const time = (ms: number) => new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(ms)
  const m: Record<Event, [string, string]> = {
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
async function notify(env: Env, t: TripRow, e: Event) {
  if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE) return
  const vapid = { publicKey: env.VAPID_PUBLIC, privateKey: env.VAPID_PRIVATE, subject: env.VAPID_SUBJECT ?? 'mailto:admin@example.com' }
  const { results } = await env.DB.prepare('SELECT endpoint, p256dh, auth FROM watchers WHERE trip_id=?').bind(t.id).all<Subscription>()
  await Promise.all(results.map(async s => {
    const keep = await send(s, vapid, { ...message(t, e), url: `/t/${t.id}`, tag: t.id }).catch(() => true)
    if (!keep) await env.DB.prepare('DELETE FROM watchers WHERE trip_id=? AND endpoint=?').bind(t.id, s.endpoint).run()
  }))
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
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT OR IGNORE INTO report_votes VALUES (?,?)').bind(r!.id, hash),
    c.env.DB.prepare('UPDATE reports SET updated_day=? WHERE id=?').bind(today(), r!.id),
    // Shown once two different devices agree. A moderator's removal always stands.
    c.env.DB.prepare("UPDATE reports SET status='shown' WHERE id=? AND status='pending' AND (SELECT COUNT(*) FROM report_votes WHERE report_id=?)>=2").bind(r!.id, r!.id),
  ])
  const now = await c.env.DB.prepare('SELECT status FROM reports WHERE id=?').bind(r!.id).first<{ status: string }>()
  return c.json({ shown: now?.status === 'shown' })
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
app.all('*', c => bad(c, 'Not found.', 404))

/** Runs every minute: warns watchers about late or silent trips, and deletes old location data */
async function sweep(env: Env, now = Date.now()) {
  // Claiming the row in the UPDATE means each warning is sent once, even if two sweeps overlap
  const late = await env.DB.prepare("UPDATE trips SET warned_overdue=1 WHERE ended_at IS NULL AND status='active' AND warned_overdue=0 AND eta_at<? RETURNING *").bind(now - OVERDUE_GRACE).all<TripRow>()
  const lost = await env.DB.prepare('UPDATE trips SET warned_lost=1 WHERE ended_at IS NULL AND warned_lost=0 AND last_seen<? RETURNING *').bind(now - LOST_AFTER).all<TripRow>()
  await Promise.all([...late.results.map(t => notify(env, t, 'overdue')), ...lost.results.map(t => notify(env, t, 'lost'))])
  const old = 'SELECT id FROM trips WHERE ended_at < ?1 OR started_at < ?2'
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM watchers WHERE trip_id IN (${old})`).bind(now - DAY, now - 2 * DAY),
    env.DB.prepare(`DELETE FROM trips WHERE id IN (${old})`).bind(now - DAY, now - 2 * DAY),
    env.DB.prepare('DELETE FROM report_votes WHERE report_id IN (SELECT id FROM reports WHERE updated_day < ?)').bind(today() - REPORT_DAYS),
    env.DB.prepare('DELETE FROM reports WHERE updated_day < ?').bind(today() - REPORT_DAYS),
  ])
}

export default {
  fetch: app.fetch,
  scheduled: (_e, env, ctx) => ctx.waitUntil(sweep(env)),
} satisfies ExportedHandler<Env>
