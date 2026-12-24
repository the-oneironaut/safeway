import type { LL, Mode } from './types.ts'

/** Road kinds, in the order the files use. The first five are the main roads. */
export const KINDS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'pedestrian', 'footway', 'path', 'steps'] as const
export const MAIN = 5
export const TILE = 0.025
export const F = { carF: 1, carB: 2, twoF: 4, twoB: 8, foot: 16, link: 32, round: 64, tunnel: 128 }
/** Stored beside the road kind: private roads, and traffic lights at either end */
export const K = { mask: 15, priv: 16, lightA: 32, lightB: 64 }
const FORWARD = { car: F.carF, two: F.twoF, walk: F.foot }, BACK = { car: F.carB, two: F.twoB, walk: F.foot }

/** Points are [lat, lon] in units of 0.00001 degrees */
export interface RoadEdge { a: number; b: number; kind: number; flags: number; name: string; pts: [number, number][] }
/** Turning from one road to another at a junction, which signs forbid */
export type Ban = [from: number, node: number, to: number]

/** Smallest form of a set of roads: differences between neighbours, in as few bytes as each needs */
export function pack(firstId: number, edges: RoadEdge[], bans: Ban[]) {
  const out: number[] = []
  const put = (v: number) => { while (v > 127) { out.push((v & 127) | 128); v = Math.floor(v / 128) } out.push(v) }
  const sign = (v: number) => put(v < 0 ? -v * 2 - 1 : v * 2)
  const names = [...new Set(edges.map(e => e.name))], at = new Map(names.map((n, i) => [n, i]))
  const text = new TextEncoder().encode(names.join('\n'))
  put(firstId); put(edges.length); put(bans.length); put(text.length); for (const b of text) out.push(b)
  let a = 0, y = 0, x = 0
  for (const e of edges) {
    sign(e.a - a); sign(e.b - e.a); out.push(e.kind, e.flags); put(at.get(e.name)!); put(e.pts.length); a = e.a
    let [py, px] = [y, x];
    [y, x] = e.pts[0]
    for (const [q, r] of e.pts) { sign(q - py); sign(r - px); py = q; px = r }
  }
  for (const [f, n, t] of bans) { put(f); put(n); sign(t - f) }
  return Uint8Array.from(out)
}

function grow<T extends Int32Array | Float32Array | Uint8Array>(a: T, need: number): T {
  if (need <= a.length) return a
  const b = new (a.constructor as new (n: number) => T)(Math.max(need, a.length * 2)); b.set(a); return b
}
const RAD = Math.PI / 180, M = 1.11195 // metres in 0.00001 degrees

/** One city's roads. Files are added as they are needed and stay for the next search. */
export class Graph {
  private index: Int32Array
  nodes = 0; edges = 0; points = 0
  /** By node */
  y = new Int32Array(1024); x = new Int32Array(1024); head = new Int32Array(1024)
  /** By edge. Half-edge 2e runs a to b, 2e+1 runs b to a. */
  a = new Int32Array(1024); b = new Int32Array(1024); kind = new Uint8Array(1024); flags = new Uint8Array(1024)
  len = new Float32Array(1024); name = new Int32Array(1024); from = new Int32Array(1025)
  next = new Int32Array(2048); heading = new Float32Array(2048); arriving = new Float32Array(2048)
  py = new Int32Array(4096); px = new Int32Array(4096)
  names: string[] = []
  private ids = new Map<string, number>(); private edgeId: { first: number; count: number; at: number }[] = []
  private waiting: Ban[] = []; readonly bans = new Map<number, number[]>()
  readonly cos: number
  constructor(nodeCount: number, lat: number) { this.index = new Int32Array(nodeCount).fill(-1); this.cos = Math.cos(lat * RAD) }

  metres(y1: number, x1: number, y2: number, x2: number) { return Math.hypot(y2 - y1, (x2 - x1) * this.cos) * M }

  add(bytes: Uint8Array) {
    let i = 0
    const get = () => { let v = 0, m = 1, b; do { b = bytes[i++]; v += (b & 127) * m; m *= 128 } while (b > 127); return v }
    const sign = () => { const v = get(); return v & 1 ? -(v + 1) / 2 : v / 2 }
    const first = get(), count = get(), banCount = get(), size = get()
    const names = new TextDecoder().decode(bytes.subarray(i, i += size)).split('\n').map(n => { let k = this.ids.get(n); if (k === undefined) { this.ids.set(n, k = this.names.length); this.names.push(n) } return k })
    const need = this.edges + count
    for (const k of ['a', 'b', 'kind', 'flags', 'len', 'name'] as const) (this[k] as Int32Array) = grow(this[k] as Int32Array, need)
    this.from = grow(this.from, need + 1); this.next = grow(this.next, need * 2); this.heading = grow(this.heading, need * 2); this.arriving = grow(this.arriving, need * 2)
    this.edgeId.push({ first, count, at: this.edges })
    let na = 0, y = 0, x = 0
    for (let n = 0; n < count; n++) {
      const e = this.edges++
      na += sign(); const nb = na + sign()
      this.kind[e] = bytes[i++]; this.flags[e] = bytes[i++]; this.name[e] = names[get()]
      const pts = get(), start = this.points
      this.py = grow(this.py, start + pts); this.px = grow(this.px, start + pts)
      let py = y, px = x, len = 0
      for (let p = 0; p < pts; p++) {
        py += sign(); px += sign()
        if (p) len += this.metres(this.py[start + p - 1], this.px[start + p - 1], py, px); else { y = py; x = px }
        this.py[start + p] = py; this.px[start + p] = px
      }
      this.points += pts; this.from[e] = start; this.from[e + 1] = this.points; this.len[e] = len
      const a = this.a[e] = this.node(na, y, x), b = this.b[e] = this.node(nb, py, px)
      this.next[2 * e] = this.head[a]; this.head[a] = 2 * e
      this.next[2 * e + 1] = this.head[b]; this.head[b] = 2 * e + 1
      this.heading[2 * e] = this.bearing(start, 1, pts); this.heading[2 * e + 1] = this.bearing(this.points - 1, -1, pts)
      this.arriving[2 * e] = (this.heading[2 * e + 1] + 180) % 360; this.arriving[2 * e + 1] = (this.heading[2 * e] + 180) % 360
    }
    for (let n = 0; n < banCount; n++) { const f = get(), node = get(); this.waiting.push([f, node, f + sign()]) }
    // The two roads of a forbidden turn can be in different files
    this.waiting = this.waiting.filter(([f, node, t]) => {
      const ef = this.local(f), et = this.local(t), v = this.index[node]
      if (ef < 0 || et < 0 || v < 0) return true
      for (const inHalf of [2 * ef, 2 * ef + 1]) if (this.end(inHalf) === v) for (const outHalf of [2 * et, 2 * et + 1]) if (this.start(outHalf) === v) { const l = this.bans.get(inHalf); if (l) l.push(outHalf); else this.bans.set(inHalf, [outHalf]) }
      return false
    })
  }
  private local(id: number) { const f = this.edgeId.find(r => id >= r.first && id < r.first + r.count); return f ? id - f.first + f.at : -1 }
  private node(id: number, y: number, x: number) {
    let n = this.index[id]
    if (n < 0) {
      n = this.index[id] = this.nodes++
      this.y = grow(this.y, this.nodes); this.x = grow(this.x, this.nodes); this.head = grow(this.head, this.nodes)
      this.y[n] = y; this.x[n] = x; this.head[n] = -1
    }
    return n
  }
  /** Direction from a point to one at least 12 m further on, so a kink at the junction doesn't mislead */
  private bearing(at: number, step: number, count: number) {
    let p = at
    for (let k = 1; k < count; k++) { p += step; if (this.metres(this.py[at], this.px[at], this.py[p], this.px[p]) >= 12) break }
    return (Math.atan2((this.px[p] - this.px[at]) * this.cos, this.py[p] - this.py[at]) / RAD + 360) % 360
  }
  start(h: number) { return h & 1 ? this.b[h >> 1] : this.a[h >> 1] }
  end(h: number) { return h & 1 ? this.a[h >> 1] : this.b[h >> 1] }
  allows(h: number, mode: Mode) { return (this.flags[h >> 1] & (h & 1 ? BACK : FORWARD)[mode]) !== 0 }
  shape(h: number): LL[] {
    const out: LL[] = []
    for (let p = this.from[h >> 1]; p < this.from[(h >> 1) + 1]; p++) out.push([this.py[p] / 1e5, this.px[p] / 1e5])
    return h & 1 ? out.reverse() : out
  }

  /** Closest road to a point: which one, how far along it in metres, and how far away */
  nearest(p: LL, usable: (edge: number) => boolean) {
    const y = p[0] * 1e5, x = p[1] * 1e5, c = this.cos
    let best = Infinity, edge = -1, seg = 0, part = 0
    for (let e = 0; e < this.edges; e++) {
      if (!usable(e)) continue
      for (let i = this.from[e]; i < this.from[e + 1] - 1; i++) {
        const ay = this.py[i], ax = this.px[i], dy = this.py[i + 1] - ay, dx = (this.px[i + 1] - ax) * c, L = dx * dx + dy * dy
        const t = L ? Math.max(0, Math.min(1, ((y - ay) * dy + (x - ax) * c * dx) / L)) : 0
        const oy = y - ay - dy * t, ox = (x - ax) * c - dx * t, d = oy * oy + ox * ox
        if (d < best) { best = d; edge = e; seg = i; part = t }
      }
    }
    if (edge < 0) return null
    let along = 0
    for (let i = this.from[edge]; i < seg; i++) along += this.metres(this.py[i], this.px[i], this.py[i + 1], this.px[i + 1])
    const sy = this.py[seg] + (this.py[seg + 1] - this.py[seg]) * part, sx = this.px[seg] + (this.px[seg + 1] - this.px[seg]) * part
    along += this.metres(this.py[seg], this.px[seg], sy, sx)
    return { edge, along: Math.min(along, this.len[edge]), off: Math.sqrt(best) * M, at: [sy / 1e5, sx / 1e5] as LL, seg }
  }
}
