import type { Category, LL, ReportKind } from '../shared/types.ts'
import type { Contact } from './store.ts'
import { dist, measure, snap } from '../shared/geo.ts'
import type { ActiveTrip } from './store.ts'

const clockFmt = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
export const clock = (t: number) => clockFmt.format(t).replace(/\s?(am|pm)/i, (_, x) => ` ${x.toLowerCase()}`)
export const mins = (s: number) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min` }
export const metres = (m: number) => m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`
export const ago = (t: number, now = Date.now()) => { const s = Math.round((now - t) / 1000); return s < 45 ? 'just now' : s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : `${Math.floor(s / 3600)} h ago` }

/** Reads "HH:MM" as the next time that clock time comes round in India */
export function nextTime(hhmm: string, now = Date.now()) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now)
  const t = Date.parse(`${day}T${hhmm}:00+05:30`)
  return t < now - 60_000 ? t + 86_400_000 : t
}
export const phone = (raw: string) => {
  const d = raw.replace(/[^\d+]/g, '')
  if (d.startsWith('+')) return /^\+\d{8,15}$/.test(d) ? d : null
  const local = d.replace(/^0+/, '')
  return /^[6-9]\d{9}$/.test(local) ? `+91${local}` : /^91[6-9]\d{9}$/.test(local) ? `+${local}` : null
}
const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const isIOS = ios
export const sms = (to: Contact[], text: string) => {
  const n = to.map(c => c.phone).join(',')
  return ios ? `sms:/open?addresses=${n}&body=${encodeURIComponent(text)}` : `sms:${n}?body=${encodeURIComponent(text)}`
}
export const whatsapp = (c: Contact, text: string) => `https://wa.me/${c.phone.replace('+', '')}?text=${encodeURIComponent(text)}`
export const mapsLink = (p: LL) => `https://maps.google.com/?q=${p[0].toFixed(5)},${p[1].toFixed(5)}`
export const directions = (p: LL) => `https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${p[0]},${p[1]}`
export const inviteUrl = (id: string) => `${location.origin}/c/${id}`
export const inviteText = (id: string) => `Will you look out for me when I travel? Open this once and turn on alerts. After that you'll be told automatically when I set off, if I'm late, or if I press SOS: ${inviteUrl(id)}`
export const shareUrl = (id: string) => `${location.origin}/t/${id}`

export const CAT: Record<Category, { label: string; many: string; color: string }> = {
  shop: { label: 'Shop', many: 'Shops', color: '#ffc46b' }, food: { label: 'Food', many: 'Food', color: '#ff9f6e' },
  pharmacy: { label: 'Pharmacy', many: 'Pharmacies', color: '#ff8fc0' }, hospital: { label: 'Hospital', many: 'Hospitals', color: '#8fb8ff' },
  clinic: { label: 'Clinic', many: 'Clinics', color: '#a9c4ea' }, fuel: { label: 'Petrol pump', many: 'Petrol pumps', color: '#79dba6' },
  emergency: { label: 'Police or fire', many: 'Police and fire', color: '#c4a5ff' }, transit: { label: 'Station', many: 'Stations', color: '#6fd8e0' },
  hotel: { label: 'Hotel', many: 'Hotels', color: '#e6d3b8' },
}
export const KIND: Record<ReportKind, { label: string; hint: string }> = {
  dark: { label: 'No street lights', hint: 'Broken or missing lights' }, deserted: { label: 'Deserted stretch', hint: 'Nobody around at night' },
  harassment: { label: 'Harassment', hint: 'Catcalling, staring, touching' }, followed: { label: 'Someone followed me', hint: 'On foot or in a vehicle' },
  blocked: { label: 'Path blocked', hint: 'You are forced off the footpath' },
}

export function progress(trip: ActiveTrip, me: LL) {
  const ms = measure(trip.shape), s = snap(me, trip.shape, ms), total = ms[ms.length - 1]
  const next = trip.steps.find(x => ms[x.index] > s.along + 15) ?? trip.steps[trip.steps.length - 1]
  return { off: s.off, along: s.along, left: total - s.along, next, nextIn: next ? Math.max(0, ms[next.index] - s.along) : 0, quiet: trip.quiet.find(q => q.to > s.along && q.from < s.along + 300), toDest: dist(me, trip.dest.at) }
}
