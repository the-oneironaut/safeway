import { describe, expect, it } from 'vitest'
import { dist, measure } from '../shared/geo.ts'
import { F, Graph, K, KINDS, pack, type Ban, type RoadEdge } from '../shared/graph.ts'
import { nameAt, options, Router, STEP } from '../shared/route.ts'
import type { LL, Mode } from '../shared/types.ts'

// A 5 x 5 grid of streets 200 m apart. Junction r,c has number r * 5 + c, with row 0 in the south.
const N = 5, GAP = 180, Y = 1_300_000, X = 7_760_000, ALL = F.carF | F.carB | F.twoF | F.twoB | F.foot
const pt = (r: number, c: number): LL => [(Y + r * GAP) / 1e5, (X + c * GAP) / 1e5]
type Change = Partial<RoadEdge> | null
function town(change: (a: number, b: number) => Change = () => ({}), bans: Ban[] = [], split = false) {
  const edges: RoadEdge[] = []
  const add = (r: number, c: number, r2: number, c2: number, name: string) => {
    const a = r * N + c, b = r2 * N + c2, x = change(a, b)
    if (x) edges.push({ a, b, kind: 6, flags: ALL, name, pts: [[Y + r * GAP, X + c * GAP], [Y + r2 * GAP, X + c2 * GAP]], ...x })
  }
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { if (c < N - 1) add(r, c, r, c + 1, `Row ${r}`); if (r < N - 1) add(r, c, r + 1, c, `Column ${c}`) }
  const g = new Graph(N * N, 13), id = (a: number, b: number) => edges.findIndex(e => e.a === a && e.b === b)
  if (split) { g.add(pack(20, edges.slice(20), [])); g.add(pack(0, edges.slice(0, 20), bans)) } else g.add(pack(0, edges, bans))
  return { g, id }
}
const calm = { places: [], avoid: [] }
const go = (g: Graph, from: LL, to: LL, mode: Mode = 'car', mood: ConstructorParameters<typeof Router>[2] = calm, weight = 0) => new Router(g, mode, mood).find(from, to, weight)?.route
const through = (shape: LL[] | undefined, r: number, c: number) => !!shape?.some(p => dist(p, pt(r, c)) < 5)

describe('road files', () => {
  it('survive packing, even split over files loaded in any order', () => {
    const { g } = town(undefined, [], true)
    expect(g.nodes).toBe(25); expect(g.edges).toBe(40); expect(g.names).toContain('Column 4')
    for (let e = 0; e < g.edges; e++) expect(g.len[e]).toBeCloseTo(e < 0 ? 0 : dist(g.shape(2 * e)[0], g.shape(2 * e)[1]), -1)
    expect(go(g, pt(0, 0), pt(4, 4))!.km).toBeCloseTo(4 * (dist(pt(0, 0), pt(0, 1)) + dist(pt(0, 0), pt(1, 0))) / 1000, 1)
  })
  it('finds the closest road and its name', () => {
    const { g } = town(), p: LL = [pt(2, 0)[0] + 0.0001, (X + 90) / 1e5]
    const n = g.nearest(p, () => true)!
    expect(n.off).toBeCloseTo(11, 0); expect(n.along).toBeCloseTo(g.len[n.edge] / 2, 0); expect(nameAt(g, p)).toBe('Row 2')
    expect(nameAt(g, [13.5, 77.6])).toBe('')
  })
})

describe('routes', () => {
  it('start and end where asked, part way along a street', () => {
    const { g } = town(), a: LL = [pt(0, 0)[0], (X + 90) / 1e5], b: LL = [pt(4, 0)[0], (X + 90) / 1e5], r = go(g, a, b)!
    expect(dist(r.shape[0], a)).toBeLessThan(2); expect(dist(r.shape.at(-1)!, b)).toBeLessThan(2)
    const ms = measure(r.shape); expect(r.km * 1000).toBeCloseTo(ms.at(-1)!, -1)
  })
  it('work within a single street, both ways', () => {
    const { g } = town(), a: LL = [pt(2, 2)[0], (X + 2 * GAP + 40) / 1e5], b: LL = [pt(2, 2)[0], (X + 2 * GAP + 140) / 1e5]
    for (const r of [go(g, a, b)!, go(g, b, a)!]) { expect(r.km * 1000).toBeCloseTo(108, -1); expect(r.steps).toHaveLength(2) }
  })
  it('respect one-way streets for vehicles but not for walkers', () => {
    const { g } = town((a, b) => a < 5 && b < 5 ? { flags: F.carB | F.twoB | F.foot } : {}) // row 0 runs west only
    expect(go(g, pt(0, 0), pt(0, 4))!.km).toBeGreaterThan(go(g, pt(0, 4), pt(0, 0))!.km + 0.3)
    expect(go(g, pt(0, 0), pt(0, 4), 'walk')!.km).toBeCloseTo(0.78, 1)
  })
  it('respect forbidden turns, also when the two roads are in different files', () => {
    const from = pt(2, 0), to = pt(4, 2), only = (a: number, b: number): Change => [[10, 11], [11, 12], [12, 17], [17, 22]].some(([x, y]) => x === a && y === b) || (a === 12 && b === 13) || (a === 13 && b === 18) || (a === 17 && b === 18) ? {} : null
    const free = town(only), way = go(free.g, from, to)!
    const banned = town(only, [[free.id(11, 12), 12, free.id(12, 17)]]), round = go(banned.g, from, to)!
    expect(through(way.shape, 2, 3)).toBe(false); expect(through(round.shape, 2, 3)).toBe(true)
    expect(through(go(banned.g, from, to, 'walk')!.shape, 2, 3)).toBe(false)
    const all = town(), split = town(undefined, [[all.id(0, 1), 1, all.id(1, 6)]], true)
    expect(split.g.bans.size).toBe(1)
  })
  it('never turn back mid-street', () => {
    const { g } = town(), r = go(g, pt(0, 0), pt(4, 4))!
    expect(r.steps.some(s => /U-turn/.test(s.text))).toBe(false)
  })
  it('use a private road only to reach something on it', () => {
    const { g } = town((a, b) => a === 11 && b === 12 ? { kind: 6 | K.priv } : {})
    expect(go(g, pt(2, 0), pt(2, 4))!.steps.some(s => s.text.startsWith('Turn'))).toBe(true)
    const inside: LL = [pt(2, 1)[0], (X + 1.5 * GAP) / 1e5]; expect(dist(go(g, pt(2, 0), inside)!.shape.at(-1)!, inside)).toBeLessThan(2)
  })
  it('go through lively streets when asked, and around reported ones', () => {
    const { g } = town(), from = pt(0, 0), to = pt(4, 4)
    const busy = Array.from({ length: 5 }, (_, r) => Array.from({ length: 4 }, (_, k) => ({ at: [pt(r, 0)[0] + k * 0.0004, pt(r, 0)[1]] as LL, worth: 5 }))).flat().concat(Array.from({ length: 17 }, (_, k) => ({ at: [pt(4, 0)[0], pt(4, 0)[1] + k * 0.00045] as LL, worth: 5 })))
    expect(through(go(g, from, to, 'walk', { places: busy, avoid: [] }, 2.5)!.shape, 4, 0)).toBe(true)
    expect(through(go(g, from, pt(0, 4), 'walk', { places: [], avoid: [pt(0, 2)] }, 2.5)!.shape, 0, 2)).toBe(false)
    expect(through(go(g, from, pt(0, 4), 'walk')!.shape, 0, 2)).toBe(true)
  })
  it('offer real alternatives, fastest first', () => {
    const { g } = town(), found = options(new Router(g, 'car', calm), pt(0, 0), pt(4, 4))
    expect(found.length).toBe(4); expect(Math.min(...found.map(r => r.seconds))).toBe(found[0].seconds)
  })
  it('give nothing when there is no way there', () => {
    const { g } = town((a, b) => b >= 20 && a < 20 ? null : {})
    expect(go(g, pt(0, 0), pt(4, 4))).toBeUndefined(); expect(go(g, [12, 77], pt(4, 4))).toBeUndefined()
  })
  it('measure time on main roads', () => {
    const { g } = town((a, b) => a < 5 && b < 5 ? { kind: KINDS.indexOf('primary') } : {})
    const r = go(g, pt(0, 0), pt(1, 4))!; expect(r.main).toBeGreaterThan(0.7); expect(r.main).toBeLessThan(0.9)
  })
})

describe('directions', () => {
  it('name the turn, the street and the side', () => {
    const { g } = town((a, b) => (a < 5 && b < 5) || (a % 5 === 4 && b % 5 === 4) ? {} : null), r = go(g, pt(0, 0), pt(3, 4))!
    expect(r.steps.map(s => s.text)).toEqual(['Head east on Row 0', 'Turn left onto Column 4', 'You’ve reached your destination'])
    const full = town().g, s = go(full, pt(0, 0), pt(0, 3))!
    expect(s.steps[0].text).toBe('Head east on Row 0'); expect(s.steps.at(-1)!.type).toBe(STEP.end)
    // A bend with one way to go and the same name is nothing to announce
    expect(go(town((a, b) => (a < 5 && b < 5) || (a % 5 === 4 && b % 5 === 4) ? { name: 'Ring Road' } : null).g, pt(0, 0), pt(3, 4))!.steps).toHaveLength(2)
    const l = go(town((a, b) => a % 5 === 4 ? { kind: 2 } : a >= 5 ? { kind: 8 } : {}).g, pt(0, 0), pt(3, 4))!
    expect(l.steps.map(x => x.text)).toEqual(['Head east on Row 0', 'Turn left onto Column 4', 'You’ve reached your destination'])
    expect(go(g, pt(3, 4), pt(0, 0))!.steps.map(x => x.text)).toEqual(['Head south on Column 4', 'Turn right onto Row 0', 'You’ve reached your destination'])
  })
  it('add up to the whole route', () => {
    const r = go(town().g, pt(0, 0), pt(4, 3))!
    expect(r.steps.reduce((s, x) => s + x.km, 0)).toBeCloseTo(r.km, 1); expect(r.steps.every(s => s.at === r.shape[s.index])).toBe(true)
  })
  it('treat a divided road as one turn', () => {
    // North along x=0, then right across a road drawn as two lines 20 m apart
    const E: RoadEdge[] = [], add = (a: number, b: number, p: [number, number], q: [number, number], name: string) => E.push({ a, b, kind: 3, flags: ALL, name, pts: [[Y + p[0], X + p[1]], [Y + q[0], X + q[1]]] })
    add(0, 1, [0, 0], [300, 0], 'First'); add(1, 2, [300, 0], [320, 0], ''); add(2, 3, [320, 0], [320, 400], 'Second'); add(1, 4, [300, 0], [300, -400], 'Second'); add(2, 5, [320, 0], [600, 0], 'First')
    const g = new Graph(6, 13); g.add(pack(0, E, []))
    const r = go(g, [Y / 1e5, X / 1e5], [(Y + 320) / 1e5, (X + 400) / 1e5])!
    expect(r.steps.map(s => s.text)).toEqual(['Head north on First', 'Turn right onto Second', 'You’ve reached your destination'])
  })
})
