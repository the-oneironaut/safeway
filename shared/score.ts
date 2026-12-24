import { dist, resample, shareOn } from './geo.ts'
import { openness, type Openness } from './hours.ts'
import type { LL, Mode, Place, Report, Route } from './types.ts'

/** Points available per factor. Walking ignores main roads and cares more about company and gaps. */
export const WEIGHTS = {
  car: { open: 25, help: 15, main: 15, transit: 10, gaps: 15, turns: 10, cameras: 10 },
  two: { open: 25, help: 15, main: 12, transit: 8, gaps: 20, turns: 10, cameras: 10 },
  walk: { open: 25, help: 20, main: 0, transit: 10, gaps: 30, turns: 5, cameras: 10 },
} satisfies Record<Mode, Record<string, number>>
export type Factor = keyof (typeof WEIGHTS)['car']
export const FACTOR_LABELS: Record<Factor, string> = {
  open: 'Open places along the way', help: 'Help points close by', main: 'Time on main roads',
  transit: 'Stations nearby', gaps: 'Few quiet stretches', turns: 'Simple route, fewer turns',
  cameras: 'Mapped CCTV cameras',
}

const STEP = 50
const NEAR = { car: 120, two: 100, walk: 70 }   // a place counts as "on the route" within this
const HELP_NEAR = 250
const TRANSIT_NEAR = 400
const QUIET_AFTER = { car: 800, two: 600, walk: 300 } // shorter lulls are not worth flagging
const LONG_GAP = { car: 3000, two: 2200, walk: 1000 } // a gap this long scores zero
const WORTH: Record<Openness, number> = { open: 1, usual: 0.5, closed: 0 }
export const HELP = new Set(['pharmacy', 'hospital', 'fuel', 'emergency', 'transit', 'hotel'])

export interface PassedPlace { place: Place; m: number; off: number; time: number; state: Openness }
export interface Stretch { from: number; to: number }
export interface Analysis {
  score: number
  parts: { factor: Factor; got: number; max: number }[]
  penalty: number
  places: PassedPlace[]
  openCount: number
  usualCount: number
  helpCount: number
  cameraCount: number
  longestQuiet: number
  quiet: Stretch[]
  /** 0-1 activity for each slice of the route, for drawing the light strip */
  strip: number[]
  reports: Report[]
  /** true when the map has so little here that the score says more about the map than the street */
  thin: boolean
}

const saturate = (x: number, k: number) => 1 - Math.exp(-x / k)

/** Buckets points into ~1 km squares so each one is only compared with nearby samples */
function grid<T extends { at: LL }>(items: T[]) {
  const g = new Map<string, T[]>()
  for (const it of items) {
    const k = `${Math.floor(it.at[0] * 100)}_${Math.floor(it.at[1] * 100)}`
    const list = g.get(k)
    if (list) list.push(it); else g.set(k, [it])
  }
  return (p: LL) => {
    const y = Math.floor(p[0] * 100), x = Math.floor(p[1] * 100), out: T[] = []
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) out.push(...(g.get(`${y + i}_${x + j}`) ?? []))
    return out
  }
}

export interface Surroundings { places: Place[]; cameras: LL[]; roads: LL[][] }

export function analyse(route: Route, mode: Mode, depart: number, { places, cameras, roads }: Surroundings, reports: Report[] = []): Analysis {
  const samples = resample(route.shape, STEP)
  const total = samples[samples.length - 1].m || 1, km = total / 1000
  const near = grid(samples)
  const nearest = (p: LL) => {
    let off = Infinity, m = 0
    for (const s of near(p)) { const d = dist(p, s.at); if (d < off) { off = d; m = s.m } }
    return { off, m }
  }

  const passed: PassedPlace[] = []
  for (const place of places) {
    const { off, m } = nearest(place.at)
    const reach = place.cat === 'transit' ? TRANSIT_NEAR : HELP.has(place.cat) ? HELP_NEAR : NEAR[mode]
    if (off > reach) continue
    const time = depart + (m / total) * route.seconds * 1000
    passed.push({ place, m, off, time, state: openness(place.cat, place.hours, time) })
  }
  passed.sort((a, b) => a.m - b.m)

  const beside = passed.filter(p => p.off <= NEAR[mode])
  const sum = (list: PassedPlace[]) => list.reduce((s, p) => s + WORTH[p.state], 0)
  const help = passed.filter(p => HELP.has(p.place.cat) && p.state !== 'closed')

  // Activity at each sample: open places within 150 m along the route
  const live = beside.filter(p => p.state !== 'closed')
  const activity = samples.map(s => {
    let a = 0
    for (const p of live) if (Math.abs(p.m - s.m) <= 150) a += WORTH[p.state]
    return a
  })
  const quiet: Stretch[] = []
  let start = -1
  activity.forEach((a, i) => {
    if (a < 1 && start < 0) start = i
    if (start >= 0 && (a >= 1 || i === activity.length - 1)) {
      const from = samples[start].m, to = samples[i].m
      if (to > from) quiet.push({ from, to })
      start = -1
    }
  })
  const longestQuiet = quiet.reduce((m, q) => Math.max(m, q.to - q.from), 0)
  const quietShare = quiet.reduce((s, q) => s + q.to - q.from, 0) / total

  const camM = cameras.map(nearest).filter(c => c.off <= NEAR[mode]).map(c => c.m)
  const sections = Math.max(1, Math.ceil(total / 500))
  const camSpread = new Set(camM.map(m => Math.min(sections - 1, Math.floor(m / 500)))).size / sections

  // Origin and destination are not turns
  const turns = Math.max(0, route.steps.length - 2)
  const raw: Record<Factor, number> = {
    open: saturate(sum(beside) / km, mode === 'walk' ? 10 : 7),
    help: saturate(sum(help) / km, mode === 'walk' ? 1.5 : 1),
    main: WEIGHTS[mode].main ? shareOn(route.shape, roads) : 0,
    transit: saturate(sum(help.filter(p => p.place.cat === 'transit')), 1),
    gaps: 0.6 * (1 - Math.min(1, longestQuiet / LONG_GAP[mode])) + 0.4 * (1 - quietShare),
    turns: 1 - Math.min(1, turns / km / (mode === 'walk' ? 10 : 4)),
    cameras: 0.6 * saturate(camM.length / km, 1.5) + 0.4 * camSpread,
  }
  const parts = (Object.keys(raw) as Factor[]).filter(f => WEIGHTS[mode][f] > 0)
    .map(factor => ({ factor, max: WEIGHTS[mode][factor], got: Math.round(raw[factor] * WEIGHTS[mode][factor] * 10) / 10 }))

  const hit = reports.filter(r => nearest(r.at).off <= 150)
  const penalty = Math.min(20, hit.reduce((s, r) => s + (r.kind === 'harassment' || r.kind === 'followed' ? 6 : 4), 0))

  const n = Math.max(12, Math.min(48, Math.round(total / 150)))
  const strip = Array.from({ length: n }, (_, i) => {
    const a = activity.slice(Math.floor((i / n) * activity.length), Math.max(Math.floor(((i + 1) / n) * activity.length), Math.floor((i / n) * activity.length) + 1))
    return saturate(a.reduce((s, x) => s + x, 0) / a.length, 3)
  })

  return {
    score: Math.max(0, Math.round(parts.reduce((s, p) => s + p.got, 0) - penalty)),
    parts, penalty, places: passed,
    openCount: beside.filter(p => p.state === 'open').length,
    usualCount: beside.filter(p => p.state === 'usual').length,
    helpCount: help.length,
    cameraCount: camM.length,
    longestQuiet, quiet: quiet.filter(q => q.to - q.from >= QUIET_AFTER[mode]),
    strip, reports: hit,
    // Counts every mapped place, open or not: few of them means few mappers, not few shops
    thin: beside.length / km < 3,
  }
}

/**
 * Busy spots between two points that are worth steering a route through.
 * Routing engines only optimise for time, so their alternatives can all miss a lively road.
 */
export function busySpots(from: LL, to: LL, time: number, places: Place[], max = 2): LL[] {
  const direct = dist(from, to)
  if (direct < 600) return []
  const cells = new Map<string, { w: number; at: LL }>()
  for (const p of places) {
    const d1 = dist(from, p.at), d2 = dist(p.at, to)
    if (d1 + d2 > direct * 1.3 || Math.min(d1, d2) < direct * 0.2) continue
    const w = WORTH[openness(p.cat, p.hours, time)] * (HELP.has(p.cat) ? 1.5 : 1)
    if (!w) continue
    const k = `${Math.round(p.at[0] / 0.004)}_${Math.round(p.at[1] / 0.004)}`, c = cells.get(k)
    // Keep a real place as the anchor, so the via point sits beside a street
    if (c) { c.w += w } else cells.set(k, { w, at: p.at })
  }
  const out: LL[] = []
  for (const c of [...cells.values()].sort((a, b) => b.w - a.w)) {
    if (c.w < 4 || out.length >= max) break
    if (out.every(o => dist(o, c.at) > direct * 0.25)) out.push(c.at)
  }
  return out
}
