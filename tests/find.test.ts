import { describe, expect, it } from 'vitest'
import { Finder, fold, near, SORTS, words } from '../shared/find.ts'
import type { LL } from '../shared/types.ts'

const S = Object.fromEntries(SORTS.map(([n], i) => [n, i])), MID: LL = [12.97, 77.6]
type Row = [name: string, sort: string, area: string, at: LL, also?: string]
const rows: Row[] = [
  ['Koramangala', 'Area', '', [12.935, 77.624]], ['Indiranagar', 'Area', '', [12.978, 77.641]], ['Whitefield', 'Area', '', [12.97, 77.75]], ['Jayanagar', 'Area', '', [12.93, 77.583]],
  ['Koramangala Police Station', 'Police or fire', 'Koramangala', [12.934, 77.626]], ['Mahatma Gandhi Road', 'Road', 'Indiranagar', [12.975, 77.607], 'M.G. Road'], ['Mahatma Gandhi Road', 'Station', '', [12.9755, 77.6068], 'MG Road'],
  ['Apollo Pharmacy', 'Pharmacy', 'Koramangala', [12.936, 77.62]], ['Apollo Pharmacy', 'Pharmacy', 'Indiranagar', [12.979, 77.64]], ['Apollo Pharmacy', 'Pharmacy', 'Whitefield', [12.971, 77.748]],
  ['100 Feet Road', 'Road', 'Indiranagar', [12.97, 77.641]], ['Bandra West', 'Area', '', [13.09, 77.45]], ['Bhandup West', 'Area', '', [12.971, 77.6]], ['Chhatrapati Shivaji Maharaj Terminus', 'Station', '', [13.09, 77.45]], ['Chhatrapati Shivaji Maharaj Talav', 'Landmark', '', [12.971, 77.6]],
  ['Tin Factory', 'Bus stop', '', [12.997, 77.67]], ['ಮಲ್ಲೇಶ್ವರಂ', 'Area', '', [13.0, 77.57]],
]
const areas = [...new Set(rows.map(r => r[2]).filter(Boolean))]
let y = 0, x = 0
const text = [areas.join('\t'), ...rows.map(([n, s, a, at, also]) => { const la = Math.round(at[0] * 1e5), lo = Math.round(at[1] * 1e5), l = [n, S[s], areas.indexOf(a), la - y, lo - x, ...(also ? [also] : [])].join('\t'); y = la; x = lo; return l })].join('\n')
const f = new Finder(text, 'Bengaluru'), top = (q: string, at = MID) => f.search(q, at)[0]?.name

describe('search', () => {
  it('normalises the way people type', () => {
    expect(words('M.G. Road')).toEqual(['mg', 'road']); expect(words('St. Mark’s Rd, 2nd Stage')).toEqual(['street', 'marks', 'road', '2', 'stage'])
    expect(fold('jaynagara')).toBe(fold('jayanagara').replace('jaia', 'jay')); expect(near('kormangala', 'koramangala', 1)).toBe(true); expect(near('delhi', 'delta', 1)).toBe(false)
  })
  it('puts the area before things named after it', () => { expect(top('koramangala')).toBe('Koramangala'); expect(top('kora')).toBe('Koramangala') })
  it('handles misspellings', () => { for (const q of ['kormangala', 'koramangla', 'koramangalaa', 'koramngala']) expect(top(q), q).toBe('Koramangala'); expect(top('whitefeild')).toBe('Whitefield'); expect(top('white field')).toBe('Whitefield'); expect(top('indranagar')).toBe('Indiranagar'); expect(top('jaynagar')).toBe('Jayanagar') })
  it('knows short names and initials', () => { for (const q of ['mg road', 'm g road', 'MG Rd']) expect(top(q), q).toBe('Mahatma Gandhi Road'); expect(top('100 ft road')).toBe('100 Feet Road'); expect(top('tinfactory')).toBe('Tin Factory') })
  it('picks the branch in the area named, or the closest', () => {
    expect(f.search('apollo indiranagar', MID)[0].area).toContain('Indiranagar'); expect(f.search('whitefield apollo', MID)[0].area).toContain('Whitefield'); expect(f.search('apollo pharmacy', [12.97, 77.75])[0].area).toContain('Whitefield')
    expect(f.search('apollo', [12.98, 77.63])[0].area).toBe('Pharmacy, Indiranagar, Bengaluru')
  })
  it('understands the kind of place and initials', () => { expect(f.search('koramangala police', MID)[0].name).toBe('Koramangala Police Station'); expect(top('apollo medical')).toBeUndefined(); expect(top('mahatma gandhi station')).toBe('Mahatma Gandhi Road') })
  it('never puts a similar name nearby above the right one far away', () => { expect(top('bandra west')).toBe('Bandra West'); expect(top('csmt')).toBe('Chhatrapati Shivaji Maharaj Terminus') })
  it('works in other scripts and finds nothing for nonsense', () => { expect(top('ಮಲ್ಲೇ')).toBe('ಮಲ್ಲೇಶ್ವರಂ'); expect(f.search('qwrtzx', MID)).toEqual([]); expect(f.search('..', MID)).toEqual([]) })
  it('names where you are standing', () => { expect(f.areaAt([12.936, 77.625])).toBe('Koramangala'); expect(f.beside([12.93601, 77.62001])!.name).toBe('Apollo Pharmacy'); expect(f.beside([12.95, 77.6])).toBeNull() })
})
