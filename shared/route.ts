import { F, Graph, K, KINDS, MAIN } from './graph.ts'
import { dist, measure } from './geo.ts'
import type { LL, Mode, Route, Step } from './types.ts'

/**
 * Typical speeds in km/h by kind of road, including the friction of Indian city streets. Set so that times
 * match Valhalla's, which the late alerts were first tested with. Rush hour is allowed for separately.
 */
const SPEED: Record<Mode, number[]> = {
  car: [50, 27, 21, 18, 15.5, 12, 10, 8, 7, 5, 5, 5, 5],
  two: [33, 24, 20, 18, 16.5, 13, 11, 8, 7, 5, 5, 5, 5],
  walk: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 4.6, 2.5],
}
/** Seconds lost at junctions. India drives on the left, so right turns cross traffic. */
const TURN = { left: 3, right: 8, back: 45, light: 12, walkLight: 10 }

/** What makes a street feel alive or not, for the time of the trip */
export interface Mood { places: { at: LL; worth: number }[]; avoid: LL[] }
const CELL = 50 // units of 0.00001 degrees, about 55 m
const key = (y: number, x: number) => Math.floor(y / CELL) * 1_000_003 + Math.floor(x / CELL)

export class Router {
  private quiet: Float32Array; private heat = new Map<number, number>(); private bad = new Set<number>()
  private cost: Float64Array; private prev: Int32Array; private done: Uint8Array
  private readonly metresPerSecond: number
  private g: Graph; private mode: Mode
  constructor(g: Graph, mode: Mode, mood: Mood) {
    this.g = g; this.mode = mode
    this.quiet = new Float32Array(g.edges).fill(-1)
    this.cost = new Float64Array(g.edges * 2); this.prev = new Int32Array(g.edges * 2); this.done = new Uint8Array(g.edges * 2)
    this.metresPerSecond = Math.max(...SPEED[mode]) / 3.6
    for (const { at, worth } of mood.places) for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) { const k = key(at[0] * 1e5 + i * CELL, at[1] * 1e5 + j * CELL); this.heat.set(k, (this.heat.get(k) ?? 0) + worth) }
    for (const at of mood.avoid) for (let i = -2; i < 3; i++) for (let j = -2; j < 3; j++) this.bad.add(key(at[0] * 1e5 + i * CELL, at[1] * 1e5 + j * CELL))
  }
  usable = (e: number) => this.g.allows(2 * e, this.mode) || this.g.allows(2 * e + 1, this.mode)

  /** 0 for a street full of open places, 1 for an empty one, more where people have reported trouble */
  private quietness(e: number) {
    if (this.quiet[e] >= 0) return this.quiet[e]
    const { g } = this
    let sum = 0, n = 0, reported = false
    for (let i = g.from[e]; i < g.from[e + 1]; i++) {
      const last = i === g.from[e + 1] - 1, span = last ? 0 : g.metres(g.py[i], g.px[i], g.py[i + 1], g.px[i + 1]), cuts = Math.max(1, Math.ceil(span / 60))
      for (let c = 0; c < (last ? 1 : cuts); c++) {
        const t = c / cuts, k = key(g.py[i] + (last ? 0 : (g.py[i + 1] - g.py[i]) * t), g.px[i] + (last ? 0 : (g.px[i + 1] - g.px[i]) * t))
        sum += 1 - Math.exp(-(this.heat.get(k) ?? 0) / 2); n++; reported ||= this.bad.has(k)
      }
    }
    const main = (g.kind[e] & K.mask) < MAIN && this.mode !== 'walk'
    return this.quiet[e] = (1 - sum / n) * (main ? 0.6 : 1) + (g.flags[e] & F.tunnel && this.mode === 'walk' ? 0.8 : 0) + (reported ? 2 : 0)
  }
  private seconds(e: number) {
    const s = SPEED[this.mode][this.g.kind[e] & K.mask]
    return this.g.len[e] / ((this.g.flags[e] & F.link && this.mode !== 'walk' ? s * 0.8 : s) / 3.6)
  }
  /** Seconds spent going from one half-edge to the next, or -1 if that isn't allowed */
  private turn(h: number, n: number) {
    const { g } = this, v = g.end(h), walk = this.mode === 'walk'
    const lit = g.kind[h >> 1] & (h & 1 ? K.lightA : K.lightB) ? 1 : 0
    if (h >> 1 === n >> 1) {
      for (let o = g.head[v]; o >= 0; o = g.next[o]) if (o >> 1 !== h >> 1 && g.allows(o, this.mode)) return -1
      return walk ? 0 : TURN.back
    }
    if (walk) return lit * TURN.walkLight
    if (g.bans.get(h)?.includes(n)) return -1
    let d = g.heading[n] - g.arriving[h]; if (d > 180) d -= 360; if (d < -180) d += 360
    const t = Math.abs(d) < 35 || (g.next[g.head[v]] >= 0 && g.next[g.next[g.head[v]]] < 0) ? 0 : Math.abs(d) > 160 ? TURN.back : d < 0 ? TURN.left : TURN.right
    return t + lit * TURN.light
  }

  /**
   * Quickest way between two points. `calm` adds up to that share of extra time to quiet streets, so
   * 0 is simply the fastest. Roads in `used` cost more, which brings out genuinely different routes.
   */
  find(from: LL, to: LL, calm = 0, used?: Set<number>): { route: Route; edges: Set<number> } | null {
    const { g, cost, prev, done, mode } = this
    const s = g.nearest(from, this.usable), t = g.nearest(to, this.usable)
    if (!s || !t || s.off > 1500 || t.off > 1500) return null
    const weight = (h: number) => {
      const e = h >> 1, priv = g.kind[e] & K.priv
      return this.seconds(e) * (1 + (calm ? calm * this.quietness(e) : 0)) * (priv ? 4 : 1) * (used?.has(e) ? 1.5 : 1)
    }
    const part = (h: number, along: number) => { const L = g.len[h >> 1] || 1; return h & 1 ? along / L : 1 - along / L }
    const ty = to[0] * 1e5, tx = to[1] * 1e5, ahead = (h: number) => { const v = g.end(h); return Math.max(0, g.metres(g.y[v], g.x[v], ty, tx) - t.off) / this.metresPerSecond }
    cost.fill(Infinity); done.fill(0)
    const heap = new Heap()
    let best = Infinity, last = -1, direct = false
    for (const h of [2 * s.edge, 2 * s.edge + 1]) {
      if (!g.allows(h, mode)) continue
      if (s.edge === t.edge && (h & 1 ? t.along <= s.along : t.along >= s.along)) {
        const c = weight(h) * Math.abs(t.along - s.along) / (g.len[s.edge] || 1)
        if (c < best) { best = c; last = h; direct = true }
      }
      cost[h] = weight(h) * part(h, s.along); prev[h] = -1; heap.push(h, cost[h] + ahead(h))
    }
    while (heap.size && heap.top < best) {
      const h = heap.pop()
      if (done[h]) continue
      done[h] = 1
      for (let n = g.head[g.end(h)]; n >= 0; n = g.next[n]) {
        if (!g.allows(n, mode)) continue
        const turn = this.turn(h, n)
        if (turn < 0) continue
        // Entering a private road is only worth it to reach something on it
        const c = cost[h] + turn + (g.kind[n >> 1] & K.priv && !(g.kind[h >> 1] & K.priv) ? 90 : 0), w = weight(n)
        if (n >> 1 === t.edge) { const end = c + w * (1 - part(n, t.along)); if (end < best) { best = end; last = n; direct = false; this.before = h } }
        if (c + w < cost[n]) { cost[n] = c + w; prev[n] = h; heap.push(n, c + w + ahead(n)) }
      }
    }
    if (last < 0) return null
    const path = [last]
    if (!direct) for (let h = this.before; h >= 0; h = prev[h]) path.push(h)
    path.reverse()
    return { route: this.describe(path, s, t), edges: new Set(path.map(h => h >> 1)) }
  }
  private before = -1

  private describe(path: number[], s: { along: number; at: LL }, t: { along: number; at: LL }): Route {
    const { g, mode } = this, shape: LL[] = [s.at], corner: number[] = [] // where each road ends, as a position in the shape
    let seconds = 0, main = 0, total = 0
    path.forEach((h, i) => {
      const L = g.len[h >> 1], start = i ? 0 : h & 1 ? L - s.along : s.along, stop = i < path.length - 1 ? L : h & 1 ? L - t.along : t.along
      const pts = g.shape(h), ms = measure(pts), scale = (L || 1) / (ms[ms.length - 1] || 1)
      for (let k = 0; k < pts.length; k++) if (ms[k] * scale > start + 0.5 && ms[k] * scale < stop - 0.5) shape.push(pts[k])
      shape.push(i < path.length - 1 ? pts[pts.length - 1] : t.at)
      corner.push(shape.length - 1)
      const go = Math.max(0, stop - start), share = L ? go / L : 0
      seconds += this.seconds(h >> 1) * share + (i ? Math.max(0, this.turn(path[i - 1], h)) : 0)
      total += go; if ((g.kind[h >> 1] & K.mask) < MAIN) main += go
    })
    return { shape, km: total / 1000, seconds, main: total ? main / total : 0, steps: this.steps(path, shape, corner, mode) }
  }

  private steps(path: number[], shape: LL[], corner: number[], mode: Mode): Step[] {
    const { g } = this, ms = measure(shape), end = ms[ms.length - 1]
    const name = (i: number) => g.names[g.name[path[i] >> 1]], round = (i: number) => (g.flags[path[i] >> 1] & F.round) !== 0
    /** The first road name within a short way of a corner, since the bit across a junction is often unnamed */
    const onto = (i: number) => { for (let k = i; k < path.length && (k === i || ms[corner[k - 1]] - ms[corner[i - 1] ?? 0] < 60); k++) if (name(k)) return ` onto ${name(k)}`; return '' }
    const bend = (i: number, j: number) => { let d = g.heading[path[j]] - g.arriving[path[i]]; if (d > 180) d -= 360; if (d < -180) d += 360; return d }
    const choice = (i: number) => { let n = 0; for (let o = g.head[g.end(path[i])]; o >= 0; o = g.next[o]) if (o >> 1 !== path[i] >> 1 && g.allows(o, mode)) n++; return n > 1 }
    const out: Step[] = [], add = (text: string, index: number, type: number) => out.push({ text, index, type, at: shape[index], km: 0 })
    const compass = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(heading(shape, ms) / 45) % 8]
    add(`Head ${compass}${name(0) ? ` on ${name(0)}` : ''}`, 0, STEP.start)
    let said = name(0)
    for (let i = 0; i < path.length - 1; i++) {
      if (round(i + 1) && !round(i)) {
        let j = i + 1
        while (j < path.length - 1 && round(j)) j++
        if (round(j)) break // the destination is on the roundabout
        const d = bend(i, j), a = Math.abs(d)
        add(`At the roundabout, ${a < 40 ? 'go straight' : a > 150 ? 'go all the way round' : d < 0 ? 'turn left' : 'turn right'}${onto(j)}`, corner[i], STEP.turn)
        said = name(j) || said; i = j - 1; continue
      }
      // A place on a corner can belong to the side street, which is not a turn anyone makes
      if (end - ms[corner[i]] < 12 || ms[corner[i]] < 12) continue
      if (Math.abs(bend(i, i + 1)) >= 35 && (choice(i) || (name(i + 1) && name(i + 1) !== said))) {
        // Crossing a divided road is two corners on the map but one turn to a person
        let j = i
        for (let k = i + 1; k < path.length - 1 && ms[corner[k]] - ms[corner[i]] <= 35; k++) if (Math.abs(bend(k, k + 1)) >= 35 && !round(k + 1)) j = k
        const d = bend(i, j + 1), a = Math.abs(d), side = d < 0 ? 'left' : 'right', to = onto(j + 1)
        if (a >= 35 || to.slice(6) !== said) add(`${a < 35 ? 'Continue' : a < 60 ? `Turn slightly ${side}` : a < 130 ? `Turn ${side}` : a < 155 ? `Turn sharp ${side}` : 'Make a U-turn'}${to}`, corner[i], a < 35 ? STEP.on : STEP.turn)
        said = to.slice(6) || said; i = j; continue
      }
      const n = name(i + 1)
      if (n && n !== said) {
        let k = i + 1
        while (k < path.length - 1 && name(k + 1) === n) k++
        if (ms[corner[k]] - ms[corner[i]] > 300) { add(`Continue onto ${n}`, corner[i], STEP.on); said = n }
      }
    }
    add('You’ve reached your destination', shape.length - 1, STEP.end)
    out.forEach((s, i) => { s.km = ((i < out.length - 1 ? ms[out[i + 1].index] : end) - ms[s.index]) / 1000 })
    return out
  }
}
export const STEP = { start: 1, turn: 2, on: 3, end: 4 }
function heading(shape: LL[], ms: number[]) {
  const i = Math.max(1, ms.findIndex(m => m >= 25)), [a, b] = [shape[0], shape[i]]
  return (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]) * 180 / Math.PI + 360) % 360
}

class Heap {
  private k: number[] = []; private v: number[] = []
  get size() { return this.k.length } get top() { return this.k[0] }
  push(v: number, k: number) {
    let i = this.k.length
    while (i) { const p = (i - 1) >> 1; if (this.k[p] <= k) break; this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p }
    this.k[i] = k; this.v[i] = v
  }
  pop() {
    const out = this.v[0], k = this.k.pop()!, v = this.v.pop()!, n = this.k.length
    if (n) {
      let i = 0
      for (let c = 1; c < n; c = 2 * i + 1) { if (c + 1 < n && this.k[c + 1] < this.k[c]) c++; if (this.k[c] >= k) break; this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c }
      this.k[i] = k; this.v[i] = v
    }
    return out
  }
}

/** Different routes worth comparing: the fastest, two that favour lively streets, and one that avoids the others */
export function options(router: Router, from: LL, to: LL): Route[] {
  const fast = router.find(from, to)
  if (!fast) return []
  const lively = router.find(from, to, 0.8), livelier = router.find(from, to, 2.5)
  const used = new Set([...fast.edges, ...(lively?.edges ?? [])])
  const other = dist(from, to) > 400 ? router.find(from, to, 0.8, used) : null
  return [fast, lively, livelier, other].filter(r => !!r).map(r => r.route)
}
export const nameAt = (g: Graph, at: LL) => { const n = g.nearest(at, e => !!g.names[g.name[e]] && KINDS[g.kind[e] & K.mask] !== 'steps'); return n && n.off < 200 ? g.names[g.name[n.edge]] : '' }
