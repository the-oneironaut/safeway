import type { LL } from './types.ts'
const R = 6371000, rad = Math.PI / 180

export function dist(a: LL, b: LL) {
  const x = (b[1] - a[1]) * rad * Math.cos(((a[0] + b[0]) / 2) * rad), y = (b[0] - a[0]) * rad
  return Math.hypot(x, y) * R
}

export function decode(s: string, precision = 6): LL[] {
  const f = 10 ** precision, out: LL[] = []
  let i = 0, la = 0, lo = 0
  const next = () => {
    let b = 0, shift = 0, v = 0
    do { b = s.charCodeAt(i++) - 63; v |= (b & 31) << shift; shift += 5 } while (b >= 32)
    return v & 1 ? ~(v >> 1) : v >> 1
  }
  while (i < s.length) { la += next(); lo += next(); out.push([la / f, lo / f]) }
  return out
}

/** Distance in metres from the start to each vertex */
export function measure(shape: LL[]) {
  const m = [0]
  for (let i = 1; i < shape.length; i++) m.push(m[i - 1] + dist(shape[i - 1], shape[i]))
  return m
}

export function resample(shape: LL[], step: number): { at: LL; m: number }[] {
  const ms = measure(shape), total = ms[ms.length - 1], out: { at: LL; m: number }[] = []
  let j = 0
  for (let m = 0; m < total; m += step) {
    while (j < ms.length - 2 && ms[j + 1] < m) j++
    const span = ms[j + 1] - ms[j] || 1, t = (m - ms[j]) / span, a = shape[j], b = shape[j + 1]
    out.push({ at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], m })
  }
  out.push({ at: shape[shape.length - 1], m: total })
  return out
}

/** Nearest point on a line: how far off it, and how far along it (metres) */
export function snap(p: LL, shape: LL[], ms = measure(shape)) {
  const k = Math.cos(p[0] * rad)
  let off = Infinity, along = 0, at = shape[0]
  for (let i = 0; i < shape.length - 1; i++) {
    const [ay, ax] = shape[i], [by, bx] = shape[i + 1]
    const dx = (bx - ax) * k, dy = by - ay, L = dx * dx + dy * dy
    const t = L ? Math.max(0, Math.min(1, (((p[1] - ax) * k) * dx + (p[0] - ay) * dy) / L)) : 0
    const q: LL = [ay + dy * t, ax + (bx - ax) * t], d = dist(p, q)
    if (d < off) { off = d; along = ms[i] + (ms[i + 1] - ms[i]) * t; at = q }
  }
  return { off, along, at }
}

/** Share of a's points that lie within `tol` metres of b */
export function overlap(a: LL[], b: LL[], tol = 40) {
  const pts = resample(a, 100), ms = measure(b)
  return pts.filter(p => snap(p.at, b, ms).off < tol).length / pts.length
}

/** Share of a route that retraces itself, as happens when a via point sits down a dead end */
export function doublesBack(shape: LL[]) {
  const pts = resample(shape, 60)
  let n = 0
  for (let i = 0; i < pts.length; i++) for (let j = i + 4; j < pts.length; j++) if (dist(pts[i].at, pts[j].at) < 25) { n++; break }
  return n / pts.length
}

/** Share of a route (0-1) that runs along any of the given roads */
export function shareOn(shape: LL[], roads: LL[][]) {
  const near = 22, cell = 0.0003, on = new Map<string, LL[]>()
  const y = (p: LL) => Math.floor(p[0] / cell), x = (p: LL) => Math.floor(p[1] / cell)
  const pts = resample(shape, 40), box = [Infinity, Infinity, -Infinity, -Infinity]
  for (const { at } of pts) { box[0] = Math.min(box[0], at[0]); box[1] = Math.min(box[1], at[1]); box[2] = Math.max(box[2], at[0]); box[3] = Math.max(box[3], at[1]) }
  const inBox = (p: LL) => p[0] > box[0] - 0.01 && p[0] < box[2] + 0.01 && p[1] > box[1] - 0.01 && p[1] < box[3] + 0.01
  for (const r of roads) {
    if (!r.some(inBox)) continue
    for (const { at } of resample(r, 15)) { const k = `${y(at)}_${x(at)}`, l = on.get(k); if (l) l.push(at); else on.set(k, [at]) }
  }
  const hit = (p: LL) => {
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if (on.get(`${y(p) + i}_${x(p) + j}`)?.some(q => dist(p, q) < near)) return true
    return false
  }
  return pts.filter(p => hit(p.at)).length / pts.length
}
