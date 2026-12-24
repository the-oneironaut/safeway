import type { Found } from '../shared/find.ts'
import type { Mood } from '../shared/route.ts'
import type { LL, Mode, Route } from '../shared/types.ts'
import { api } from './api.ts'
import type { Ask, GeoCity } from './geo.worker.ts'

let worker: Worker | null = null, next = 0
const waiting = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>()
function ask<T>(a: Ask): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL('./geo.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number; ok?: unknown; error?: string }>) => {
      const w = waiting.get(e.data.id); waiting.delete(e.data.id)
      if (e.data.error) { console.warn(e.data.error); w?.no(new Error(e.data.error)) } else w?.ok(e.data.ok)
    }
    // Start again next time rather than leaving every later request hanging
    worker.onerror = () => { worker?.terminate(); worker = null; for (const w of waiting.values()) w.no(new Error('worker')); waiting.clear() }
  }
  return new Promise<unknown>((ok, no) => { waiting.set(++next, { ok, no }); worker!.postMessage({ id: next, ask: a }) }) as Promise<T>
}
const only = ({ id, name, bbox }: GeoCity) => ({ id, name, bbox })
const failed = (what: 'route_failed' | 'search_failed', city: string, message: string) => () => { api.tally(what, city); throw new Error(message) }

export const geo = {
  routes: (city: GeoCity, from: LL, to: LL, mode: Mode, mood: Mood) => ask<Route[]>({ op: 'routes', city: only(city), from, to, mode, mood }).catch(failed('route_failed', city.id, 'The road map didn’t load. Check your connection and try again.')),
  search: (city: GeoCity, q: string, near: LL) => ask<Found[]>({ op: 'search', city: only(city), q, near }).catch(failed('search_failed', city.id, 'Search didn’t load. Check your connection and try again.')),
  name: (city: GeoCity, at: LL) => ask<Found | null>({ op: 'name', city: only(city), at }),
}
