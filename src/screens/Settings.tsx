import { Briefcase, Home, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { CITIES } from '../plan.ts'
import { set, useStore } from '../store.ts'
import { phone } from '../util.ts'
import { Sheet } from '../ui/bits.tsx'
import { SpotPicker } from '../ui/SpotPicker.tsx'

export function Settings({ onClose }: { onClose: () => void }) {
  const s = useStore(), [name, setName] = useState(''), [num, setNum] = useState(''), [err, setErr] = useState(''), [pick, setPick] = useState<'home' | 'work' | null>(null)
  const add = (e: React.FormEvent) => {
    e.preventDefault()
    const p = phone(num)
    if (!name.trim()) return setErr('Add their name.')
    if (!p) return setErr('Enter a 10-digit mobile number, or include the country code.')
    if (s.contacts.some(c => c.phone === p)) return setErr('That number is already on your list.')
    set({ contacts: [...s.contacts, { name: name.trim(), phone: p }] }); setName(''); setNum(''); setErr('')
  }
  if (pick) return <SpotPicker title={pick === 'home' ? 'Where is home?' : 'Where is work?'} here onClose={() => setPick(null)} onDone={v => { set({ [pick]: v }); setPick(null) }} />
  return <Sheet title="Your safety setup" onClose={onClose}>
    <h3>Trusted contacts</h3>
    <p className="dim">You choose who gets each trip link. SOS writes a text to everyone here.</p>
    <ul className="rows">{s.contacts.map(c => <li key={c.phone} className="row"><span><b>{c.name}</b><small>{c.phone}</small></span><button className="icon" aria-label={`Remove ${c.name}`} onClick={() => set({ contacts: s.contacts.filter(x => x !== c) })}><Trash2 /></button></li>)}</ul>
    {s.contacts.length < 5 && <form className="add" onSubmit={add} noValidate>
      <label>Name<input id="contact-name" autoComplete="off" value={name} onChange={e => setName(e.target.value)} maxLength={30} /></label>
      <label>Mobile number<input id="contact-phone" type="tel" autoComplete="off" value={num} onChange={e => setNum(e.target.value)} /></label>
      {err && <p className="error" role="alert">{err}</p>}
      <button className="btn light"><Plus />Add contact</button>
    </form>}
    <h3>You</h3>
    <label>Your name, as contacts will see it<input id="my-name" value={s.name} maxLength={40} onChange={e => set({ name: e.target.value })} /></label>
    <label>Who the pretend call is from<input id="caller" value={s.caller} maxLength={30} onChange={e => set({ caller: e.target.value })} /></label>
    <h3>Saved places</h3>
    <ul className="rows">{(['home', 'work'] as const).map(k => <li key={k} className="row">{k === 'home' ? <Home /> : <Briefcase />}<button className="grow" onClick={() => setPick(k)}><b>{k === 'home' ? 'Home' : 'Work'}</b><small>{s[k]?.name ?? 'Add address'}</small></button>{s[k] && <button className="icon" aria-label={`Remove ${k}`} onClick={() => set({ [k]: null })}><Trash2 /></button>}</li>)}</ul>
    <h3>City</h3>
    <label>Search and map area<select id="city" value={s.city} onChange={e => set({ city: e.target.value })}>{CITIES.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <p className="dim">All of this stays on this phone.</p>
  </Sheet>
}
