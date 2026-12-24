import { useSyncExternalStore } from 'react'
import type { LL, Mode, Place, Step } from '../shared/types.ts'

export interface Spot { name: string; area?: string; at: LL }
/** `link` is the invite that connects this person's phone for automatic alerts */
export interface Contact { name: string; phone: string; link?: string }
export interface ActiveTrip {
  id: string | null; secret: string | null
  dest: Spot; mode: Mode; shape: LL[]; steps: Step[]; km: number; seconds: number
  quiet: { from: number; to: number }[]; help: Place[]
  startedAt: number; etaAt: number; sos: boolean
  /** Names of connected contacts told automatically */
  told?: string[]
  /** Phone numbers of the contacts chosen for this trip */
  share?: string[]
  /** Sharing did not start, so nobody can see this trip yet */
  failed?: boolean
  /** Started by SOS rather than from a planned route */
  emergency?: boolean
}
interface State {
  name: string; contacts: Contact[]; home: Spot | null; work: Spot | null; recent: Spot[]
  city: string; mode: Mode; extra: number; caller: string; device: string; key: string; watching: { id: string; name: string }[]; seen: number; trip: ActiveTrip | null
}
const KEY = 'safeway'
const random = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('')
const initial: State = {
  name: '', contacts: [], home: null, work: null, recent: [], city: 'bengaluru', mode: 'car', extra: 10, caller: 'Maa',
  device: random(16), key: random(24), watching: [], seen: 0, trip: null,
}
let state: State = initial
try { state = { ...initial, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { /* start fresh */ }
// Keep the generated secrets: losing the key would orphan every connection
try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* private mode */ }
const subs = new Set<() => void>()

export function set(patch: Partial<State>) {
  state = { ...state, ...patch }
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* private mode or full: keep going in memory */ }
  subs.forEach(f => f())
}
export const get = () => state
export const useStore = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, get)
/** Invites of the given contacts, or of everyone */
export const linksOf = (phones?: string[]) => state.contacts.filter(c => !phones || phones.includes(c.phone)).map(c => c.link).filter((l): l is string => !!l)
export const toldNames = (ids: string[]) => state.contacts.filter(c => c.link && ids.includes(c.link)).map(c => c.name)
/** People this phone gets alerts for. Kept so they can be found again from inside the app. */
export const setWatching = (id: string, name: string | null) => {
  const rest = state.watching.filter(w => w.id !== id)
  set({ watching: name === null ? rest : [...rest, { id, name }] })
}
export const remember = (s: Spot) => set({ recent: [s, ...state.recent.filter(r => r.name !== s.name)].slice(0, 5) })
