import { MessageSquareWarning, Phone, PhoneOff, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { LL } from '../../shared/types.ts'
import { api } from '../api.ts'
import { set, useStore } from '../store.ts'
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

export function SosScreen({ at, onClose }: { at: LL | null; onClose: () => void }) {
  const s = useStore(), [pos, setPos] = useState(at), [told, setTold] = useState<'sending' | 'failed' | number | null>(s.trip?.id ? 'sending' : null)
  const [loud, setLoud] = useState(false), stop = useRef<(() => void) | null>(null), box = useRef<HTMLDialogElement>(null)
  const trip = s.trip
  useEffect(() => { box.current!.showModal(); return () => stop.current?.() }, [])
  useEffect(() => { if (at) setPos(at) }, [at])
  useEffect(() => { if (!pos) locate().then(p => setPos([p.coords.latitude, p.coords.longitude])).catch(() => {}) }, [])
  useEffect(() => {
    if (!trip) return
    set({ trip: { ...trip, sos: true } })
    if (!trip.id) return
    let live = true, timer = 0
    // Keep trying: a dead spot is exactly where this matters
    const go = () => api.sos(trip.id!, trip.secret!, at ?? undefined).then(r => live && setTold(r.watchers)).catch(() => { if (live) { setTold('failed'); timer = window.setTimeout(go, 5000) } })
    void go()
    return () => { live = false; clearTimeout(timer) }
  }, [])
  const text = `I need help.${pos ? ` I'm here: ${mapsLink(pos)}` : ''}${trip?.id ? ` Live location: ${shareUrl(trip.id)}` : ''} Please call me now.${s.name ? ` - ${s.name}` : ''}`
  const safe = async () => {
    if (trip) { set({ trip: { ...s.trip!, sos: false } }); if (trip.id) await api.clear(trip.id, trip.secret!).catch(() => {}) }
    onClose()
  }
  return <dialog ref={box} className="emergency" aria-label="Emergency" onCancel={e => e.preventDefault()}>
    <h1>Get help now</h1>
    <p role="status">{told === 'sending' ? 'Alerting the people watching your trip…' : told === 'failed' ? 'No connection. Still trying to alert your watchers. Call or text now.' : typeof told === 'number' && told > 0 ? `Alert sent to ${told} ${told === 1 ? 'person' : 'people'} watching your trip.` : typeof told === 'number' ? 'Your live link now shows SOS, but nobody has turned on alerts. Call or text now.' : 'Call for help, or text your people with your location.'}</p>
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
