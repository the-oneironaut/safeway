import { describe, expect, it } from 'vitest'
import { dist, overlap, resample, snap } from '../shared/geo.ts'
import { openness, weekMinute } from '../shared/hours.ts'
import { analyse, WEIGHTS } from '../shared/score.ts'
import type { LL, Mode, Place, Route } from '../shared/types.ts'

const ist = (s: string) => Date.parse(`${s}+05:30`)
const FRI_9PM = ist('2026-06-12T21:00:00')
// Due-north line through Bengaluru, about 5.5 km
const line: LL[] = [[13.0, 77.6], [13.05, 77.6]]
const route = (over: Partial<Route> = {}): Route => ({ shape: line, km: 5.56, seconds: 900, main: 0, steps: [], ...over })
const shop = (lat: number, hours: Place['hours'] = 1): Place => ({ at: [lat, 77.6002], cat: 'shop', name: 'S', hours })

describe('geo', () => {
  it('measures distance', () => expect(dist(line[0], line[1])).toBeCloseTo(5560, -2))
  it('resamples end to end', () => { const r = resample(line, 50); expect(r[0].at).toEqual(line[0]); expect(r.at(-1)!.at).toEqual(line[1]) })
  it('snaps to a line', () => { const s = snap([13.025, 77.601], line); expect(s.off).toBeCloseTo(108, -1); expect(s.along).toBeCloseTo(2780, -2) })
  it('finds overlap', () => { expect(overlap(line, line)).toBe(1); expect(overlap(line, [[13, 77.7], [13.05, 77.7]])).toBe(0) })
})

describe('hours', () => {
  it('counts from Monday midnight in India', () => {
    expect(weekMinute(ist('2026-06-08T00:00:00'))).toBe(0)
    expect(weekMinute(ist('2026-06-14T23:59:00'))).toBe(10079)
  })
  it('reads listed hours at the passing time', () => {
    const h = [4 * 1440 + 540, 4 * 1440 + 1290] // Friday 9:00-21:30
    expect(openness('shop', h, FRI_9PM)).toBe('open')
    expect(openness('shop', h, FRI_9PM + 45 * 60000)).toBe('closed')
  })
  it('handles Sunday hours that run into Monday', () => expect(openness('food', [9360, 10200], ist('2026-06-08T01:30:00'))).toBe('open'))
  it('never calls a guess confirmed', () => {
    expect(openness('shop', 0, ist('2026-06-12T15:00:00'))).toBe('usual')
    expect(openness('shop', 0, ist('2026-06-12T02:00:00'))).toBe('closed')
    expect(openness('hospital', 0, ist('2026-06-12T02:00:00'))).toBe('usual')
  })
})

describe('score', () => {
  it('weights add to 100', () => { for (const m of ['walk', 'two', 'car'] as Mode[]) expect(Object.values(WEIGHTS[m]).reduce((a, b) => a + b)).toBe(100) })
  it('prefers 12 spread-out shops to 20 in a cluster', () => {
    const bunched = Array.from({ length: 20 }, (_, i) => shop(13.001 + i * 0.0002))
    const spread = Array.from({ length: 12 }, (_, i) => shop(13.002 + i * 0.0042))
    const a = analyse(route(), 'car', FRI_9PM, { places: bunched, cameras: [] }), b = analyse(route(), 'car', FRI_9PM, { places: spread, cameras: [] })
    expect(b.score).toBeGreaterThan(a.score)
    expect(b.longestQuiet).toBeLessThan(a.longestQuiet)
  })
  it('checks opening at the moment you pass, not at departure', () => {
    const h = [4 * 1440, 4 * 1440 + 21 * 60 + 5] // shuts 21:05; reached about 21:14
    expect(analyse(route(), 'car', FRI_9PM, { places: [shop(13.048, h)], cameras: [] }).openCount).toBe(0)
    expect(analyse(route(), 'car', FRI_9PM, { places: [shop(13.002, h)], cameras: [] }).openCount).toBe(1)
  })
  it('scores an empty road low, flags it, and stays in range', () => {
    const a = analyse(route(), 'walk', FRI_9PM, { places: [], cameras: [] })
    expect(a.thin).toBe(true); expect(a.score).toBeLessThan(15); expect(a.quiet).toHaveLength(1)
  })
  it('ignores places away from the route', () => expect(analyse(route(), 'car', FRI_9PM, { places: [{ ...shop(13.02), at: [13.02, 77.62] }], cameras: [] }).places).toHaveLength(0))
  it('rewards cameras for number and spread', () => {
    const cams = (step: number) => Array.from({ length: 6 }, (_, i): LL => [13.002 + i * step, 77.6])
    const pts = (c: LL[]) => analyse(route(), 'car', FRI_9PM, { places: [], cameras: c }).parts.find(p => p.factor === 'cameras')!.got
    expect(pts(cams(0.008))).toBeGreaterThan(pts(cams(0.0001))); expect(pts([])).toBe(0)
  })
  it('subtracts confirmed reports, capped', () => {
    const shops = Array.from({ length: 30 }, (_, i) => shop(13 + i * 0.0016))
    const r = (n: number) => Array.from({ length: n }, (_, id) => ({ id, kind: 'harassment' as const, at: [13.02, 77.6] as LL, count: 2 }))
    const base = analyse(route(), 'car', FRI_9PM, { places: shops, cameras: [] }).score
    expect(analyse(route(), 'car', FRI_9PM, { places: shops, cameras: [] }, r(1)).score).toBe(base - 6)
    expect(analyse(route(), 'car', FRI_9PM, { places: shops, cameras: [] }, r(50)).penalty).toBe(20)
  })
  it('gives points for main roads only when not walking', () => {
    const main = (m: Mode) => analyse(route({ main: 1 }), m, FRI_9PM, { places: [], cameras: [] }).parts.find(p => p.factor === 'main')?.got
    expect(main('car')).toBe(15); expect(main('walk')).toBeUndefined()
  })
})
