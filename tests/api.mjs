// Server checks. Usage: npm run dev   then   node tests/api.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
const BASE = process.env.BASE ?? 'http://localhost:8787', now = Date.now()
const call = async (path, body, auth) => { const r = await fetch(`${BASE}/api${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...(auth && { authorization: `Bearer ${auth}` }) } }); return { s: r.status, b: await r.json() } }
const sql = q => execFileSync('npx', ['wrangler', 'd1', 'execute', 'safeway', '--local', '--json', '--command', q], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const cron = async () => assert.equal((await fetch(`${BASE}/cdn-cgi/handler/scheduled`)).status, 200)
const mod = process.env.ADMIN_TOKEN
const totals = async () => { const t = {}; for (const r of (await call('/admin/stats', undefined, mod)).b.rows) t[r.metric] = (t[r.metric] ?? 0) + r.n; return t }
const before = mod ? await totals() : null
const A = [13.06, 77.58], B = [13.05, 77.62]
const start = async () => (await call('/trips', { name: 'T', dest: 'Home', destAt: B, shape: [A, B], mode: 'car', etaAt: Date.now() + 6e5 })).b
const status = async t => (await call(`/watch/${t.id}`)).b.status

const [late, lost, sos, old] = await Promise.all([start(), start(), start(), start()])
// Only the traveller can change a trip
for (const act of ['ping', 'sos', 'clear', 'extend', 'end']) assert.equal((await call(`/trips/${late.id}/${act}`, { at: A, minutes: 5 }, 'wrong')).s, 404, act)
assert.ok(!JSON.stringify((await call(`/watch/${late.id}`)).b).includes('owner'), 'watch page must not leak the owner key')
assert.equal((await call('/watch/nope')).s, 404)
assert.equal((await call(`/watch/${late.id}/subscribe`, { endpoint: 'https://evil.example/x', p256dh: 'x', auth: 'x' })).s, 400)
// iPhones take the home-screen address from the page as served
for (const [path, start] of [[`/c/${'x'.repeat(24)}`, `/c/${'x'.repeat(24)}`], [`/t/${late.id}`, `/t/${late.id}`], ['/moderate', '/moderate'], ['/', '/']]) {
  const r = await fetch(BASE + path), html = await r.text(), href = html.match(/<link rel="manifest" href="([^"]+)"/)[1]
  assert.ok(r.headers.get('content-security-policy'), `${path} keeps its security headers`)
  assert.equal((await (await fetch(BASE + href)).json()).start_url, start)
}
// Bad input
assert.equal((await call('/trips', { destAt: B, shape: [A, B], etaAt: now - 1e6 })).s, 400)
assert.equal((await call('/trips', { name: 'T', destAt: [51.5, 0], shape: [A, B], etaAt: Date.now() + 6e5 })).s, 400)
assert.equal((await call('/tally', { what: 'arrived', city: 'pune' })).s, 404, 'phones can only count searches')
assert.equal((await call(`/trips/${late.id}/ping`, { at: ['x', 1] }, late.secret)).s, 400)
await call(`/trips/${sos.id}/sos`, { at: A }, sos.secret)
sql(`UPDATE trips SET eta_at=${now - 11 * 6e4} WHERE id IN ('${late.id}','${sos.id}'); UPDATE trips SET last_seen=${now - 11 * 6e4} WHERE id='${lost.id}'; UPDATE trips SET ended_at=${now - 9e7} WHERE id='${old.id}'`)
await cron()
assert.equal(await status(late), 'overdue'); assert.equal(await status(lost), 'lost')
assert.equal(await status(sos), 'sos', 'a late SOS stays an SOS')
assert.equal((await call(`/watch/${old.id}`)).s, 404, 'finished trips are deleted')
await call(`/trips/${late.id}/extend`, { minutes: 15 }, late.secret); assert.equal(await status(late), 'active')
await call(`/trips/${lost.id}/ping`, { at: A }, lost.secret); assert.equal(await status(lost), 'active')
await call(`/trips/${late.id}/end`, { arrived: true }, late.secret); assert.equal(await status(late), 'arrived')
assert.equal((await call(`/trips/${late.id}/ping`, { at: A }, late.secret)).s, 409)
// Reports need two devices, and a moderator can overrule
const at = [12.9 + Math.random() / 20, 77.5 + Math.random() / 20], dev = c => c.repeat(20), box = [at[0] - .005, at[1] - .005, at[0] + .005, at[1] + .005].join()
assert.equal((await call('/reports', { kind: 'dark', at, device: dev('a') })).b.shown, false)
assert.equal((await call('/reports', { kind: 'dark', at, device: dev('a') })).b.shown, false, 'one device cannot confirm itself')
assert.equal((await call('/reports', { kind: 'dark', at, device: dev('b') })).b.shown, true)
const seen = (await call(`/reports?bbox=${box}`)).b; assert.equal(seen.length, 1); assert.equal(seen[0].count, 2)
assert.equal((await call('/admin/reports')).s, 401); assert.equal((await call(`/admin/reports/${seen[0].id}`, { status: 'removed' }, 'wrong')).s, 401)
if (process.env.ADMIN_TOKEN) {
  assert.equal((await call(`/admin/reports/${seen[0].id}`, { status: 'removed' }, process.env.ADMIN_TOKEN)).s, 200)
  assert.equal((await call('/reports', { kind: 'dark', at, device: dev('c') })).b.shown, false, 'removal stands')
}
// Connections: one phone per invite, trips shown only to that phone, removable by either side
const key = 'k'.repeat(48), sub = n => ({ endpoint: `https://fcm.googleapis.com/fcm/send/test-${now}-${n}`, p256dh: 'x', auth: 'x' }), one = sub(1), two = sub(2)
assert.equal((await call('/links', { name: 'Asha' }, 'short')).s, 401)
assert.equal((await call('/links', { name: '' }, key)).s, 400)
const link = (await call('/links', { name: 'Asha' }, key)).b.id
assert.equal((await call(`/connect/${link}`, {})).b.state, 'open')
assert.equal((await call(`/connect/${link}/on`, { ...one, endpoint: 'https://evil.example/x' })).s, 400)
assert.equal((await call(`/connect/${link}/on`, one)).s, 200)
assert.equal((await call(`/connect/${link}/on`, two)).s, 409, 'a second phone is refused')
assert.equal((await call('/links', undefined, key)).b.find(l => l.id === link).on, true)
const other = 'o'.repeat(48), body = { name: 'Asha', dest: 'Home', destAt: B, shape: [A, B], mode: 'car', etaAt: Date.now() + 6e5, links: [link] }
assert.deepEqual((await call('/trips', body, other)).b.told, [], 'nobody can use another person’s contacts')
sql(`UPDATE links SET endpoint='${one.endpoint}' WHERE id='${link}'`)
const tl = (await call('/trips', { ...body, links: [] }, key)).b
assert.equal((await call(`/watch/${tl.id}/watching`, one)).b.on, false)
// Someone left out can be added later, but only by the traveller and only from their own contacts
const late2 = (await call('/trips', { ...body, links: [] }, key)).b
assert.equal((await call(`/trips/${late2.id}/share`, { links: [link], key }, 'wrong')).s, 404)
assert.deepEqual((await call(`/trips/${late2.id}/share`, { links: [link], key: other }, late2.secret)).b.told, [])
assert.deepEqual((await call(`/trips/${late2.id}/share`, { links: [link], key }, late2.secret)).b.told, [link])
sql(`UPDATE links SET endpoint='${one.endpoint}' WHERE id='${link}'`)
sql(`DELETE FROM watchers WHERE trip_id='${late2.id}'; DELETE FROM trips WHERE id='${late2.id}'`)
await call(`/trips/${tl.id}/sos`, { at: A, links: [link], key }, tl.secret)
assert.equal((await call(`/links/${link}/remove`, {}, other)).s, 404)
assert.equal((await call(`/connect/${link}`, two)).b.trip, null, 'invite holders can’t find the trip')
assert.equal((await call(`/links/${link}/remove`, {}, key)).s, 200)
assert.equal((await call(`/connect/${link}`, one)).s, 404)
assert.equal((await call(`/watch/${tl.id}/watching`, one)).b.on, false, 'removal stops the current trip too')
await call(`/trips/${tl.id}/end`, { arrived: true }, tl.secret)
// An SOS gets through even when this address has used up every allowance
const flood = await Promise.all(Array.from({ length: 90 }, () => call('/reports', { kind: 'nope' })))
assert.ok(flood.some(r => r.s === 429), 'spam is limited')
const urgent = await call('/trips?sos=1', { ...body, links: [], sos: true }, key)
assert.equal(urgent.s, 200); assert.equal(await status(urgent.b), 'sos')
assert.equal((await call('/trips', { ...body, links: [] }, key)).s, 200, 'trips have their own allowance')
await new Promise(r => setTimeout(r, 61000))
// Feedback and crashes
assert.equal((await call('/feedback', { kind: 'message', text: ' ' })).s, 400)
const boom = `TypeError: test ${now.toString(36)}`, crash = { kind: 'crash', text: `${boom}\nat /t/abcdefghijkl 12.97161`, version: 'v1' }
await call('/feedback', crash); await call('/feedback', crash)
assert.equal((await call('/admin/feedback')).s, 401); assert.equal((await call('/admin/alerts/on', one)).s, 401)
if (process.env.ADMIN_TOKEN) {
  const f = (await call('/admin/feedback', undefined, mod)).b.find(x => x.text.startsWith(boom))
  assert.equal(f.count, 2, 'same crash is grouped'); assert.ok(!/abcdefghijkl|97161/.test(f.text), 'private details removed')
  await call(`/admin/feedback/${f.id}`, { done: true }, mod); assert.equal((await call('/admin/feedback', undefined, mod)).b.find(x => x.id === f.id).done, 1)
  assert.equal((await call('/admin/alerts/on', { ...one, endpoint: 'https://evil.example' }, mod)).s, 400)
}
sql(`DELETE FROM trips WHERE id IN ('${late.id}','${lost.id}','${sos.id}')`)
// Each thing is counted exactly once
assert.equal((await call('/admin/stats')).s, 401)
if (mod) {
  await call('/tally', { what: 'search', city: 'pune' }); await call('/tally', { what: 'route_failed', city: '<x>' })
  await call('/seen', { city: 'pune', first: true }); await call('/seen', { city: '<x>', first: false })
  await new Promise(r => setTimeout(r, 500))
  const after = await totals(), up = m => (after[m] ?? 0) - (before[m] ?? 0)
  const want = { search: 1, route_failed: 1, start: 8, arrived: 2, sos: 3, sos_solo: 1, overdue: 1, lost: 1, invite: 1, accept: 1, report: 3, report_dark: 3, report_live: 1, crash: 2, active: 2, fresh: 1, ended: 0, leave: 1 }
  const got = Object.fromEntries(Object.keys(want).map(m => [m, up(m)])); console.log(JSON.stringify(got)); assert.deepEqual(got, want)
  assert.ok((await call('/admin/stats', undefined, mod)).b.rows.every(r => r.city === '' || /^[a-z]+$/.test(r.city)), 'unknown cities are dropped')
}
console.log('ALL PASSED')
