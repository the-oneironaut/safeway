import { dist } from './geo.ts'
import type { LL } from './types.ts'
export interface Found { name: string; area: string; at: LL }

/** What a result is, with how likely someone is to mean it when names are alike. Order is used by the files. */
export const SORTS: [label: string, weight: number][] = [
  ['Area', 1], ['Station', 0.95], ['Road', 0.62], ['Hospital', 0.6], ['Mall', 0.7], ['College', 0.55], ['Office', 0.4], ['Apartments', 0.45], ['Hotel', 0.4], ['Park', 0.5],
  ['Bus stop', 0.42], ['Food', 0.3], ['Pharmacy', 0.35], ['Clinic', 0.3], ['Fuel', 0.3], ['Police or fire', 0.5], ['Shop', 0.3], ['Place of worship', 0.4], ['School', 0.42], ['Landmark', 0.6], ['Building', 0.4], ['Bank or ATM', 0.25], ['Place', 0.3], ['Airport', 1],
]
const WORDS: Record<string, string> = { rd: 'road', st: 'street', stn: 'station', opp: 'opposite', govt: 'government', univ: 'university', hosp: 'hospital', apts: 'apartments', apt: 'apartments', apartment: 'apartments', blr: 'bengaluru', bangalore: 'bengaluru', bombay: 'mumbai', madras: 'chennai', calcutta: 'kolkata', centre: 'center', jn: 'junction', intl: 'international', feet: 'ft' }

/** Names everyone uses that the map spells out */
const KNOWN: Record<string, string> = { 'rr nagar': 'rajarajeshwari nagar', cp: 'connaught place', omr: 'old mahabalipuram road', ecr: 'east coast road', gurgaon: 'gurugram', gurugram: 'gurugram', 'nh 8': 'nh 48' }

/** Lower case, no accents or punctuation, initials joined ("M.G. Road" is "mg road"), common short forms spelled out */
export function words(s: string): string[] {
  const parts = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’`]/g, '').replace(/(\d+)(st|nd|rd|th)\b/g, '$1').replace(/&/g, ' and ').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)
  const out: string[] = []
  let initials = ''
  for (const p of parts) {
    if (p.length === 1 && /[a-z]/.test(p)) { initials += p; continue }
    if (initials) { out.push(initials); initials = '' }
    out.push(WORDS[p] ?? p)
  }
  if (initials) out.push(initials)
  return out
}
/** Folds the ways one Indian name gets spelled in English: Jayanagara/Jaynagar, Whitefeild/Whitefield, Vijaya/Vijaia */
export const fold = (w: string) => /^[a-z]+$/.test(w) ? w.replace(/ph/g, 'f').replace(/([bcdgjkpst])h/g, '$1').replace(/w/g, 'v').replace(/z/g, 'j').replace(/ck|q/g, 'k').replace(/ee|ie|ei/g, 'i').replace(/oo|ou/g, 'u').replace(/y(?=[aeiou])/g, 'i').replace(/(.)\1+/g, '$1').replace(/(?<=.{3})[aeu]$/, '') : w

/** Whether a is within `max` single-letter slips of the start of b */
export function near(a: string, b: string, max: number) {
  if (a[0] !== b[0]) return false // slips on the first letter are rare, and this keeps the search quick
  let row = Array.from({ length: b.length + 1 }, (_, i) => i), old = row
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    let low = i
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, old[j - 2] + 1)
      next.push(v); if (v < low) low = v
    }
    if (low > max) return false
    old = row; row = next
  }
  return Math.min(...row) <= max
}

const LABELS = SORTS.map(([l]) => words(l))

/** `ids` are positions in the list of distinct words, the entry's own name first */
interface Entry { name: string; sort: number; area: number; at: LL; ids: number[]; own: number; joined: string; initials: string }
/** One line per place: name, sort, area number, lat, lon, other names. The first line lists the areas. */
export class Finder {
  readonly entries: Entry[] = []
  private areas: string[]; private areaIds: number[][]; private city: string
  private vocab: string[] = []; private folds: string[] = []; private known = new Map<string, number>()
  constructor(text: string, city: string) {
    this.city = city
    const lines = text.split('\n')
    this.areas = lines[0].split('\t'); this.areaIds = this.areas.map(a => this.ids(a))
    let y = 0, x = 0
    for (let i = 1; i < lines.length; i++) {
      const [name, sort, area, la, lo, also] = lines[i].split('\t')
      y += +la; x += +lo
      const own = words(name), ids = own.map(w => this.id(w))
      if (also) for (const n of also.split('|')) ids.push(...this.ids(n))
      this.entries.push({ name, sort: +sort, area: +area, at: [y / 1e5, x / 1e5], ids, own: own.length, joined: own.join(''), initials: own.length > 2 ? own.filter(w => w !== 'of' && w !== 'and').map(w => w[0]).join('') : '' })
    }
  }
  private id(w: string) { let i = this.known.get(w); if (i === undefined) { this.known.set(w, i = this.vocab.length); this.vocab.push(w); this.folds.push(fold(w)) } return i }
  private ids(s: string) { return words(s).map(w => this.id(w)) }
  private show(e: Entry): Found { return { name: e.name, area: [...new Set([e.sort !== 0 && e.sort !== 2 && e.sort !== 22 ? SORTS[e.sort][0] : '', this.areas[e.area] === e.name ? '' : this.areas[e.area] ?? '', this.city])].filter(Boolean).join(', '), at: e.at } }

  /** How well each distinct word fits one typed word, from 0 to 1 */
  private fit(w: string) {
    const f = fold(w), out = new Float32Array(this.vocab.length)
    this.vocab.forEach((o, i) => {
      const g = this.folds[i]
      out[i] = o === w ? 1 : o.startsWith(w) ? 0.86 : f.length > 2 && g.startsWith(f) ? (g === f ? 0.84 : 0.76) : f.length > 3 && near(f, g, f.length > 7 ? 2 : 1) ? 0.68 : 0
    })
    return out
  }
  search(q: string, close: LL, max = 7): Found[] {
    const typed = words(KNOWN[words(q).join(' ')] ?? q)
    if (!typed.length) return []
    const fits = typed.map(w => this.fit(w)), joined = typed.join(''), kinds = typed.map(w => LABELS.map(l => w.length > 2 && l.some(x => x.startsWith(w))))
    const inArea = fits.map(fit => this.areaIds.map(ids => ids.some(i => fit[i] >= 0.76)))
    const hits: { e: Entry; score: number }[] = []
    for (const e of this.entries) {
      let sum = 0, extra = 0, short = false, guess = false
      for (let t = 0; t < typed.length; t++) {
        const fit = fits[t]
        let best = 0
        // Other names count for a little less than the main one
        for (let k = 0; k < e.ids.length; k++) { const v = fit[e.ids[k]] * (k < e.own ? 1 : 0.9); if (v > best) best = v }
        // "phoenix mall", "andheri station": the kind of place, even if its name leaves that out
        if (best < 0.75 && t && kinds[t][e.sort]) { best = 0.8; extra++ }
        // "csmt", "bkc"
        if (!best && typed[t].length > 2 && e.initials.startsWith(typed[t]) && typed[t].length >= e.initials.length - 1) { best = 0.85; short = true }
        // "apollo indiranagar" means the one in Indiranagar
        if (!best && e.area >= 0 && inArea[t][e.area]) { best = 0.7; extra++ }
        if (!best) { sum = -1; break }
        if (best <= 0.68 && best > 0.6) guess = true
        sum += best
      }
      if (sum >= 0 && extra === typed.length) continue // in the right area, but nothing else fits
      if (sum < 0) {
        // "tin factory" and "tinfactory", "white field" and "whitefield"
        if (joined.length < 5 || !e.joined.startsWith(joined)) continue
        sum = typed.length * 0.8
      }
      const whole = short ? 1 : Math.min(1, (typed.length - extra) / Math.max(1, e.own)), first = short || fits[0][e.ids[0]] >= 0.68 ? 1 : 0
      // Being close matters for a pharmacy, hardly at all for an area or a station someone names
      const weight = SORTS[e.sort][1], far = Math.min(0.14 - 0.1 * weight, dist(close, e.at) / 1000 * 0.008)
      hits.push({ e, score: sum / typed.length * 0.5 + whole * 0.18 + first * 0.08 + weight * 0.2 - far - (guess ? 0.04 : 0) })
    }
    hits.sort((a, b) => b.score - a.score)
    const out: Entry[] = []
    for (const { e } of hits) {
      if (out.length >= max) break
      if (!out.some(o => o.name.toLowerCase() === e.name.toLowerCase() && (dist(o.at, e.at) < 300 || (o.area === e.area && o.sort === e.sort)))) out.push(e)
    }
    return out.map(e => this.show(e))
  }

  /** The neighbourhood a point is in */
  areaAt(p: LL) {
    let best = '', d = 3000
    for (const e of this.entries) if (e.area >= 0) { const m = dist(p, e.at); if (m < d) { d = m; best = this.areas[e.area] } }
    return best
  }
  /** Something with a name right beside a point */
  beside(p: LL, within = 35) {
    let best: Entry | null = null, d = within
    for (const e of this.entries) if (e.sort !== 0 && e.sort !== 2 && Math.abs(e.at[0] - p[0]) < 0.001) { const m = dist(p, e.at); if (m < d) { d = m; best = e } }
    return best ? this.show(best) : null
  }
}
