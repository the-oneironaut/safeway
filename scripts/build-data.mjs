// Builds public/data/<city>/ from an OpenStreetMap file (ODbL). See "City data" in README.md.
// Usage: npm run data -- <folder made by extract.py> [city ...]
// Each city gets: index.json, places in 0.05 degree squares, main.bin and roads in 0.025 degree squares, find.bin
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import OH from 'opening_hours'
import { dist } from '../shared/geo.ts'
import { F, K, KINDS, MAIN, pack, TILE } from '../shared/graph.ts'
import { SORTS, words } from '../shared/find.ts'

const CELL = 0.05
const root = new URL('..', import.meta.url)
const cities = JSON.parse(await readFile(new URL('shared/cities.json', root)))
const [source, ...wanted] = process.argv.slice(2)
if (!source) { console.error('Give the folder made by scripts/extract.py'); process.exit(1) }
// Order must match CATEGORIES in shared/types.ts
const CATS = ['shop', 'food', 'pharmacy', 'hospital', 'clinic', 'fuel', 'emergency', 'transit', 'hotel']

function category(t, isNode) {
  const a = t.amenity
  if (a === 'pharmacy' || t.shop === 'chemist') return 'pharmacy'
  // Small day clinics are often tagged as hospitals here. Only trust ones marked for
  // emergencies or drawn as a building, since the app treats hospitals as open all night.
  if (a === 'hospital') return t.emergency === 'yes' || (!isNode && t.emergency !== 'no') ? 'hospital' : 'clinic'
  if (a === 'clinic' || a === 'doctors') return 'clinic'
  if (a === 'fuel') return 'fuel'
  if (a === 'police' || a === 'fire_station') return 'emergency'
  if (a === 'bus_station' || t.railway === 'station') return 'transit'
  if (t.tourism === 'hotel') return 'hotel'
  if (/^(restaurant|cafe|fast_food|ice_cream|food_court)$/.test(a ?? '')) return 'food'
  if (t.shop && !/^(vacant|no)$/.test(t.shop)) return 'shop'
}

// A reference Monday-to-Monday week. opening_hours reads local time, so the
// script pins the process to IST and gets the same answer on any machine.
process.env.TZ = 'Asia/Kolkata'
const week0 = new Date(2026, 5, 8), week1 = new Date(2026, 5, 15)
const memo = new Map()
/** 1 = always open, [start,end,...] in minutes from Monday 00:00 IST, 0 = unknown */
function hours(value, state) {
  if (!value) return 0
  if (memo.has(value)) return memo.get(value)
  let out = 0
  // The library has no Indian public-holiday calendar, so drop holiday clauses
  const plain = value.split(';').filter(r => !/^\s*(PH|SH)\b(?!\s*,)/.test(r)).join(';').replace(/\b(PH|SH)\s*,\s*|\s*,\s*(PH|SH)\b/g, '')
  try {
    const iv = new OH(plain, { lat: 13, lon: 77.6, address: { country_code: 'in', state } })
      .getOpenIntervals(week0, week1).filter(i => !i[2])
      .map(i => [Math.round((i[0] - week0) / 6e4), Math.round((i[1] - week0) / 6e4)])
    if (iv.length === 1 && iv[0][0] <= 0 && iv[0][1] >= 10080) out = 1
    else if (iv.length) out = iv.flat()
  } catch { /* unparseable tag: treat as unknown */ }
  memo.set(value, out)
  return out
}

const zip = data => gzipSync(data, { level: 9 })
const five = x => Math.round(x * 1e5)

// ---- Places: what is open along the way ----
function placeCells(els, city) {
  const cells = new Map(), counts = { cameras: 0, hours: 0 }
  for (const e of els) {
    const { lat, lon, tags: t } = e
    if (t.disused === 'yes' || t.abandoned === 'yes') continue
    const camera = t.man_made === 'surveillance', cat = camera ? null : category(t, e.type === 'node')
    if (!camera && !cat) continue
    const key = `${Math.floor(lat / CELL + 1e-9)}_${Math.floor(lon / CELL + 1e-9)}`
    if (!cells.has(key)) cells.set(key, { p: [], c: [] })
    const cell = cells.get(key), la = five(lat), lo = five(lon)
    if (camera) { cell.c.push([la, lo]); counts.cameras++; continue }
    const h = hours(t.opening_hours, city.state), name = (t['name:en'] ?? t.name ?? t.brand ?? '').slice(0, 60)
    cell.p.push(h ? [la, lo, CATS.indexOf(cat), name, h] : [la, lo, CATS.indexOf(cat), name])
    counts[cat] = (counts[cat] ?? 0) + 1
    if (h) counts.hours++
  }
  return { cells, counts }
}

// ---- Roads ----
const NO = /^(no|private|agricultural|forestry|delivery|military)$/, YES = /^(yes|designated|permissive|destination)$/
function rules(t) {
  const link = t.highway.endsWith('_link'), base = t.highway.replace('_link', '')
  const kind = base === 'cycleway' ? KINDS.indexOf('path') : base === 'road' ? KINDS.indexOf('unclassified') : KINDS.indexOf(base)
  if (kind < 0 || t.access === 'no' && !YES.test(t.foot ?? '') || t.indoor === 'yes') return null
  if (/^(parking_aisle|drive-through|emergency_access)$/.test(t.service ?? '') && !t.name) return null
  const wheels = kind <= KINDS.indexOf('service'), motor = t.motor_vehicle ?? t.vehicle ?? ''
  let car = wheels && motor !== 'no' && t.motorcar !== 'no', two = wheels && base !== 'motorway' && motor !== 'no' && t.motorcycle !== 'no' && t.motorroad !== 'yes'
  if (t.access === 'no') car = two = false
  const foot = t.foot ? !/^(no|private|use_sidepath)$/.test(t.foot) : base !== 'motorway' && t.motorroad !== 'yes' && !(base === 'cycleway')
  if (!car && !two && !foot) return null
  const round = t.junction === 'roundabout' || t.junction === 'circular', one = /^(yes|1|true)$/.test(t.oneway ?? '') || (round && t.oneway !== 'no') || (base === 'motorway' && t.oneway !== 'no'), back = t.oneway === '-1' || t.oneway === 'reverse'
  let flags = (foot ? F.foot : 0) | (link ? F.link : 0) | (round ? F.round : 0) | (t.tunnel && t.tunnel !== 'no' ? F.tunnel : 0)
  if (car) flags |= (back ? 0 : F.carF) | (one ? 0 : F.carB)
  if (two) flags |= (back ? 0 : F.twoF) | (one ? 0 : F.twoB)
  const priv = NO.test(t.access ?? '') || (car && NO.test(motor)) || t.service === 'driveway'
  return { kind: kind | (priv ? K.priv : 0), flags, name: (t['name:en'] ?? t.name ?? t.ref ?? '').replace(/\n/g, ' ').slice(0, 60) }
}
/** Drops points that make less than about 2 m of difference */
function simplify(p) {
  const keep = new Uint8Array(p.length), cos = Math.cos(p[0][0] / 1e5 * Math.PI / 180), stack = [[0, p.length - 1]]
  keep[0] = keep[p.length - 1] = 1
  while (stack.length) {
    const [i, j] = stack.pop(), dy = p[j][0] - p[i][0], dx = (p[j][1] - p[i][1]) * cos, L = dy * dy + dx * dx
    let far = 0, at = -1
    for (let k = i + 1; k < j; k++) {
      const y = p[k][0] - p[i][0], x = (p[k][1] - p[i][1]) * cos, t = L ? Math.max(0, Math.min(1, (y * dy + x * dx) / L)) : 0, d = Math.hypot(y - t * dy, x - t * dx)
      if (d > far) { far = d; at = k }
    }
    if (far > 1.8) { keep[at] = 1; stack.push([i, at], [at, j]) }
  }
  return p.filter((_, i) => keep[i])
}
/** Leaves only roads from which you can get anywhere and back, so nobody is started on an island in the map */
function dropIslands(edges, count, forward, backward) {
  const out = Array.from({ length: count }, () => []), into = Array.from({ length: count }, () => [])
  for (const e of edges) { if (e.flags & forward) { out[e.a].push(e.b); into[e.b].push(e.a) } if (e.flags & backward) { out[e.b].push(e.a); into[e.a].push(e.b) } }
  const walk = (start, links, seen, mark) => { const s = [start]; let n = 1; seen[start] = mark; while (s.length) for (const v of links[s.pop()]) if (!seen[v]) { seen[v] = mark; n++; s.push(v) } return n }
  // The largest group of streets joined at all, then the part of it reachable both ways from its busiest junctions
  const both = out.map((l, i) => l.concat(into[i])), seen = new Int32Array(count)
  let best = 0, size = 0, mark = 0
  for (let i = 0; i < count; i++) if (!seen[i] && both[i].length) { const n = walk(i, both, seen, ++mark); if (n > size) { size = n; best = mark } }
  let good = null, most = 0
  for (let i = 0, tries = 0; i < count && tries < 12; i += 1 + Math.floor(count / 997)) {
    if (seen[i] !== best) continue
    tries++
    const f = new Uint8Array(count), b = new Uint8Array(count)
    walk(i, out, f, 1); walk(i, into, b, 1)
    let n = 0
    for (let k = 0; k < count; k++) n += f[k] & b[k]
    if (n > most) { most = n; good = k => f[k] & b[k] }
  }
  let cut = 0
  for (const e of edges) if (e.flags & (forward | backward) && !(good(e.a) && good(e.b))) { e.flags &= ~(forward | backward); cut++ }
  return cut
}
function roadFiles(ways, bans, lights, blocks) {
  const used = new Map(), roads = []
  for (const w of ways) { const r = rules(w.t); if (r && w.n.length > 1) { roads.push([w, r]); w.n.forEach((n, i) => used.set(n, (used.get(n) ?? 0) + (i && i < w.n.length - 1 ? 1 : 2))) } }
  const ids = new Map(), edges = [], id = n => { if (!ids.has(n)) ids.set(n, ids.size); return ids.get(n) }
  for (const [w, r] of roads) {
    let from = 0
    for (let i = 1; i < w.n.length; i++) {
      // A closed loop needs a second junction, so cut it in the middle too
      if (i < w.n.length - 1 && used.get(w.n[i]) < 2 && !blocks.has(w.n[i]) && !(w.n[from] === w.n[w.n.length - 1] && i === Math.floor(w.n.length / 2))) continue
      const pts = w.g.slice(from, i + 1).map(([a, b]) => [five(a), five(b)])
      // Lights are often mapped just before the junction, so look along the last stretch
      const lit = [[from, 1], [i, -1]].map(([k, s]) => { let m = 0; for (let j = k; j >= from && j <= i && m < 25; j += s) { if (lights.has(w.n[j])) return true; if (j + s >= from && j + s <= i) m += dist(w.g[j], w.g[j + s]) } return false })
      edges.push({ a: id(w.n[from]), b: id(w.n[i]), way: w.id, block: [w.n[from], w.n[i]].some(n => blocks.has(n) && used.get(n) < 2), kind: r.kind | (lit[0] ? K.lightA : 0) | (lit[1] ? K.lightB : 0), flags: r.flags, name: r.name, pts: simplify(pts) })
      from = i
    }
  }
  for (const e of edges) if (e.block) e.flags &= ~(F.carF | F.carB)
  const islands = [[F.carF, F.carB], [F.twoF, F.twoB], [F.foot, F.foot]].map(([f, b]) => dropIslands(edges, ids.size, f, b))
  // Main roads go in one file for the whole city, the rest in small squares
  const groups = new Map([['main', []]])
  for (const e of edges) {
    if (!(e.flags & (F.carF | F.carB | F.twoF | F.twoB | F.foot))) continue
    const key = (e.kind & K.mask) < MAIN ? 'main' : `${Math.floor(e.pts[0][0] / 1e5 / TILE + 1e-9)}_${Math.floor(e.pts[0][1] / 1e5 / TILE + 1e-9)}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(e)
  }
  // Number junctions and roads so that neighbours get close numbers, which take less space
  const order = new Map(), num = n => { if (!order.has(n)) order.set(n, order.size); return order.get(n) }
  let next = 0
  for (const list of groups.values()) {
    list.sort((p, q) => p.pts[0][0] >> 8 === q.pts[0][0] >> 8 ? p.pts[0][1] - q.pts[0][1] : p.pts[0][0] - q.pts[0][0])
    for (const e of list) { e.a = num(e.a); e.b = num(e.b); e.id = next++ }
  }
  const byWay = new Map(), at = new Map()
  for (const list of groups.values()) for (const e of list) { byWay.set(e.way, [...(byWay.get(e.way) ?? []), e]); for (const n of new Set([e.a, e.b])) at.set(n, [...(at.get(n) ?? []), e]) }
  const banned = new Map([...groups.keys()].map(k => [k, []])), home = new Map([...groups].flatMap(([k, l]) => l.map(e => [e.id, k])))
  let banCount = 0
  for (const [f, via, to, kind] of bans) {
    const n = order.get(ids.get(via)), touch = w => (byWay.get(w) ?? []).filter(e => e.a === n || e.b === n)
    if (n === undefined) continue
    const goals = new Set(to.flatMap(touch))
    if (!goals.size) continue
    for (const e of touch(f)) for (const o of kind.startsWith('only_') ? (at.get(n) ?? []).filter(x => !goals.has(x) && x !== e) : kind.startsWith('no_') ? [...goals].filter(x => x !== e) : []) { banned.get(home.get(e.id)).push([e.id, n, o.id]); banCount++ }
  }
  const files = new Map()
  for (const [k, list] of groups) files.set(k, zip(pack(list[0]?.id ?? 0, list.map(e => ({ ...e, a: e.a, b: e.b })), banned.get(k))))
  return { files, nodes: order.size, roads: next, banCount, islands }
}

// ---- Search ----
const SORT = Object.fromEntries(SORTS.map(([n], i) => [n, i]))
function sortOf(t) {
  if (/^(suburb|neighbourhood|quarter|village|town|hamlet|locality|city_block|residential)$/.test(t.place ?? '')) return 'Area'
  if (t.place && !/^(square|city)$/.test(t.place)) return null
  if (/^(water|beach|peak|hill|bay)$/.test(t.natural ?? '')) return 'Landmark'
  if (t.aeroway) return /^(aerodrome|terminal)$/.test(t.aeroway) ? 'Airport' : null
  if (/^(station|halt)$/.test(t.railway ?? '') || t.public_transport === 'station' || t.amenity === 'bus_station') return 'Station'
  if (t.highway === 'bus_stop' || t.public_transport) return 'Bus stop'
  if (t.railway || t.landuse === 'railway') return null
  if (t.shop === 'mall') return 'Mall'
  const a = t.amenity ?? ''
  if (a === 'hospital') return 'Hospital'
  if (/^(college|university)$/.test(a)) return 'College'
  if (/^(school|kindergarten)$/.test(a)) return 'School'
  if (/^(clinic|doctors|dentist)$/.test(a) || t.healthcare) return a === 'pharmacy' ? 'Pharmacy' : 'Clinic'
  if (a === 'pharmacy' || t.shop === 'chemist') return 'Pharmacy'
  if (a === 'fuel') return 'Fuel'
  if (/^(police|fire_station)$/.test(a)) return 'Police or fire'
  if (/^(restaurant|cafe|fast_food|ice_cream|food_court|bar|pub)$/.test(a)) return 'Food'
  if (a === 'place_of_worship') return 'Place of worship'
  if (/^(bank|atm)$/.test(a)) return 'Bank or ATM'
  if (/^(cinema|theatre|library|marketplace|community_centre|townhall|courthouse|conference_centre|events_venue)$/.test(a) || /^(attraction|museum|zoo|gallery|theme_park|viewpoint)$/.test(t.tourism ?? '') || t.historic || t.place === 'square') return 'Landmark'
  if (/^(hotel|hostel|guest_house|motel|apartment)$/.test(t.tourism ?? '')) return 'Hotel'
  if (t.shop) return 'Shop'
  if (/^(park|garden|stadium|sports_centre|playground|pitch|fitness_centre|nature_reserve)$/.test(t.leisure ?? '')) return 'Park'
  if (t.landuse === 'residential' || /^(apartments|residential|dormitory)$/.test(t.building ?? '')) return 'Apartments'
  if (t.office || /^(commercial|industrial)$/.test(t.landuse ?? '') || /^(office|commercial)$/.test(t.building ?? '')) return 'Office'
  if (t.building) return 'Building'
  return a || t.tourism || t.leisure || t.man_made || t.landuse ? 'Place' : null
}
const clean = s => s.replace(/[\t\n|]+/g, ' ').trim().slice(0, 70)
function findFile(els, ways) {
  const list = []
  // Suburbs are the names people know, so they reach further than a colony or block does
  const REACH = { suburb: 0.55, town: 0.7, village: 0.8, quarter: 0.8, neighbourhood: 1 }
  const add = (t, sort, at) => {
    const latin = [t['name:en'], t.name, t.int_name, t.brand].find(n => n && /[a-z0-9]/i.test(n)), name = clean(latin ?? t.name ?? '')
    if (!name || !words(name).length) return
    const also = [...new Set([t.name, t['name:en'], t.alt_name, t.short_name, t.old_name, t.official_name, t.loc_name, t.brand, t.ref && sort === 'Road' ? t.ref : ''].filter(Boolean).flatMap(n => n.split(';')).map(clean))].filter(n => n && n.toLowerCase() !== name.toLowerCase()).slice(0, 5)
    list.push({ name, sort: SORT[sort], at, also, reach: /^[a-z]/.test(name) ? Infinity : REACH[t.place] ?? 1.7 })
  }
  for (const e of els) { const sort = sortOf(e.tags); if (sort && e.tags.disused !== 'yes') add(e.tags, sort, [e.lat, e.lon]) }
  // A road is many pieces with one name. Keep one point for each run of it.
  const roads = new Map()
  for (const w of ways) if ((w.t.name ?? w.t['name:en']) && !/^(steps|footway)$/.test(w.t.highway)) { const k = w.t['name:en'] ?? w.t.name; if (!roads.has(k)) roads.set(k, []); roads.get(k).push(w) }
  for (const group of roads.values()) {
    const clusters = []
    for (const w of group) {
      const p = w.g[w.g.length >> 1], c = clusters.find(c => c.some(q => dist(p, q.p) < 1200))
      if (c) c.push({ p, w }); else clusters.push([{ p, w }])
    }
    for (const c of clusters) {
      const mid = [c.reduce((s, q) => s + q.p[0], 0) / c.length, c.reduce((s, q) => s + q.p[1], 0) / c.length]
      const at = c.reduce((m, q) => dist(q.p, mid) < dist(m.p, mid) ? q : m)
      add(at.w.t, 'Road', at.p)
    }
  }
  // The same place is often mapped as a point and a building, or a stop on each side of the road
  const kept = new Map()
  for (const e of list.sort((a, b) => SORTS[b.sort][1] - SORTS[a.sort][1])) {
    const k = words(e.name).join(' '), l = kept.get(k) ?? []
    if (l.some(o => dist(o.at, e.at) < (e.sort === SORT['Bus stop'] ? 400 : e.sort === 0 ? 3000 : 200))) continue
    l.push(e); kept.set(k, l)
  }
  const all = [...kept.values()].flat(), areas = all.filter(e => e.sort === 0), names = [...new Set(areas.map(a => a.name))], at = new Map(names.map((n, i) => [n, i]))
  const grid = new Map()
  for (const a of areas) { const k = `${Math.floor(a.at[0] / 0.03)}_${Math.floor(a.at[1] / 0.03)}`; grid.set(k, [...(grid.get(k) ?? []), a]) }
  const areaOf = e => {
    let best = -1, d = 3000
    const y = Math.floor(e.at[0] / 0.03), x = Math.floor(e.at[1] / 0.03)
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const a of grid.get(`${y + i}_${x + j}`) ?? []) { const m = dist(a.at, e.at) * a.reach; if (m < d && e.sort !== 0) { d = m; best = at.get(a.name) } }
    return best
  }
  all.sort((a, b) => a.sort - b.sort || Math.floor(a.at[0] * 50) - Math.floor(b.at[0] * 50) || a.at[1] - b.at[1])
  let y = 0, x = 0
  const lines = all.map(e => { const la = five(e.at[0]), lo = five(e.at[1]), s = [e.name, e.sort, areaOf(e), la - y, lo - x, ...(e.also.length ? [e.also.join('|')] : [])].join('\t'); y = la; x = lo; return s })
  return { file: zip([names.join('\t'), ...lines].join('\n')), count: all.length }
}

async function build(city) {
  const { els, ways, bans } = JSON.parse(await readFile(join(resolve(source), `${city.id}.json`)))
  const { cells, counts } = placeCells(els, city)
  const lights = new Set(els.filter(e => e.tags.highway === 'traffic_signals').map(e => e.id))
  const blocks = new Set(els.filter(e => e.type === 'node' && e.tags.barrier).map(e => e.id))
  const net = roadFiles(ways, bans, lights, blocks), find = findFile(els, ways)
  const dir = new URL(`public/data/${city.id}/`, root)
  await mkdir(dir, { recursive: true })
  for (const f of await readdir(dir)) if (/\.json$/.test(f) || /^[0-9a-f]{10}$/.test(f)) await rm(new URL(f, dir), { recursive: true })
  const hash = createHash('sha256'), bins = [...net.files, ['find', find.file]]
  for (const [k, v] of bins) hash.update(k).update(v)
  const stamp = hash.digest('hex').slice(0, 10)
  await mkdir(new URL(`${stamp}/`, dir))
  let bytes = 0
  const save = (f, d) => writeFile(new URL(f, dir), d)
  for (const [k, v] of cells) await save(`${k}.json`, JSON.stringify(v))
  for (const [k, v] of bins) { await save(`${stamp}/${k}.bin`, v); bytes += v.length }
  const tiles = [...net.files.keys()].filter(k => k !== 'main')
  await save('index.json', JSON.stringify({ version: 3, built: new Date().toISOString().slice(0, 10), stamp, cells: [...cells.keys()], tiles, nodes: net.nodes, counts }))
  const kb = n => `${Math.round(n / 1024)} KB`, sizes = tiles.map(t => net.files.get(t).length).sort((a, b) => a - b)
  console.log(`${city.id}: ${net.roads} roads, ${net.banCount} banned turns, ${lights.size} lights, islands ${net.islands}; main ${kb(net.files.get('main').length)}, ${tiles.length} squares, typical ${kb(sizes[sizes.length >> 1] ?? 0)}, largest ${kb(sizes.at(-1) ?? 0)}; ${find.count} names ${kb(find.file.length)}; total ${kb(bytes)}`)
}
for (const c of cities) if (!wanted.length || wanted.includes(c.id)) await build(c)
