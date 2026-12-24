/** [lat, lon] */
export type LL = [number, number]
export type Mode = 'walk' | 'two' | 'car'
// Order must match CATS in scripts/build-data.mjs
export const CATEGORIES = ['shop', 'food', 'pharmacy', 'hospital', 'clinic', 'fuel', 'emergency', 'transit', 'hotel'] as const
export type Category = (typeof CATEGORIES)[number]
/** 0 unknown, 1 always open, or [start,end,...] minutes from Monday 00:00 IST */
export type Hours = 0 | 1 | number[]
export interface Place { at: LL; cat: Category; name: string; hours: Hours }
export interface Step { text: string; at: LL; index: number; km: number; type: number }
export interface Route {
  shape: LL[]
  km: number
  seconds: number
  /** Share of the distance on main roads, 0 to 1 */
  main: number
  steps: Step[]
}
export const REPORT_KINDS = ['dark', 'deserted', 'harassment', 'followed', 'blocked'] as const
export type ReportKind = (typeof REPORT_KINDS)[number]
export interface Report { id: number; kind: ReportKind; at: LL; count: number }
export type TripStatus = 'active' | 'overdue' | 'lost' | 'sos' | 'arrived' | 'ended'
export interface TripView {
  name: string; dest: string; destAt: LL; shape: LL[]; mode: Mode
  status: TripStatus; startedAt: number; etaAt: number; endedAt: number | null
  last: { at: LL; time: number; accuracy: number | null; battery: number | null } | null
  trail: LL[]
}
