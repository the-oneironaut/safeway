import { useSyncExternalStore } from 'react'
import type { LL, Mode, Place, Step } from '../shared/types.ts'

export interface Spot { name: string; area?: string; at: LL }
export interface Contact { name: string; phone: string }
export interface ActiveTrip {
  id: string | null; secret: string | null
  dest: Spot; mode: Mode; shape: LL[]; steps: Step[]; km: number; seconds: number
  quiet: { from: number; to: number }[]; help: Place[]
  startedAt: number; etaAt: number; sos: boolean
}
interface State {
  name: string; contacts: Contact[]; home: Spot | null; work: Spot | null; recent: Spot[]
  city: string; mode: Mode; extra: number; caller: string; device: string; trip: ActiveTrip | null
}
const KEY = 'safeway'
const initial: State = {
  name: '', contacts: [], home: null, work: null, recent: [], city: 'bengaluru', mode: 'car', extra: 10, caller: 'Maa',
  device: Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''), trip: null,
}
let state: State = initial
try { state = { ...initial, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { /* start fresh */ }
const subs = new Set<() => void>()

export function set(patch: Partial<State>) {
  state = { ...state, ...patch }
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* private mode or full: keep going in memory */ }
  subs.forEach(f => f())
}
export const get = () => state
export const useStore = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, get)
export const remember = (s: Spot) => set({ recent: [s, ...state.recent.filter(r => r.name !== s.name)].slice(0, 5) })
