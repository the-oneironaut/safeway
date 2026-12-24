import { BellRing, Briefcase, ChevronRight, Home, MessageCircleWarning, Plus, Share2, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../api.ts'
import { useLinks } from '../links.ts'
import { CITIES } from '../plan.ts'
import { get, set, useStore, type Contact } from '../store.ts'
import { inviteText, inviteUrl, phone, whatsapp } from '../util.ts'
import { Sheet } from '../ui/bits.tsx'
import { SpotPicker } from '../ui/SpotPicker.tsx'

function ContactRow({ c, state }: { c: Contact; state: ReturnType<ReturnType<typeof useLinks>> }) {
  const [open, setOpen] = useState(false), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  const run = async (f: () => Promise<void>) => { setBusy(true); setMsg(''); try { await f() } catch (e) { setMsg((e as Error).message) } setBusy(false) }
  const patch = (p: Partial<Contact>) => set({ contacts: get().contacts.map(x => x.phone === c.phone ? { ...x, ...p } : x) })
  const invite = () => run(async () => {
    if (!get().name.trim()) { document.getElementById('my-name')?.focus(); throw new Error('Add your name below first, so they know who’s inviting them.') }
    const { id } = await api.invite(get().key, get().name); patch({ link: id }); setOpen(true)
  })
  const remove = () => run(async () => { if (c.link) await api.unlink(get().key, c.link); set({ contacts: get().contacts.filter(x => x.phone !== c.phone) }) })
  const test = () => run(async () => { setMsg((await api.testLink(get().key, c.link!)).sent ? `Test sent. Ask ${c.name} if it arrived.` : 'The test didn’t go through. Send a new invite.') })
  return <li className="contact">
    <div className="row"><span><b>{c.name}</b><small>{c.phone}</small><small className={state === 'on' ? 'good' : ''}>{state === 'on' ? 'Alerts on' : state === 'waiting' ? 'Invite not accepted yet' : state === 'none' ? 'Not connected' : 'Checking…'}</small></span>
      {state === 'none' && <button className="btn primary small" disabled={busy} onClick={invite}>Invite</button>}
      {state === 'waiting' && <button className="btn ghost small" onClick={() => setOpen(!open)}>Send invite</button>}
      {state === 'on' && <button className="btn ghost small" disabled={busy} onClick={test}><BellRing />Test</button>}
      <button className="icon" aria-label={`Remove ${c.name}`} disabled={busy} onClick={remove}><Trash2 /></button></div>
    {open && c.link && state !== 'on' && <div className="stack"><a className="btn light" href={whatsapp(c, inviteText(c.link))} target="_blank" rel="noreferrer">Send on WhatsApp</a><button className="btn ghost" onClick={() => typeof navigator.share === 'function' ? navigator.share({ text: inviteText(c.link!) }).catch(() => {}) : navigator.clipboard.writeText(inviteUrl(c.link!)).then(() => setMsg('Link copied.')).catch(() => prompt('Copy this link', inviteUrl(c.link!)))}><Share2 />Share another way</button></div>}
    {msg && <p className="note" role="status">{msg}</p>}
  </li>
}

/** Accepting an invite here keeps everything in one app, which matters on iPhone where each home-screen icon is separate */
function Watching() {
  const { watching } = useStore(), [link, setLink] = useState(''), [err, setErr] = useState('')
  const open = (e: React.FormEvent) => {
    e.preventDefault()
    const id = link.match(/\/c\/([\w-]{10,40})/)?.[1]
    if (id) location.assign(`/c/${id}`); else setErr('Paste the whole invite message or link.')
  }
  return <>
    <h3>People you look out for</h3>
    {watching.length > 0 && <ul className="rows">{watching.map(w => <li key={w.id}><a className="row plain" href={`/c/${w.id}`}><span><b>{w.name}</b><small>You get their alerts on this phone</small></span><ChevronRight /></a></li>)}</ul>}
    <form className="paste" onSubmit={open} noValidate><label>Got an invite? Paste it here<input id="invite-link" autoComplete="off" value={link} onChange={e => { setLink(e.target.value); setErr('') }} /></label><button className="btn ghost small">Open</button></form>
    {err && <p className="error" role="alert">{err}</p>}
  </>
}

export function Settings({ onClose, onFeedback }: { onClose: () => void; onFeedback: () => void }) {
  const s = useStore(), [name, setName] = useState(''), [num, setNum] = useState(''), [err, setErr] = useState(''), [pick, setPick] = useState<'home' | 'work' | null>(null)
  const state = useLinks()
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
    <p className="dim">Invite each person once. After they turn on alerts, they’re told automatically about your trips and SOS.</p>
    <ul className="rows">{s.contacts.map(c => <ContactRow key={c.phone} c={c} state={state(c.link)} />)}</ul>
    {s.contacts.length > 0 && <p className="dim">SOS also writes a text to everyone here. You press send on that one.</p>}
    {s.contacts.length < 5 && <form className="add" onSubmit={add} noValidate>
      <label>Name<input id="contact-name" autoComplete="off" value={name} onChange={e => setName(e.target.value)} maxLength={30} /></label>
      <label>Mobile number<input id="contact-phone" type="tel" autoComplete="off" value={num} onChange={e => setNum(e.target.value)} /></label>
      {err && <p className="error" role="alert">{err}</p>}
      <button className="btn light"><Plus />Add contact</button>
    </form>}
    <Watching />
    <h3>You</h3>
    <label>Your name, as contacts will see it<input id="my-name" value={s.name} maxLength={40} onChange={e => set({ name: e.target.value })} /></label>
    <label>Who the pretend call is from<input id="caller" value={s.caller} maxLength={30} onChange={e => set({ caller: e.target.value })} /></label>
    <h3>Saved places</h3>
    <ul className="rows">{(['home', 'work'] as const).map(k => <li key={k} className="row">{k === 'home' ? <Home /> : <Briefcase />}<button className="grow" onClick={() => setPick(k)}><b>{k === 'home' ? 'Home' : 'Work'}</b><small>{s[k]?.name ?? 'Add address'}</small></button>{s[k] && <button className="icon" aria-label={`Remove ${k}`} onClick={() => set({ [k]: null })}><Trash2 /></button>}</li>)}</ul>
    <h3>City</h3>
    <label>Search and map area<select id="city" value={s.city} onChange={e => set({ city: e.target.value })}>{CITIES.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <button className="link-row" onClick={onFeedback}><MessageCircleWarning /><span><b>Something wrong with the app?</b><small>Tell the team</small></span></button>
    <p className="dim">Numbers and saved places stay on this phone.</p>
  </Sheet>
}
