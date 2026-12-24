import cities from '../shared/cities.json'
import { decode, dist, doublesBack, overlap } from '../shared/geo.ts'
import { analyse, busySpots, type Analysis, type Surroundings } from '../shared/score.ts'
import { trafficFactor } from '../shared/traffic.ts'
import { CATEGORIES, type Hours, type LL, type Mode, type Place, type Report, type Route } from '../shared/types.ts'
import { api } from './api.ts'
import { CAT } from './util.ts'

export interface City { id: string; name: string; state: string; bbox: number[] }
// Cities marked "soon" have no finished data yet
export const CITIES = (cities as (City & { soon?: boolean })[]).filter(c => !c.soon)
export const cityAt = (p: LL) => CITIES.find(c => p[0] >= c.bbox[0] && p[0] <= c.bbox[2] && p[1] >= c.bbox[1] && p[1] <= c.bbox[3])
export const cityById = (id: string) => CITIES.find(c => c.id === id) ?? CITIES[0]
export const centre = (c: City): LL => c.id === 'bengaluru' ? [12.9756, 77.6068] : [(c.bbox[0] + c.bbox[2]) / 2, (c.bbox[1] + c.bbox[3]) / 2]

const CELL = 0.05
interface Cell { p: [number, number, number, string, Hours?][]; c: LL[]; r: string[] }
const cache = new Map<string, Promise<unknown>>()
function load<T>(path: string): Promise<T> {
  if (!cache.has(path)) {
    const p = fetch(path).then(r => { if (!r.ok) throw new Error('Map data did not load. Check your connection and try again.'); return r.json() })
    p.catch(() => cache.delete(path))
    cache.set(path, p)
  }
  return cache.get(path) as Promise<T>
}

/** Places, cameras and main roads inside [south, west, north, east] */
export async function placesIn(city: City, [s, w, n, e]: number[]): Promise<Surroundings> {
  const index = await load<{ cells: string[] }>(`/data/${city.id}/index.json`)
  const f = (x: number) => Math.floor(x / CELL + 1e-9)
  const keys = index.cells.filter(k => { const [y, x] = k.split('_').map(Number); return y >= f(s) && y <= f(n) && x >= f(w) && x <= f(e) })
  const cells = await Promise.all(keys.map(k => load<Cell>(`/data/${city.id}/${k}.json`)))
  return {
    places: cells.flatMap(c => c.p.map(([la, lo, cat, name, hours]): Place => ({ at: [la / 1e5, lo / 1e5], cat: CATEGORIES[cat], name, hours: hours ?? 0 }))),
    cameras: cells.flatMap(c => c.c.map(([la, lo]): LL => [la / 1e5, lo / 1e5])),
    roads: cells.flatMap(c => c.r.map(r => decode(r, 5))),
  }
}

/** Finds named shops, stations, hospitals and so on in the city data, with no search service involved */
export async function searchCity(city: City, q: string): Promise<{ name: string; area: string; at: LL }[]> {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), mid = centre(city), seen = new Set<string>()
  const { places } = await placesIn(city, city.bbox)
  return places.filter(p => { const n = p.name.toLowerCase(); return n && words.every(w => n.includes(w)) })
    .map(p => ({ p, rank: (p.name.toLowerCase().startsWith(words[0]) ? 0 : 1) + (p.cat === 'transit' ? -1 : 0) + dist(p.at, mid) / 100_000 }))
    .sort((a, b) => a.rank - b.rank).filter(({ p }) => !seen.has(p.name) && seen.add(p.name)).slice(0, 7)
    .map(({ p }) => ({ name: p.name, area: `${CAT[p.cat].label}, ${city.name}`, at: p.at }))
}

export interface Option { id: string; route: Route; a: Analysis; fastest: boolean; best: boolean; extraMin: number }
export interface Plan { options: Option[]; depart: number; reportsLoaded: boolean }

/** A higher score only earns the recommendation if it is a real difference */
export const CLEAR_LEAD = 4

export async function compare(from: LL, to: LL, mode: Mode, depart: number, extra: number): Promise<Plan> {
  const city = cityAt(from)
  if (!city || !cityAt(to)) throw new Error(`Safeway covers ${CITIES.length} cities so far. Choose a start and destination inside one of them.`)
  if (cityAt(to) !== city) throw new Error('Choose a start and destination in the same city.')
  const pad = Math.max(0.015, dist(from, to) / 111_000 * 0.35)
  const box = [Math.min(from[0], to[0]) - pad, Math.min(from[1], to[1]) - pad, Math.max(from[0], to[0]) + pad, Math.max(from[1], to[1]) + pad]
  let reportsLoaded = true
  const [area, reports, direct] = await Promise.all([
    placesIn(city, box),
    api.reports(box).catch((): Report[] => { reportsLoaded = false; return [] }),
    api.routes(from, to, mode),
  ])
  if (!direct.length) throw new Error('No route found between those places. Try a nearby landmark or another way of travelling.')
  const detours = await Promise.all(busySpots(from, to, depart, area.places).map(v => api.routes(from, to, mode, v).catch(() => [])))

  const factor = trafficFactor(mode, depart), found: Route[] = []
  const quick = Math.min(...direct.map(r => r.seconds))
  for (const [i, r] of [...direct, ...detours.flat()].entries()) {
    if ((r.seconds - quick) * factor > extra * 60) continue
    if (i >= direct.length && doublesBack(r.shape) > 0.06) continue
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
