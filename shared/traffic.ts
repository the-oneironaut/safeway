import { weekMinute } from './hours.ts'
import type { Mode } from './types.ts'

/** Typical slowdown on city roads by hour. An allowance, not live traffic, and the app says so. */
export function trafficFactor(mode: Mode, time: number) {
  if (mode === 'walk') return 1
  const h = (weekMinute(time) % 1440) / 60
  const car = h < 6 ? 1 : h < 8 ? 1.15 : h < 11 ? 1.5 : h < 17 ? 1.35 : h < 21 ? 1.6 : h < 23 ? 1.25 : 1.05
  return mode === 'car' ? car : 1 + (car - 1) * 0.5
}
