import type { Category, Hours } from './types.ts'

export type Openness = 'open' | 'usual' | 'closed'
const WEEK = 10080

/** Minutes since Monday 00:00 in India. IST has no daylight saving, so a fixed offset is exact. */
export function weekMinute(time: number) {
  const m = Math.floor(time / 60000) + 330
  return (((m - 4 * 1440) % WEEK) + WEEK) % WEEK // 1 Jan 1970 was a Thursday; Monday the 5th is day 4
}

// Typical hours where a place has none listed, [from, to] in hours. Deliberately
// cautious: these only ever count as "usually open", at reduced weight.
const TYPICAL: Record<Category, [number, number]> = {
  shop: [10, 21], food: [8, 22.5], pharmacy: [9, 22], hospital: [0, 24], clinic: [9, 20],
  fuel: [6, 23], emergency: [0, 24], transit: [5.5, 23], hotel: [0, 24],
}

export function openness(cat: Category, hours: Hours, time: number): Openness {
  const w = weekMinute(time)
  if (hours === 1) return 'open'
  if (Array.isArray(hours)) {
    for (let i = 0; i < hours.length; i += 2) {
      // Sunday-night hours can run past the end of the week
      if ((w >= hours[i] && w < hours[i + 1]) || w + WEEK < hours[i + 1]) return 'open'
    }
    return 'closed'
  }
  const [from, to] = TYPICAL[cat], h = (w % 1440) / 60
  return h >= from && h < to ? 'usual' : 'closed'
}
