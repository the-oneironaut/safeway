// Builds public/data/<city>/<cell>.json from OpenStreetMap (ODbL).
// Usage: npm run data            all cities
//        npm run data -- pune    selected cities
//        npm run data -- --missing   only cities without current data
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import OH from 'opening_hours'

const ENDPOINT = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter'
const CELL = 0.05
const root = new URL('..', import.meta.url)
const cities = JSON.parse(await readFile(new URL('shared/cities.json', root)))
const args = process.argv.slice(2), missing = args.includes('--missing'), wanted = args.filter(a => a !== '--missing')
const current = async id => { try { return JSON.parse(await readFile(new URL(`public/data/${id}/index.json`, root))).version === 2 } catch { return false } }
const sleep = ms => new Promise(r => setTimeout(r, ms))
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

/** Google polyline encoding, 5 decimals */
function encode(pts) {
  let out = '', py = 0, px = 0
  const num = v => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 32) { out += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5 } out += String.fromCharCode(v + 63) }
  for (const [a, b] of pts) { const y = Math.round(a * 1e5), x = Math.round(b * 1e5); num(y - py); num(x - px); py = y; px = x }
  return out
}

async function overpass(query) {
  for (let i = 0; i < 9; i++) {
    try {
      const r = await fetch(ENDPOINT, { method: 'POST', body: new URLSearchParams({ data: query }), headers: { 'user-agent': 'safeway-data-build/0.1' }, signal: AbortSignal.timeout(150_000) })
      if (r.ok) { const j = await r.json(); if (!j.remark) return j.elements }
      console.log(`  retry (${r.status})`)
    } catch (e) { console.log(`  retry (${e.message})`) }
    await sleep(5000 * (i + 1))
  }
  throw new Error('Overpass unavailable')
}

async function build(city) {
  const b = city.bbox.join(',')
  const els = await overpass(`[out:json][timeout:120][bbox:${b}];(
nwr[amenity~"^(pharmacy|hospital|clinic|doctors|fuel|police|fire_station|bus_station|restaurant|cafe|fast_food|ice_cream|food_court)$"];
nwr[shop];nwr[tourism=hotel];nwr[railway=station];nwr[man_made=surveillance];);out tags center qt;
way[highway~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"];out skel geom qt;`)
  const cells = new Map(), counts = { cameras: 0, hours: 0 }
  const cellAt = (lat, lon) => {
    const key = `${Math.floor(lat / CELL + 1e-9)}_${Math.floor(lon / CELL + 1e-9)}`
    if (!cells.has(key)) cells.set(key, { p: [], c: [], r: [] })
    return cells.get(key)
  }
  for (const e of els) {
    if (e.geometry) {
      // Main road: cut where it crosses into another cell
      let run = [], cell = null
      for (const g of e.geometry) {
        if (!g) continue
        const next = cellAt(g.lat, g.lon)
        run.push([g.lat, g.lon])
        if (cell && next !== cell) { cell.r.push(encode(run)); run = [[g.lat, g.lon]] }
        cell = next
      }
      if (run.length > 1) cell.r.push(encode(run))
      continue
    }
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon, t = e.tags ?? {}
    if (lat == null || (t.disused === 'yes') || (t.abandoned === 'yes')) continue
    const cell = cellAt(lat, lon), la = Math.round(lat * 1e5), lo = Math.round(lon * 1e5)
    if (t.man_made === 'surveillance') { cell.c.push([la, lo]); counts.cameras++; continue }
    const cat = category(t, e.type === 'node')
    if (!cat) continue
    const h = hours(t.opening_hours, city.state)
    const name = (t['name:en'] ?? t.name ?? t.brand ?? '').slice(0, 60)
    cell.p.push(h ? [la, lo, CATS.indexOf(cat), name, h] : [la, lo, CATS.indexOf(cat), name])
    counts[cat] = (counts[cat] ?? 0) + 1
    if (h) counts.hours++
  }
  const dir = new URL(`public/data/${city.id}/`, root)
  await mkdir(dir, { recursive: true })
  for (const f of await readdir(dir)) if (f.endsWith('.json')) await rm(new URL(f, dir))
  for (const [k, v] of cells) await writeFile(new URL(`${k}.json`, dir), JSON.stringify(v))
  await writeFile(new URL('index.json', dir), JSON.stringify({ version: 2, built: new Date().toISOString().slice(0, 10), cells: [...cells.keys()], counts }))
  console.log(city.id, cells.size, 'cells', JSON.stringify(counts))
}

const queue = [], failed = []
for (const c of cities) if ((!wanted.length || wanted.includes(c.id)) && !(missing && await current(c.id))) queue.push(c)
// Overpass allows two concurrent queries per client
await Promise.all([0, 1].map(async () => {
  for (let c; (c = queue.shift());) await build(c).catch(e => { failed.push(c.id); console.error(c.id, e.message) })
}))
if (failed.length) { console.error('Failed:', failed.join(', ')); process.exitCode = 1 }
