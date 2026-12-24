import cities from './cities.json' with { type: 'json' }
import type { LL } from './types.ts'

/** Everything the team dashboard counts, grouped as it is shown */
export const METRICS = {
  Trips: {
    search: 'Route searches', start: 'Trips started', arrived: 'Safe arrivals', ended: 'Stopped before arriving', abandoned: 'Never closed',
    told: 'Trips sent to contacts automatically', start_walk: 'Walking', start_two: 'By bike', start_car: 'By cab',
  },
  Safety: {
    sos: 'SOS pressed', sos_solo: 'SOS without a trip running', clear: 'SOS cancelled', sos_safe: 'Marked safe after an SOS without a trip', sos_open: 'SOS without a trip, never closed',
    overdue: 'Late arrivals flagged', lost: 'Lost contact flagged',
  },
  People: { active: 'Daily visits, one per phone', fresh: 'First-time phones', invite: 'Contact invites created', accept: 'Contacts connected', leave: 'Contacts disconnected' },
  'Street reports': {
    report: 'Reports sent', report_live: 'Street reports confirmed', report_dark: 'No street lights', report_deserted: 'Deserted stretch',
    report_harassment: 'Harassment', report_followed: 'Someone followed them', report_blocked: 'Path blocked',
  },
  'App health': { push_sent: 'Notifications sent', push_failed: 'Notifications that failed', route_failed: 'Route searches that failed', search_failed: 'Place searches our server couldn’t answer', feedback: 'Messages to the team', crash: 'Crashes' },
} as const
type Groups = typeof METRICS
export type Metric = { [G in keyof Groups]: keyof Groups[G] }[keyof Groups]
export interface StatRow { day: number; metric: string; city: string; n: number }

export const istDay = (t: number) => Math.floor((t + 330 * 60_000) / 86_400_000)
export const cityId = (p: LL) => cities.find(({ bbox: b }) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3])?.id ?? ''

/** Totals for the last `days` days ending today, the same length before that, and one value per day */
export function summarise(rows: StatRow[], days: number, today: number, city = '') {
  const from = today - days + 1, before = from - days
  const now: Record<string, number> = {}, prev: Record<string, number> = {}, daily: Record<string, number[]> = {}
  let first = Infinity
  for (const r of rows) {
    first = Math.min(first, r.day)
    if (city && r.city !== city) continue
    if (r.day >= from && r.day <= today) {
      now[r.metric] = (now[r.metric] ?? 0) + r.n;
      (daily[r.metric] ??= Array(days).fill(0))[r.day - from] += r.n
    } else if (r.day >= before && r.day < from) prev[r.metric] = (prev[r.metric] ?? 0) + r.n
  }
  const closed = (now.arrived ?? 0) + (now.ended ?? 0) + (now.abandoned ?? 0)
  // Comparing with a period only partly counted would invent growth
  return { from, now, prev: first <= before ? prev : null, daily, arrivalRate: closed ? (now.arrived ?? 0) / closed : null }
}
