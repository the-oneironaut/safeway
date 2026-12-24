import type { LL } from './types.ts'
export interface Found { name: string; area: string; at: LL }
interface Feature { geometry: { coordinates: LL }; properties: Record<string, string> }

export function searchUrl(base: string, q: string, at: LL, box: number[] = []) {
  const p = new URLSearchParams({ q, lat: `${at[0]}`, lon: `${at[1]}`, limit: '7', lang: 'en' })
  if (box.length === 4 && box.every(Number.isFinite)) p.set('bbox', `${box[1]},${box[0]},${box[3]},${box[2]}`)
  return `${base}/api/?${p}`
}
export const reverseUrl = (base: string, at: LL) => `${base}/reverse?${new URLSearchParams({ lat: `${at[0]}`, lon: `${at[1]}`, lang: 'en' })}`

/** The free search service turns away some requests, so a refusal is worth another go */
export async function findPlaces(url: string, tries = 3, headers: Record<string, string> = {}): Promise<Found[]> {
  let status = 0
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise(r => setTimeout(r, 150 * i))
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(5000) }).catch(() => null)
    if (r?.ok) return parse((await r.json() as { features: Feature[] }).features)
    status = r?.status ?? 0
  }
  throw new Error(`search ${status}`)
}
function parse(features: Feature[]): Found[] {
  const seen = new Set<string>()
  return features.map(f => {
    const p = f.properties, name = p.name ?? [p.housenumber, p.street].filter(Boolean).join(' ')
    const area = [...new Set([p.street, p.district, p.city ?? p.county])].filter(x => x && x !== name).join(', ')
    return { name: name || area, area, at: [f.geometry.coordinates[1], f.geometry.coordinates[0]] as LL }
  }).filter(p => { const k = p.name + p.area; if (!p.name || seen.has(k)) return false; seen.add(k); return true })
}
