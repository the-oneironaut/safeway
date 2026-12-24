import { BellRing, MapPinned, Route, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, ApiError } from '../api.ts'
import { currentSub, pushSupported, subscribe } from '../push.ts'
import { get, setWatching } from '../store.ts'
import { isIOS } from '../util.ts'

/** What a contact sees when they open an invite, and again whenever they come back to it */
export function Connect({ id }: { id: string }) {
  const [c, setC] = useState<{ name: string; state: 'open' | 'you' | 'taken'; trip: string | null } | null>(null), [gone, setGone] = useState(false), [busy, setBusy] = useState(false), [note, setNote] = useState('')
  const load = () => currentSub().catch(() => null).then(s => api.connection(id, s?.endpoint)).then(r => { setC(r); setNote(''); const saved = get().watching.find(w => w.id === id); if (r.state === 'you' ? saved?.name !== r.name : saved) setWatching(id, r.state === 'you' ? r.name : null) }).catch(e => e instanceof ApiError && e.status === 404 ? (setWatching(id, null), setGone(true)) : setNote((e as Error).message))
  useEffect(() => {
    void load()
    const f = () => { if (document.visibilityState === 'visible') void load() }
    const t = setInterval(f, 15_000)
    document.addEventListener('visibilitychange', f)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', f) }
  }, [])
  const run = async (f: () => Promise<unknown>) => { setBusy(true); try { await f(); await load() } catch (e) { setNote((e as Error).message) } setBusy(false) }
  if (gone) return <main className="solo"><h1>This invite is no longer active</h1><p>Ask the person who sent it for a new one.</p></main>
  if (!c) return <main className="solo"><p role="status">{note || 'Loading…'}</p></main>
  return <main className="solo">
    <img src="/icon.svg" alt="" width="56" height="56" className="logo" />
    {c.state === 'you' ? <>
      <h1>You’re looking out for {c.name}</h1>
      <p>You’ll be told when they share a trip, run late, lose contact or press SOS. You don’t need to keep this open.</p>
      {c.trip && <a className="btn primary" href={`/t/${c.trip}`}><MapPinned />See their trip now</a>}
      <p className="dim">Make sure this phone’s silent or focus mode lets these notifications through.</p>
      <a className={`btn ${c.trip ? 'ghost' : 'primary'}`} href="/"><Route />Plan your own trip</a>
      <a className="btn ghost" href="/?setup"><Users />Ask {c.name} to look out for you too</a>
      <button className="btn quiet" disabled={busy} onClick={() => run(async () => { const s = await currentSub(); if (s) await api.disconnect(id, s.endpoint) })}>Stop getting alerts</button>
    </> : c.state === 'taken' ? <>
      <h1>This invite is already in use</h1>
      <p>Each invite works on one phone. If you changed phones, ask {c.name} for a new one.</p>
    </> : <>
      <h1>{c.name} wants you to look out for them</h1>
      <p>Turn on alerts once. When {c.name} shares a trip with you, you’ll be told when they set off, if they’re late, if contact is lost, or if they press SOS.</p>
      {pushSupported ? <button className="btn primary" disabled={busy} onClick={() => run(async () => api.connect(id, await subscribe()))}><BellRing />{busy ? 'Turning on…' : 'Turn on alerts'}</button>
        : isIOS ? <ol className="steps"><li>Open this page in Safari.</li><li>Tap Share, then Add to Home Screen.</li><li>Open Safeway from your home screen and turn on alerts.</li></ol>
        : <p className="warn soft">This browser can’t receive alerts. Open the link in Chrome.</p>}
      <p className="dim">No app or account needed. You can stop at any time.</p>
    </>}
    {note && <p className="error" role="alert">{note}</p>}
  </main>
}
