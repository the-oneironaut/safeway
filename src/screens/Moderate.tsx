import { BellRing } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, ApiError, type AdminReport, type Feedback } from '../api.ts'
import { currentSub, pushSupported, subscribe } from '../push.ts'
import { ago, KIND, mapsLink } from '../util.ts'
import { Numbers } from './Numbers.tsx'
import { Segmented } from '../ui/bits.tsx'

const STORE = 'moderator'
const STATUS: Record<string, string> = { pending: 'waiting for confirmation', shown: 'on the map', removed: 'removed' }
export function Moderate() {
  const [key, setKey] = useState(localStorage.getItem(STORE) ?? ''), [open, setOpen] = useState(false), [err, setErr] = useState(''), [tab, setTab] = useState<'numbers' | 'street' | 'app'>('numbers')
  const [reports, setReports] = useState<AdminReport[]>([]), [notes, setNotes] = useState<Feedback[]>([]), [alerts, setAlerts] = useState(false), [busy, setBusy] = useState(false)
  const load = async () => {
    try {
      const [r, f] = await Promise.all([api.adminReports(key), api.adminFeedback(key)])
      setReports(r); setNotes(f); setOpen(true); setErr(''); localStorage.setItem(STORE, key)
      const s = await currentSub()
      if (s) setAlerts((await api.adminAlerts(key, 'check', { endpoint: s.endpoint })).on)
    } catch (e) { setErr((e as Error).message); if (e instanceof ApiError && e.status === 401) { localStorage.removeItem(STORE); setOpen(false) } }
  }
  useEffect(() => { if (key) void load() }, [])
  const act = async (f: () => Promise<unknown>) => { setBusy(true); try { await f(); await load() } catch (e) { setErr((e as Error).message) } setBusy(false) }
  const toggle = () => act(async () => { const s = alerts ? { endpoint: (await currentSub())?.endpoint } : await subscribe(); setAlerts((await api.adminAlerts(key, alerts ? 'off' : 'on', s)).on) })
  if (!open) return <main className="solo"><h1>Safeway team</h1><form className="add" onSubmit={e => { e.preventDefault(); void load() }}><label>Moderator key<input id="mod-key" type="password" autoComplete="current-password" value={key} onChange={e => setKey(e.target.value.trim())} /></label>{err && <p className="error" role="alert">{err}</p>}<button className="btn light">Open</button></form></main>
  const todo = notes.filter(n => !n.done).length, waiting = reports.filter(r => r.status === 'pending').length
  return <main className="solo wide"><h1>Safeway team</h1>
    {pushSupported ? <button className={`btn ${alerts ? 'ghost' : 'primary'}`} disabled={busy} onClick={toggle}><BellRing />{alerts ? 'Alerts are on. Turn off' : 'Turn on alerts'}</button> : <p className="warn soft">This browser can’t receive alerts. On iPhone, add this page to your home screen first.</p>}
    {!alerts && <p className="dim">Hear when a report goes live or several arrive together, and get a summary each morning.</p>}
    {err && <p className="error" role="alert">{err}</p>}
    <Segmented label="What to review" value={tab} onChange={setTab} options={[{ id: 'numbers', label: 'Numbers' }, { id: 'street', label: `Streets (${waiting})` }, { id: 'app', label: `App (${todo})` }]} />
    {tab === 'numbers' ? <Numbers k={key} /> : tab === 'street' ? !reports.length ? <p>No street reports yet.</p>
      : <ul className="rows">{reports.map(r => <li key={r.id} className="row"><span><b>{KIND[r.kind].label}</b><small>{r.count} {r.count === 1 ? 'device' : 'devices'}, {STATUS[r.status]}. <a href={mapsLink([r.lat, r.lon])} target="_blank" rel="noreferrer">See on map</a></small></span>{r.status !== 'shown' && <button className="btn ghost small" disabled={busy} onClick={() => act(() => api.moderate(key, r.id, 'shown'))}>Show</button>}{r.status !== 'removed' && <button className="btn ghost small" disabled={busy} onClick={() => act(() => api.moderate(key, r.id, 'removed'))}>Remove</button>}</li>)}</ul>
      : !notes.length ? <p>No messages or crashes yet.</p>
      : <ul className="rows">{notes.map(n => <li key={n.id} className={`row${n.done ? ' off' : ''}`}><span><b>{n.kind === 'crash' ? `Crash, ${n.count} ${n.count === 1 ? 'time' : 'times'}` : 'Message'}</b>{n.kind === 'crash' ? <pre>{n.text}</pre> : <p>{n.text}</p>}<small>{ago(n.updated_at)}, {n.browser}, version {n.version}</small></span><button className="btn ghost small" disabled={busy} onClick={() => act(() => api.resolve(key, n.id, !n.done))}>{n.done ? 'Reopen' : 'Done'}</button></li>)}</ul>}
    <button className="btn quiet" onClick={() => { localStorage.removeItem(STORE); setKey(''); setOpen(false) }}>Forget the key on this device</button>
  </main>
}
