import { Check, Flag, HeartPulse, MapPinned, PhoneIncoming, Share2, TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { dist } from '../../shared/geo.ts'
import { openness } from '../../shared/hours.ts'
import type { LL } from '../../shared/types.ts'
import { api, ApiError } from '../api.ts'
import { useLinks } from '../links.ts'
import { get, linksOf, set, toldNames, useStore, type ActiveTrip, type Contact } from '../store.ts'
import { CAT, clock, directions, metres, progress, shareUrl, whatsapp } from '../util.ts'
import { Sheet } from '../ui/bits.tsx'
import { SosButton } from '../ui/Emergency.tsx'

/** Whether someone chosen for the trip still has to be sent the link by hand */
export const needsLink = (share: string[] | undefined, told: string[]) => !get().contacts.length || get().contacts.some(c => (!share || share.includes(c.phone)) && !(c.link && told.includes(c.link)))

export interface Fix { at: LL; time: number; accuracy: number }
const PING_EVERY = 20_000

/** Follows the phone, keeps the screen awake and reports in while a trip is running */
export function useTracking(trip: ActiveTrip | null) {
  const [fix, setFix] = useState<Fix | null>(null), [problem, setProblem] = useState(''), [offline, setOffline] = useState(false)
  const last = useRef<Fix | null>(null), id = trip?.id ?? null, running = !!trip
  useEffect(() => {
    if (!running) { setFix(null); last.current = null; setProblem(''); setOffline(false); return }
    if (!navigator.geolocation) { setProblem('This browser can’t share your location.'); return }
    const w = navigator.geolocation.watchPosition(p => { const f = { at: [p.coords.latitude, p.coords.longitude] as LL, time: p.timestamp, accuracy: p.coords.accuracy }; last.current = f; setFix(f); setProblem('') },
      e => setProblem(e.code === 1 ? 'Location is off, so nobody can see where you are. Allow it in your browser settings.' : 'Looking for your location…'), { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 })
    let lock: WakeLockSentinel | null = null
    const wake = () => { if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').then(l => { lock = l }).catch(() => {}) }
    wake(); document.addEventListener('visibilitychange', wake)
    return () => { navigator.geolocation.clearWatch(w); document.removeEventListener('visibilitychange', wake); void lock?.release() }
  }, [running])
  const hasFix = !!fix
  useEffect(() => {
    if (!id || !hasFix) return
    let sent = 0
    const ping = async () => {
      const f = last.current, t = get().trip
      if (!f || !t?.id || Date.now() - sent < 5000) return
      sent = Date.now()
      const battery = await (navigator as { getBattery?: () => Promise<{ level: number }> }).getBattery?.().then(b => b.level).catch(() => undefined)
      try { await api.ping(t.id, t.secret!, { at: f.at, time: f.time, accuracy: f.accuracy, battery }); setOffline(false) } catch (e) {
        if (e instanceof ApiError && (e.status === 404 || e.status === 409)) setProblem('Sharing for this trip has ended. Start a new trip to share again.'); else setOffline(true)
      }
    }
    void ping()
    const t = setInterval(ping, PING_EVERY)
    addEventListener('online', ping); document.addEventListener('visibilitychange', ping)
    return () => { clearInterval(t); removeEventListener('online', ping); document.removeEventListener('visibilitychange', ping) }
  }, [id, hasFix])
  return { fix, problem, offline }
}

export function ShareSheet({ trip, onClose }: { trip: ActiveTrip; onClose: () => void }) {
  const s = useStore(), state = useLinks(), [copied, setCopied] = useState(false), [busy, setBusy] = useState(''), [err, setErr] = useState(''), url = shareUrl(trip.id!)
  const text = `I'm on my way to ${trip.dest.name}, expected by ${clock(trip.etaAt)}. Follow my trip and turn on alerts here: ${url}`
  const left = s.contacts.filter(c => !trip.told?.includes(c.name))
  // People chosen before starting come first
  left.sort((a, b) => Number(trip.share?.includes(b.phone) ?? false) - Number(trip.share?.includes(a.phone) ?? false))
  const look = (c: Contact) => `btn ${!trip.share || trip.share.includes(c.phone) ? 'light' : 'ghost'}`
  const tell = async (c: Contact) => {
    setBusy(c.phone); setErr('')
    try {
      const { told } = await api.share(trip.id!, trip.secret!, [c.link!], get().key)
      if (!told.length) throw new Error(`${c.name}’s alerts are off. Send them the link instead.`)
      const t = get().trip
      if (t) set({ trip: { ...t, told: [...new Set([...(t.told ?? []), ...toldNames(told)])] } })
    } catch (e) { setErr((e as Error).message) }
    setBusy('')
  }
  return <Sheet title="Share this trip" onClose={onClose}>
    {!!trip.told?.length && <p><b>{trip.told.join(', ')}</b> {trip.told.length === 1 ? 'has' : 'have'} this trip already. You don’t need to send it to them.</p>}
    <p>They’ll see your live location until you arrive. Ask them to tap “Turn on alerts” so they hear about an SOS or a late arrival.</p>
    <div className="stack">{left.map(c => state(c.link) === 'on' ? <button key={c.phone} className={look(c)} disabled={!!busy} onClick={() => tell(c)}>{busy === c.phone ? 'Sharing…' : `Share with ${c.name}`}</button> : <a key={c.phone} className={look(c)} href={whatsapp(c, text)} target="_blank" rel="noreferrer">WhatsApp {c.name}</a>)}
      {err && <p className="error" role="alert">{err}</p>}
      {'share' in navigator && <button className="btn ghost" onClick={() => navigator.share({ text }).catch(() => {})}><Share2 />Share another way</button>}
      <button className="btn ghost" onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true)).catch(() => prompt('Copy this link', url))}>{copied ? 'Link copied' : 'Copy link'}</button></div>
    <p className="dim">Anyone with this link can see where you are. It stops working a day after your trip ends.</p>
  </Sheet>
}

export function Trip({ track, onSos, onCall, onReport, onReroute, rerouting, onDone }: { track: ReturnType<typeof useTracking>; onSos: () => void; onCall: (delay: number) => void; onReport: () => void; onReroute: (at: LL) => void; rerouting: boolean; onDone: () => void }) {
  const trip = useStore().trip!, { fix, problem, offline } = track
  const [share, setShare] = useState(false), [help, setHelp] = useState(false), [call, setCall] = useState(false), [ending, setEnding] = useState(false), [err, setErr] = useState(''), [retrying, setRetrying] = useState(false)
  const [now, setNow] = useState(Date.now()), off = useRef(0), [lost, setLost] = useState(false), [asked, setAsked] = useState(0)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(t) }, [])
  const p = fix && progress(trip, fix.at)
  useEffect(() => { if (!p || !fix) return; off.current = p.off > 100 + Math.min(100, fix.accuracy) ? off.current + 1 : 0; setLost(off.current >= 3) }, [fix?.time, trip.shape])

  const connect = async (quietly = false) => {
    if (!quietly) setErr('')
    setRetrying(true)
    try { const r = await api.start({ name: get().name, dest: trip.dest.name, destAt: trip.dest.at, shape: trip.shape, mode: trip.mode, etaAt: Math.max(trip.etaAt, Date.now() + 60_000), links: linksOf(trip.share) }, get().key); set({ trip: { ...get().trip!, id: r.id, secret: r.secret, told: toldNames(r.told), failed: false } }); if (needsLink(trip.share, r.told)) setShare(true) } catch (e) { if (!quietly) setErr((e as Error).message) }
    setRetrying(false)
  }
  useEffect(() => { if (!trip.failed || trip.id) return; const t = setInterval(() => void connect(true), 10_000); return () => clearInterval(t) }, [trip.failed, trip.id])
  const extend = async (m: number) => {
    setErr('')
    try { const etaAt = trip.id ? (await api.extend(trip.id, trip.secret!, m)).etaAt : Math.max(trip.etaAt, Date.now()) + m * 60_000; set({ trip: { ...get().trip!, etaAt } }) } catch (e) { setErr(`Your contacts still see the old time. ${(e as Error).message}`) }
  }
  const finish = async (arrived: boolean) => {
    setErr('')
    // Ending must reach the server, or watchers get a false alarm
    try { if (trip.id) await api.end(trip.id, trip.secret!, arrived) } catch (e) { if (!(e instanceof ApiError && e.status === 404)) { setErr(`Your contacts haven’t been told yet. ${(e as Error).message}`); setEnding(false); return } }
    set({ trip: null }); onDone()
  }
  const near = fix && [...trip.help].filter(h => openness(h.cat, h.hours, now) !== 'closed').map(h => ({ h, d: dist(fix.at, h.at), state: openness(h.cat, h.hours, now) })).sort((a, b) => a.d - b.d).slice(0, 8)
  const late = now > trip.etaAt && now > asked, here = p && p.toDest < 120

  return <>
    {trip.failed && !trip.id && <div className="warn act" role="alert"><TriangleAlert /><span><b>Nobody can see this trip yet.</b> We’ll keep trying.</span><button className="btn ghost small" disabled={retrying} onClick={() => connect()}>{retrying ? 'Trying…' : 'Try now'}</button></div>}
    {trip.emergency ? <section className="next"><h1>Your people can see where you are</h1><p className="dim">Keep Safeway open. When you’re out of danger, let them know.</p><button className="btn primary" onClick={() => finish(true)}><Check />I’m safe, stop sharing</button></section>
      : late && !here ? <section className="ask" role="alert"><h2>Are you okay?</h2><p>You planned to arrive by {clock(trip.etaAt)}. {trip.id && 'Contacts with alerts on are told 10 minutes after that.'}</p><div className="pair"><button className="btn light" onClick={() => extend(15)}>Add 15 min</button><button className="btn ghost" onClick={() => finish(true)}>I’ve arrived</button></div><button className="btn quiet" onClick={() => setAsked(now + 180_000)}>Remind me in 3 min</button></section>
      : here ? <section className="ask good"><h2>You’re here</h2><p>Once you’re inside, let your people know.</p><button className="btn primary" onClick={() => finish(true)}><Check />I’m home safe</button></section>
      : <section className="next"><h1>{p?.next ? p.next.text : `On the way to ${trip.dest.name}`}</h1><p className="dim">{p ? `${p.nextIn > 0 ? `In ${metres(p.nextIn)}. ` : ''}${metres(p.left)} left, arriving by ${clock(trip.etaAt)}` : problem || 'Finding your location…'}</p></section>}
    {p && problem && <p className="warn"><TriangleAlert />{problem}</p>}
    {offline && <p className="warn"><TriangleAlert />No connection. Your contacts see your last location until you’re back online.</p>}
    {lost && fix && !here && !trip.emergency && <div className="warn act"><TriangleAlert /><span>You’re off the planned route.</span><button className="btn ghost small" disabled={rerouting} onClick={() => onReroute(fix.at)}>{rerouting ? 'Finding…' : 'New route'}</button></div>}
    {p?.quiet && !lost && <p className="warn soft">{p.quiet.from > p.along ? 'Quiet stretch coming up' : 'You’re on a quiet stretch'}, about {metres(p.quiet.to - Math.max(p.along, p.quiet.from))} long.</p>}
    {err && <p className="error" role="alert">{err}</p>}
    {!!trip.told?.length && <p className="dim">{trip.told.join(', ')} {trip.told.length === 1 ? 'is' : 'are'} getting alerts for this trip.</p>}
    <SosButton big onFire={onSos} />
    <div className="tools">
      {trip.id ? <button onClick={() => setShare(true)}><Share2 />Share trip</button> : <button onClick={() => connect()} disabled={retrying}><Share2 />{retrying ? 'Connecting…' : 'Retry sharing'}</button>}
      <button onClick={() => setHelp(true)}><HeartPulse />Nearest help</button>
      <button onClick={() => setCall(true)}><PhoneIncoming />Pretend call</button>
      <button onClick={onReport}><Flag />Report</button>
    </div>
    {!here && !trip.emergency && <button className="btn ghost" onClick={() => setEnding(true)}>End trip</button>}
    <p className="fine">Keep Safeway open with your screen on. Location stops if the phone locks.</p>

    {share && trip.id && <ShareSheet trip={trip} onClose={() => setShare(false)} />}
    {help && <Sheet title="Nearest help" onClose={() => setHelp(false)}>
      {!fix ? <p>Waiting for your location.</p> : near!.length ? <ul className="stops">{near!.map(({ h, d, state }, i) => <li key={i}><i className="dot" style={{ background: CAT[h.cat].color }} /><span><b>{h.name || CAT[h.cat].label}</b><small>{CAT[h.cat].label}, {metres(d)}, {state === 'open' ? 'listed open' : 'usually open'}</small></span><a className="btn ghost small" href={directions(h.at)} target="_blank" rel="noreferrer"><MapPinned />Go</a></li>)}</ul> : <p>No open help points are mapped near your route. Head for the busiest road you know and call 112 if you need to.</p>}
    </Sheet>}
    {call && <Sheet title="Pretend call" onClose={() => setCall(false)}><p>Your phone will ring as if {get().caller} is calling. Turn your volume up.</p><div className="stack">{[[0, 'Ring now'], [20, 'In 20 seconds'], [60, 'In 1 minute']].map(([d, l]) => <button key={d} className="btn light" onClick={() => { setCall(false); onCall(d as number) }}>{l}</button>)}</div></Sheet>}
    {ending && <Sheet title="End this trip?" onClose={() => setEnding(false)}><p>Live sharing stops and your contacts are told.</p><div className="stack"><button className="btn primary" onClick={() => finish(true)}><Check />I’ve arrived safely</button><button className="btn ghost" onClick={() => finish(false)}>Stop without arriving</button></div></Sheet>}
  </>
}
