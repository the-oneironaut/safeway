import { decode, dist, measure } from '../shared/geo.ts'
import type { LL, Mode, Route } from '../shared/types.ts'

const COSTING: Record<Mode, { costing: string; options: object }> = {
  walk: { costing: 'pedestrian', options: { pedestrian: { alley_factor: 4, walkway_factor: 1.1, step_penalty: 10 } } },
  two: { costing: 'motor_scooter', options: { motor_scooter: { use_primary: 0.8, service_penalty: 60 } } },
  car: { costing: 'auto', options: { auto: { service_penalty: 60 } } },
}
const UA = { 'user-agent': 'safeway/0.1', 'content-type': 'application/json' }

interface Leg { shape: string; summary: { length: number; time: number }; maneuvers: { instruction: string; type: number; length: number; begin_shape_index: number }[] }
interface Trip { legs: Leg[]; summary: { length: number; time: number } }

export async function findRoutes(base: string, from: LL, to: LL, mode: Mode, via?: LL): Promise<Route[]> {
  const { costing, options } = COSTING[mode], loc = (p: LL, type = 'break') => ({ lat: p[0], lon: p[1], type })
  const ask = () => fetch(`${base}/route`, {
    method: 'POST', headers: UA, signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      locations: via ? [loc(from), loc(via, 'through'), loc(to)] : [loc(from), loc(to)],
      costing, costing_options: options, units: 'kilometers', ...(via ? {} : { alternates: 2 }),
    }),
  })
  let res = await ask()
  // The public server allows about one request a second
  for (let i = 0; res.status === 429 && i < 3; i++) { await new Promise(r => setTimeout(r, 1100 + Math.random() * 600)); res = await ask() }
  if (res.status === 400) return [] // no path between the points
  if (!res.ok) throw new Error(`routing ${res.status}`)
  const data = await res.json() as { trip: Trip; alternates?: { trip: Trip }[] }
  return [data.trip, ...(data.alternates ?? []).map(a => a.trip)].map(toRoute)
}

function toRoute(t: Trip): Route {
  const shape: LL[] = [], steps: Route['steps'] = []
  for (const leg of t.legs) {
    const pts = decode(leg.shape), at = shape.length
    shape.push(...pts)
    for (const m of leg.maneuvers) steps.push({ text: m.instruction, type: m.type, km: m.length, index: at + m.begin_shape_index, at: pts[m.begin_shape_index] })
  }
  return { shape, steps, km: t.summary.length, seconds: t.summary.time }
}

/** Shape small enough to store and send to viewers */
export function thin(shape: LL[], max = 400): LL[] {
  const ms = measure(shape), gap = Math.max(15, ms[ms.length - 1] / max)
  const out = [shape[0]]
  for (const p of shape) if (dist(out[out.length - 1], p) >= gap) out.push(p)
  out.push(shape[shape.length - 1])
  return out.map(p => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5])
}
