import { MessageSquareWarning, Phone, PhoneOff, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { LL } from '../../shared/types.ts'
import { api } from '../api.ts'
import { cityAt, placesIn } from '../plan.ts'
import { chosenLinks, get, set, toldNames, useStore } from '../store.ts'
import { HELP } from '../../shared/score.ts'
import { mapsLink, shareUrl, sms } from '../util.ts'
import { ring, siren, unlock } from './sound.ts'
import { locate } from './SpotPicker.tsx'

const HOLD = 1200
/** Hold to trigger, so a pocket can't set it off. Keyboard and screen readers activate it directly. */
export function SosButton({ onFire, big }: { onFire: () => void; big?: boolean }) {
  const [on, setOn] = useState(false), t = useRef(0), fired = useRef(false)
  const start = () => { fired.current = false; setOn(true); t.current = window.setTimeout(() => { fired.current = true; setOn(false); navigator.vibrate?.(300); onFire() }, HOLD) }
  const stop = () => { clearTimeout(t.current); setOn(false) }
  useEffect(() => () => clearTimeout(t.current), [])
  return <button className={`sos${big ? ' big' : ''}${on ? ' on' : ''}`} aria-label="SOS, press and hold" onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={e => e.preventDefault()} onClick={e => { if (e.detail === 0 && !fired.current) onFire() }}>
    <span>SOS</span>{big && <small>Press and hold</small>}
  </button>
}

async function helpNear(p: LL) {
  const c = cityAt(p)
  if (!c) return []
  return placesIn(c, [p[0] - 0.03, p[1] - 0.03, p[0] + 0.03, p[1] + 0.03]).then(a => a.places.filter(x => HELP.has(x.cat)).slice(0, 400)).catch(() => [])
}

export function SosScreen({ at, onClose }: { at: LL | null; onClose: () => void }) {
  const s = useStore(), [pos, setPos] = useState(at), [told, setTold] = useState<'sending' | 'failed' | number | null>(null)
  const [loud, setLoud] = useState(false), stop = useRef<(() => void) | null>(null), box = useRef<HTMLDialogElement>(null)
  const trip = s.trip
  useEffect(() => { box.current!.showModal(); return () => stop.current?.() }, [])
  useEffect(() => { if (at) setPos(at) }, [at])
  useEffect(() => { if (!pos) locate().then(p => setPos([p.coords.latitude, p.coords.longitude])).catch(() => {}) }, [])
  useEffect(() => {
    let live = true, timer = 0
    const links = chosenLinks(true)
    if (!trip && !links.length) return
    if (trip) set({ trip: { ...trip, sos: true } })
    setTold('sending')
    // Keep trying: a dead spot is exactly where this matters
    const go = async () => {
      try {
        const t = get().trip
        if (t?.id) { const r = await api.sos(t.id, t.secret!, at ?? undefined, links, get().key); if (live) setTold(r.watchers); return }
        // No shared trip yet: open one here and now, already marked as an SOS
        const p: LL = at ?? await locate().then((g): LL => [g.coords.latitude, g.coords.longitude])
        if (!live) return
        const now = Date.now(), dest = t?.dest ?? { name: 'a safe place', at: p }, shape = t?.shape ?? [p, p], etaAt = Math.max(t?.etaAt ?? 0, now + 2 * 3600_000)
        const r = await api.start({ name: get().name, dest: dest.name, destAt: dest.at, shape, mode: t?.mode ?? 'walk', etaAt, links, sos: true }, get().key)
        const base = get().trip ?? { dest, mode: 'walk' as const, shape, steps: [], km: 0, seconds: 0, quiet: [], help: await helpNear(p), startedAt: now, etaAt, emergency: true }
        if (!live) { void api.end(r.id, r.secret, false).catch(() => {}); return }
        set({ trip: { ...base, id: r.id, secret: r.secret, sos: true, told: toldNames(r.told) } })
        setTold(r.told.length)
      } catch { if (live) { setTold('failed'); timer = window.setTimeout(go, 5000) } }
    }
    void go()
    return () => { live = false; clearTimeout(timer) }
  }, [])
  const text = `I need help.${pos ? ` I'm here: ${mapsLink(pos)}` : ''}${trip?.id ? ` Live location: ${shareUrl(trip.id)}` : ''} Please call me now.${s.name ? ` - ${s.name}` : ''}`
  const safe = async () => {
    const t = get().trip
    if (t) { set({ trip: { ...t, sos: false } }); if (t.id) await api.clear(t.id, t.secret!).catch(() => {}) }
    onClose()
  }
  return <dialog ref={box} className="emergency" aria-label="Emergency" onCancel={e => e.preventDefault()}>
    <h1>Get help now</h1>
    <p role="status">{told === 'sending' ? 'Alerting your people…' : told === 'failed' ? 'The alert hasn’t gone out. Still trying. Call or text now.' : typeof told === 'number' && told > 0 ? `Alert sent to ${told} ${told === 1 ? 'person' : 'people'}, with your live location.` : typeof told === 'number' ? 'Nobody has alerts turned on, so no one has been told. Call or text now.' : 'Call for help, or text your people with your location.'}</p>
    <a className="btn danger huge" href="tel:112"><Phone />Call 112</a>
    {s.contacts.length > 0
      ? <a className="btn light huge" href={sms(s.contacts, text)}><MessageSquareWarning />Text {s.contacts.length === 1 ? s.contacts[0].name : `all ${s.contacts.length} contacts`}</a>
      : <p className="note">You have no trusted contacts yet. Add them from the home screen once you’re safe.</p>}
    {s.contacts.length > 0 && <div className="pair">{s.contacts.slice(0, 2).map(c => <a key={c.phone} className="btn ghost" href={`tel:${c.phone}`}><Phone />{c.name}</a>)}</div>}
    <div className="pair">
      <a className="btn ghost" href="tel:181"><Phone />Women’s helpline 181</a>
      <button className="btn ghost" aria-pressed={loud} onClick={() => { if (stop.current) { stop.current(); stop.current = null; setLoud(false) } else { stop.current = siren(); setLoud(true) } }}>{loud ? <VolumeX /> : <Volume2 />}{loud ? 'Stop siren' : 'Loud siren'}</button>
    </div>
    <button className="btn quiet" onClick={safe}>I’m safe, cancel SOS</button>
  </dialog>
}

const LINES = ['“Yeah, I’m almost there. Two minutes.”', '“I can see you on the map, right?”', '“Come downstairs, I’m at the corner.”', '“Stay on the phone with me.”']
export function FakeCall({ delay, onClose }: { delay: number; onClose: () => void }) {
  const { caller } = useStore(), [phase, setPhase] = useState<'wait' | 'ring' | 'talk'>(delay ? 'wait' : 'ring'), [sec, setSec] = useState(0)
  useEffect(() => { unlock(); if (phase !== 'wait') return; const t = setTimeout(() => setPhase('ring'), delay * 1000); return () => clearTimeout(t) }, [phase])
  useEffect(() => phase === 'ring' ? ring() : undefined, [phase])
  useEffect(() => { if (phase !== 'talk') return; const t = setInterval(() => setSec(x => x + 1), 1000); return () => clearInterval(t) }, [phase])
  if (phase === 'wait') return <div className="toast" role="status">{caller} will call in {delay} seconds. Keep Safeway open.<button onClick={onClose}>Cancel</button></div>
  return <div className="call" role="dialog" aria-modal="true" aria-label={`Call from ${caller}`}>
    <div><h1>{caller}</h1><p>{phase === 'ring' ? 'Incoming call' : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`}</p></div>
    {phase === 'talk' && <p className="script">{LINES[Math.floor(sec / 8) % LINES.length]}</p>}
    <div className="call-btns">
      <button className="round red" aria-label={phase === 'ring' ? 'Decline' : 'End call'} onClick={onClose}><PhoneOff /></button>
      {phase === 'ring' && <button className="round green" aria-label="Answer" onClick={() => setPhase('talk')}><Phone /></button>}
    </div>
  </div>
}
