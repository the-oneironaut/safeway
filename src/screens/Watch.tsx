import { BellRing, MapPinned, Phone } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { TripStatus, TripView } from '../../shared/types.ts'
import { api, ApiError } from '../api.ts'
import { ago, clock, isIOS, mapsLink } from '../util.ts'
import { MapView } from '../ui/LazyMap.tsx'

const key = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const HEAD: Record<TripStatus, (t: TripView) => [string, string]> = {
  active: t => [`${t.name} is on the way`, `Heading to ${t.dest}, expected by ${clock(t.etaAt)}.`],
  sos: t => [`${t.name} needs help now`, 'They pressed SOS. Call them. If you can’t reach them, call 112 and give this location.'],
  overdue: t => [`${t.name} is late`, `They were due at ${t.dest} by ${clock(t.etaAt)}. Give them a call.`],
  lost: t => [`Lost contact with ${t.name}`, 'Their phone may be locked, offline or out of battery. Try calling them.'],
  arrived: t => [`${t.name} arrived safely`, `They checked in at ${t.dest} at ${clock(t.endedAt!)}.`],
  ended: t => [`${t.name} stopped sharing`, `They ended the trip at ${clock(t.endedAt!)} without checking in as arrived.`],
}
export function Watch({ id }: { id: string }) {
  const [t, setT] = useState<TripView | null>(null), [gone, setGone] = useState(false), [stale, setStale] = useState(false), [now, setNow] = useState(Date.now())
  const [alerts, setAlerts] = useState<'off' | 'busy' | 'on'>('off'), [note, setNote] = useState('')
  const over = !!t?.endedAt || gone
  useEffect(() => {
    if (over) return
    const load = () => { setNow(Date.now()); return api.watch(id).then(v => { setT(v); setStale(false) }).catch(e => e instanceof ApiError && e.status === 404 ? setGone(true) : setStale(true)) }
    void load()
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 12_000)
    document.addEventListener('visibilitychange', load)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', load) }
  }, [id, over])
  const supported = 'PushManager' in window && 'serviceWorker' in navigator && 'Notification' in window
  useEffect(() => { if (supported && Notification.permission === 'granted' && localStorage.getItem('watching') === id) setAlerts('on') }, [])
  const turnOn = async () => {
    setAlerts('busy'); setNote('')
    try {
      if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in your browser settings, then try again.')
      const { push } = await api.config()
      if (!push) throw new Error('Alerts aren’t available right now. Keep this page open instead.')
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(push) })
      const j = sub.toJSON()
      await api.subscribe(id, { endpoint: j.endpoint, ...j.keys })
      localStorage.setItem('watching', id); setAlerts('on')
    } catch (e) { setNote((e as Error).message); setAlerts('off') }
  }
  const routes = useMemo(() => t ? [{ id: 'r', shape: t.shape, selected: true }] : [], [t?.startedAt])
  if (gone) return <main className="solo"><h1>This link has expired</h1><p>Trips are deleted a day after they end. Ask for a new link.</p></main>
  if (!t) return <main className="solo"><p role="status">{stale ? 'Can’t load the trip. Checking again…' : 'Loading trip…'}</p></main>
  const [h, sub] = HEAD[t.status](t), alarm = t.status === 'sos' || t.status === 'overdue' || t.status === 'lost'
  return <main className="app watch">
    <MapView label={`${t.name}’s trip`} center={t.destAt} routes={routes} to={t.destAt} me={t.last?.at} trail={t.trail} follow={!over && !!t.last} />
    <div className="panel"><div className="panel-in">
      <section className={`state ${t.status}`} role={alarm ? 'alert' : 'status'}><h1>{h}</h1><p>{sub}</p></section>
      {t.last && <p>Last seen {ago(t.last.time, now)}{t.last.battery != null && `, battery ${Math.round(t.last.battery * 100)}%`}</p>}
      {!t.last && !over && <p>Waiting for their first location.</p>}
      {stale && <p className="warn">You’re offline, so this may be out of date.</p>}
      {!over && <div className="stack">
        {supported ? <button className={`btn ${alerts === 'on' ? 'ghost' : 'primary'}`} disabled={alerts !== 'off'} onClick={turnOn}><BellRing />{alerts === 'on' ? 'Alerts are on' : alerts === 'busy' ? 'Turning on…' : 'Turn on alerts'}</button>
          : <p className="warn soft">{isIOS ? 'To get alerts on iPhone, open this page in Safari, tap Share, then Add to Home Screen. Open it from there and turn on alerts. Otherwise keep this page open.' : 'This browser can’t send alerts. Keep this page open, or open the link in Chrome.'}</p>}
        {alerts === 'off' && supported && <p className="dim">Get told about an SOS, a late arrival or lost contact, even with this page closed.</p>}
        {note && <p className="error" role="alert">{note}</p>}
        {t.last && <a className="btn ghost" href={mapsLink(t.last.at)} target="_blank" rel="noreferrer"><MapPinned />Open location in Maps</a>}
        {alarm && <a className="btn danger" href="tel:112"><Phone />Call 112</a>}
      </div>}
      {over && <a className="btn ghost" href="/">Plan your own trip</a>}
    </div></div>
  </main>
}
