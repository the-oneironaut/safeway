import cities from '../shared/cities.json'
import { dist, overlap } from '../shared/geo.ts'
import { analyse, WORTH, type Analysis, type Surroundings } from '../shared/score.ts'
import { openness } from '../shared/hours.ts'
import { trafficFactor } from '../shared/traffic.ts'
import { CATEGORIES, type Hours, type LL, type Mode, type Place, type Report, type Route } from '../shared/types.ts'
import { api } from './api.ts'
import { geo } from './geo.ts'

export interface City { id: string; name: string; state: string; bbox: number[]; /** How freely traffic moves here compared with Bengaluru */ pace?: number }
// Cities marked "soon" have no finished data yet
export const CITIES = (cities as (City & { soon?: boolean })[]).filter(c => !c.soon)
export const cityAt = (p: LL) => CITIES.find(c => p[0] >= c.bbox[0] && p[0] <= c.bbox[2] && p[1] >= c.bbox[1] && p[1] <= c.bbox[3])
export const cityById = (id: string) => CITIES.find(c => c.id === id) ?? CITIES[0]
export const centre = (c: City): LL => c.id === 'bengaluru' ? [12.9756, 77.6068] : [(c.bbox[0] + c.bbox[2]) / 2, (c.bbox[1] + c.bbox[3]) / 2]

const CELL = 0.05
interface Cell { p: [number, number, number, string, Hours?][]; c: LL[] }
const cache = new Map<string, Promise<unknown>>()
function load<T>(path: string): Promise<T> {
  if (!cache.has(path)) {
    const p = fetch(path).then(r => { if (!r.ok) throw new Error('Map data did not load. Check your connection and try again.'); return r.json() })
    p.catch(() => cache.delete(path))
    cache.set(path, p)
  }
  return cache.get(path) as Promise<T>
}

/** Places and cameras inside [south, west, north, east] */
export async function placesIn(city: City, [s, w, n, e]: number[]): Promise<Surroundings> {
  const index = await load<{ cells: string[] }>(`/data/${city.id}/index.json`)
  const f = (x: number) => Math.floor(x / CELL + 1e-9)
  const keys = index.cells.filter(k => { const [y, x] = k.split('_').map(Number); return y >= f(s) && y <= f(n) && x >= f(w) && x <= f(e) })
  const cells = await Promise.all(keys.map(k => load<Cell>(`/data/${city.id}/${k}.json`)))
  return {
    places: cells.flatMap(c => c.p.map(([la, lo, cat, name, hours]): Place => ({ at: [la / 1e5, lo / 1e5], cat: CATEGORIES[cat], name, hours: hours ?? 0 }))),
    cameras: cells.flatMap(c => c.c.map(([la, lo]): LL => [la / 1e5, lo / 1e5])),
  }
}

export interface Option { id: string; route: Route; a: Analysis; fastest: boolean; best: boolean; extraMin: number }
export interface Plan { options: Option[]; depart: number; reportsLoaded: boolean }

/** A higher score only earns the recommendation if it is a real difference */
export const CLEAR_LEAD = 4

export async function compare(from: LL, to: LL, mode: Mode, depart: number, extra: number): Promise<Plan> {
  const city = cityAt(from)
  if (!city || !cityAt(to)) throw new Error(`Safeway covers ${CITIES.length} cities so far. Choose a start and destination inside one of them.`)
  if (cityAt(to) !== city) throw new Error('Choose a start and destination in the same city.')
  const far = dist(from, to)
  if (far < 50) throw new Error('Those two places are almost the same spot.')
  if (mode === 'walk' && far > 15_000) throw new Error('That is too far to walk. Try a cab or two-wheeler.')
  const pad = Math.max(0.015, far / 111_000 * 0.35)
  const box = [Math.min(from[0], to[0]) - pad, Math.min(from[1], to[1]) - pad, Math.max(from[0], to[0]) + pad, Math.max(from[1], to[1]) + pad]
  let reportsLoaded = true
  const [area, reports] = await Promise.all([
    placesIn(city, box),
    api.reports(box).catch((): Report[] => { reportsLoaded = false; return [] }),
  ])
  // Judged halfway through a typical trip. The score then checks each place at the minute you'd pass it.
  const midway = depart + far / (mode === 'walk' ? 1.3 : 6) / 2 * 1000
  const lively = area.places.map(p => ({ at: p.at, worth: WORTH[openness(p.cat, p.hours, midway)] })).filter(p => p.worth)
  const routes = await geo.routes(city, from, to, mode, { places: lively, avoid: reports.map(r => r.at) })
  api.tally('search', city.id)
  if (!routes.length) throw new Error('No route found between those places. Try a nearby landmark or another way of travelling.')

  const factor = trafficFactor(mode, depart) / (mode === 'walk' ? 1 : city.pace ?? 1), found: Route[] = []
  const quick = Math.min(...routes.map(r => r.seconds))
  for (const r of routes) {
    if ((r.seconds - quick) * factor > extra * 60) continue
    if (found.some(f => overlap(r.shape, f.shape) > 0.88 && overlap(f.shape, r.shape) > 0.88)) continue
    found.push({ ...r, seconds: r.seconds * factor })
  }
  found.sort((a, b) => a.seconds - b.seconds)
  const all = found.map((route, i) => ({ route, a: analyse(route, mode, depart, area, reports), fastest: i === 0 }))
  const top = all.reduce((m, o) => (o.a.score > m.a.score ? o : m))
  const best = top.a.score - all[0].a.score >= CLEAR_LEAD ? top : all[0]
  const options = all.filter(o => o === best || o.fastest)
    .concat(all.filter(o => o !== best && !o.fastest).sort((a, b) => b.a.score - a.a.score))
    .slice(0, 3)
    .sort((a, b) => Number(b === best) - Number(a === best) || b.a.score - a.a.score)
    .map((o, i) => ({ ...o, id: String(i), best: o === best, extraMin: Math.round((o.route.seconds - all[0].route.seconds) / 60) }))
  return { options, depart, reportsLoaded }
}
