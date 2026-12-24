/// <reference lib="webworker" />
// Routes and searches on the phone itself, off the main thread so the screen stays smooth
import { dist } from '../shared/geo.ts'
import { Finder } from '../shared/find.ts'
import { Graph, TILE } from '../shared/graph.ts'
import { nameAt, options, Router, type Mood } from '../shared/route.ts'
import type { LL, Mode } from '../shared/types.ts'

export interface GeoCity { id: string; name: string; bbox: number[] }
export type Ask =
  | { op: 'routes'; city: GeoCity; from: LL; to: LL; mode: Mode; mood: Mood }
  | { op: 'search'; city: GeoCity; q: string; near: LL }
  | { op: 'name'; city: GeoCity; at: LL }

interface Index { stamp: string; nodes: number; tiles: string[] }
class City {
  private graph: Graph; private have = new Map<string, Promise<void>>(); private finder?: Promise<Finder>
  private constructor(private city: GeoCity, private index: Index) { this.graph = new Graph(index.nodes, (city.bbox[0] + city.bbox[2]) / 2) }
  static async open(city: GeoCity, fresh: boolean) {
    const r = await fetch(`/data/${city.id}/index.json${fresh ? `?${Date.now()}` : ''}`)
    if (!r.ok) throw new Error('index')
    return new City(city, await r.json() as Index)
  }
  /** Files sit in a folder named after their contents, so files from two versions are never mixed */
  private async bytes(name: string) {
    const r = await fetch(`/data/${this.city.id}/${this.index.stamp}/${name}.bin`)
    if (!r.ok || /html/.test(r.headers.get('content-type') ?? '')) throw new Error(`missing ${name}`)
    return new Uint8Array(await new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
  }
  private load(names: string[]) {
    return Promise.all(names.map(n => {
      let p = this.have.get(n)
      if (!p) { p = this.bytes(n).then(b => this.graph.add(b)); p.catch(() => this.have.delete(n)); this.have.set(n, p) }
      return p
    }))
  }
  private tiles([s, w, n, e]: number[]) {
    const f = (x: number) => Math.floor(x / TILE + 1e-9)
    return this.index.tiles.filter(k => { const [y, x] = k.split('_').map(Number); return y >= f(s) && y <= f(n) && x >= f(w) && x <= f(e) })
  }
  private around = (p: LL, r: number) => this.tiles([p[0] - r, p[1] - r, p[0] + r, p[1] + r])
  find() {
    if (!this.finder) { this.finder = this.bytes('find').then(b => new Finder(new TextDecoder().decode(b), this.city.name)); this.finder.catch(() => { this.finder = undefined }) }
    return this.finder
  }
  async routes(from: LL, to: LL, mode: Mode, mood: Mood) {
    const pad = Math.max(0.008, dist(from, to) / 111_000 * 0.15)
    const all = this.tiles([Math.min(from[0], to[0]) - pad, Math.min(from[1], to[1]) - pad, Math.max(from[0], to[0]) + pad, Math.max(from[1], to[1]) + pad])
    // A longer drive runs on main roads, so side streets only matter near its ends
    const ends = mode === 'walk' || dist(from, to) < 5000 ? all : [...new Set([...this.around(from, 0.012), ...this.around(to, 0.012)])]
    await this.load(['main', ...ends])
    const found = options(new Router(this.graph, mode, mood), from, to)
    if (found.length || ends === all) return found
    await this.load(all)
    return options(new Router(this.graph, mode, mood), from, to)
  }
  async name(at: LL) {
    const [finder] = await Promise.all([this.find(), this.load(['main', ...this.around(at, 0.003)])])
    const hit = finder.beside(at)
    if (hit) return hit
    const area = finder.areaAt(at), road = nameAt(this.graph, at)
    return road || area ? { name: road ? `Near ${road}` : area, area: [road ? area : '', this.city.name].filter(Boolean).join(', '), at } : null
  }
}

const open = new Map<string, Promise<City>>()
async function answer(a: Ask, fresh = false): Promise<unknown> {
  if (fresh || !open.has(a.city.id)) open.set(a.city.id, City.open(a.city, fresh))
  try {
    const c = await open.get(a.city.id)!
    return a.op === 'routes' ? await c.routes(a.from, a.to, a.mode, a.mood) : a.op === 'search' ? (await c.find()).search(a.q, a.near) : await c.name(a.at)
  } catch (e) {
    open.delete(a.city.id)
    // The city's files may have been replaced since this phone last looked
    if (!fresh) return answer(a, true)
    throw e
  }
}
self.onmessage = async (e: MessageEvent<{ id: number; ask: Ask }>) => {
  const { id, ask } = e.data
  try { self.postMessage({ id, ok: await answer(ask) }) } catch (x) { self.postMessage({ id, error: String((x as Error).stack ?? x) }) }
}
