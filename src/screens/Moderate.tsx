import { useState } from 'react'
import { api, type AdminReport } from '../api.ts'
import { KIND, mapsLink } from '../util.ts'

export function Moderate() {
  const [key, setKey] = useState(''), [list, setList] = useState<AdminReport[] | null>(null), [err, setErr] = useState('')
  const load = () => api.adminReports(key).then(r => { setList(r); setErr('') }).catch(e => setErr(e.message))
  const mark = (id: number, status: string) => api.moderate(key, id, status).then(load).catch(e => setErr(e.message))
  return <main className="solo wide"><h1>Moderate reports</h1>
    {err && <p className="error" role="alert">{err}</p>}
    {!list ? <form className="add" onSubmit={e => { e.preventDefault(); void load() }}><label>Moderator key<input id="mod-key" type="password" value={key} onChange={e => setKey(e.target.value)} /></label><button className="btn light">Open</button></form>
      : !list.length ? <p>No reports yet.</p>
      : <ul className="rows">{list.map(r => <li key={r.id} className="row"><span><b>{KIND[r.kind].label}</b><small>{r.count} {r.count === 1 ? 'device' : 'devices'}, {r.status}. <a href={mapsLink([r.lat, r.lon])} target="_blank" rel="noreferrer">Map</a></small></span>{r.status !== 'shown' && <button className="btn ghost small" onClick={() => mark(r.id, 'shown')}>Show</button>}{r.status !== 'removed' && <button className="btn ghost small" onClick={() => mark(r.id, 'removed')}>Remove</button>}</li>)}</ul>}
  </main>
}
