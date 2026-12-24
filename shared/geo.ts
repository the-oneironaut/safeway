import type { LL } from './types.ts'
const R = 6371000, rad = Math.PI / 180

export function dist(a: LL, b: LL) {
  const x = (b[1] - a[1]) * rad * Math.cos(((a[0] + b[0]) / 2) * rad), y = (b[0] - a[0]) * rad
  return Math.hypot(x, y) * R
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

/** Shape small enough to store and send to viewers */
export function thin(shape: LL[], max = 400): LL[] {
  const ms = measure(shape), gap = Math.max(15, ms[ms.length - 1] / max)
  const out = [shape[0]]
  for (const p of shape) if (dist(out[out.length - 1], p) >= gap) out.push(p)
  out.push(shape[shape.length - 1])
  return out.map(p => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5])
}
