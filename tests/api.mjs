// Server checks. Usage: npm run dev   then   node tests/api.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
const BASE = process.env.BASE ?? 'http://localhost:8787', now = Date.now()
const call = async (path, body, auth) => { const r = await fetch(`${BASE}/api${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...(auth && { authorization: `Bearer ${auth}` }) } }); return { s: r.status, b: await r.json() } }
const sql = q => execFileSync('npx', ['wrangler', 'd1', 'execute', 'safeway', '--local', '--json', '--command', q], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const cron = async () => assert.equal((await fetch(`${BASE}/cdn-cgi/handler/scheduled`)).status, 200)
const A = [13.06, 77.58], B = [13.05, 77.62]
const start = async () => (await call('/trips', { name: 'T', dest: 'Home', destAt: B, shape: [A, B], mode: 'car', etaAt: Date.now() + 6e5 })).b
const status = async t => (await call(`/watch/${t.id}`)).b.status

const [late, lost, sos, old] = await Promise.all([start(), start(), start(), start()])
// Only the traveller can change a trip
for (const act of ['ping', 'sos', 'clear', 'extend', 'end']) assert.equal((await call(`/trips/${late.id}/${act}`, { at: A, minutes: 5 }, 'wrong')).s, 404, act)
assert.ok(!JSON.stringify((await call(`/watch/${late.id}`)).b).includes('owner'), 'watch page must not leak the owner key')
assert.equal((await call('/watch/nope')).s, 404)
assert.equal((await call(`/watch/${late.id}/subscribe`, { endpoint: 'https://evil.example/x', p256dh: 'x', auth: 'x' })).s, 400)
// Bad input
assert.equal((await call('/trips', { destAt: B, shape: [A, B], etaAt: now - 1e6 })).s, 400)
assert.equal((await call('/routes', { from: A, to: [51.5, 0], mode: 'car' })).s, 400)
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
await call(`/trips/${tl.id}/sos`, { at: A, links: [link], key }, tl.secret)
assert.equal((await call(`/links/${link}/remove`, {}, other)).s, 404)
assert.equal((await call(`/connect/${link}`, two)).b.trip, null, 'invite holders can’t find the trip')
assert.equal((await call(`/links/${link}/remove`, {}, key)).s, 200)
assert.equal((await call(`/connect/${link}`, one)).s, 404)
assert.equal((await call(`/watch/${tl.id}/watching`, one)).b.on, false, 'removal stops the current trip too')
await call(`/trips/${tl.id}/end`, { arrived: true }, tl.secret)
sql(`DELETE FROM trips WHERE id IN ('${late.id}','${lost.id}','${sos.id}')`)
console.log('ALL PASSED')
