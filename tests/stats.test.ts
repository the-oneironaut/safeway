import { describe, expect, it } from 'vitest'
import { cityId, istDay, METRICS, summarise } from '../shared/stats.ts'
const row = (day: number, metric: string, n: number, city = 'pune') => ({ day, metric, n, city })
describe('stats', () => {
  it('uses the day in India', () => {
    expect(istDay(Date.parse('2026-12-25T00:00:00+05:30')) - istDay(Date.parse('2026-12-24T23:59:59+05:30'))).toBe(1)
    expect(new Date(istDay(Date.parse('2026-12-25T01:00:00+05:30')) * 864e5).toISOString().slice(0, 10)).toBe('2026-12-25')
  })
  it('totals, fills quiet days with zero and filters by city', () => {
    const rows = [row(100, 'start', 2), row(100, 'start', 3, 'delhi'), row(98, 'start', 1)]
    expect(summarise(rows, 3, 100).daily.start).toEqual([1, 0, 5]); expect(summarise(rows, 3, 100).now.start).toBe(6)
    expect(summarise(rows, 3, 100, 'delhi').now.start).toBe(3)
  })
  it('compares only with a fully counted period', () => {
    expect(summarise([row(100, 'start', 2), row(96, 'start', 9)], 3, 100).prev).toBeNull()
    expect(summarise([row(100, 'start', 2), row(95, 'start', 9)], 3, 100).prev).toEqual({ start: 9 })
  })
  it('works out safe arrivals from finished trips only', () => {
    expect(summarise([row(100, 'start', 10), row(100, 'arrived', 3), row(100, 'ended', 1)], 7, 100).arrivalRate).toBe(0.75)
    expect(summarise([row(100, 'start', 10)], 7, 100).arrivalRate).toBeNull()
  })
  it('names cities and keeps metric names unique', () => {
    expect(cityId([12.97, 77.6])).toBe('bengaluru'); expect(cityId([20, 70])).toBe('')
    const all = Object.values(METRICS).flatMap(g => Object.keys(g)); expect(new Set(all).size).toBe(all.length)
  })
})
