import { ArrowRight, ArrowUpDown, Car, CircleHelp, Flag, Footprints, MapPin, Motorbike, Settings as Gear, Users } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { HELP } from '../shared/score.ts'
import { istDay } from '../shared/stats.ts'
import type { LL, Mode, Report } from '../shared/types.ts'
import { api } from './api.ts'
import { centre, cityAt, cityById, compare, placesIn, type Option, type Plan } from './plan.ts'
import { About } from './screens/About.tsx'
import { FeedbackSheet } from './screens/FeedbackSheet.tsx'
import { ReportSheet } from './screens/ReportSheet.tsx'
import { Results } from './screens/Results.tsx'
import { Settings } from './screens/Settings.tsx'
import { needsLink, ShareSheet, Trip, useTracking } from './screens/Trip.tsx'
import { get, linksOf, remember, set, toldNames, useStore, type Spot } from './store.ts'
import { Segmented } from './ui/bits.tsx'
import { FakeCall, SosButton, SosScreen } from './ui/Emergency.tsx'
import { MapView } from './ui/LazyMap.tsx'
import { nameOf, SpotPicker } from './ui/SpotPicker.tsx'
import { clock, nextTime } from './util.ts'

type Slot = 'from' | 'to' | 'report'
const MODES: { id: Mode; label: string; icon: React.ReactNode }[] = [{ id: 'walk', label: 'Walk', icon: <Footprints /> }, { id: 'two', label: 'Bike', icon: <Motorbike /> }, { id: 'car', label: 'Cab', icon: <Car /> }]
/** Time to add before contacts are told someone is late */
const BUFFER = 5 * 60_000

export function App() {
  const s = useStore(), city = cityById(s.city), trip = s.trip
  const [from, setFrom] = useState<Spot | null>(null), [to, setTo] = useState<Spot | null>(null), [when, setWhen] = useState(''), [extra, setExtra] = useState(String(s.extra))
  const [plan, setPlan] = useState<Plan | null>(null), [picked, setPicked] = useState('0'), [out, setOut] = useState<string[]>([]), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const [search, setSearch] = useState<Slot | null>(null), [onMap, setOnMap] = useState<Slot | null>(null), [open, setOpen] = useState<'settings' | 'about' | 'share' | 'feedback' | null>(location.search === '?setup' ? 'settings' : null)
  const [report, setReport] = useState<{ at: LL | null } | null>(null), [sos, setSos] = useState(!!trip?.sos), [call, setCall] = useState<number | null>(null), [done, setDone] = useState(false), [rerouting, setRerouting] = useState(false)
  const [reports, setReports] = useState<Report[]>([])
  const track = useTracking(trip)

  useEffect(() => { let on = true; api.reports(city.bbox).then(r => on && setReports(r)).catch(() => {}); return () => { on = false } }, [city])

  useEffect(() => {
    const day = istDay(Date.now()), { seen, city } = get()
    if (seen !== day) api.seen(city, !seen).then(() => set({ seen: day })).catch(() => {})
  }, [])
  useEffect(() => { if (location.search) history.replaceState(null, '', '/') }, [])
  const choose = (slot: Slot, spot: Spot) => {
    setSearch(null); setOnMap(null); setErr('')
    if (slot === 'report') return setReport({ at: spot.at })
    const c = cityAt(spot.at)
    if (c) set({ city: c.id })
    if (slot === 'from') setFrom(spot); else { setTo(spot); remember(spot) }
  }
  const pickAt = async (at: LL) => { const slot = onMap!; setOnMap(null); choose(slot, slot === 'report' ? { name: '', at } : await nameOf(at)) }

  const run = async () => {
    if (!from || !to) return setErr(!from ? 'Choose where you’re starting.' : 'Choose where you’re going.')
    setBusy(true); setErr(''); setDone(false)
    // Everyone is chosen again for each new trip, so nobody stays left out by accident
    setOut([])
    try { const p = await compare(from.at, to.at, s.mode, when ? nextTime(when) : Date.now(), Number(extra)); setPlan(p); setPicked(p.options.find(o => o.best)!.id) } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }

  const begin = async (o: Option, dest: Spot, share = true) => {
    const old = get().trip, now = Date.now(), etaAt = now + o.route.seconds * 1000 + BUFFER
    // Everything useful within reach of the route, so "nearest help" works offline
    const c = cityAt(o.route.shape[0])!, lat = o.route.shape.map(p => p[0]), lon = o.route.shape.map(p => p[1])
    const near = await placesIn(c, [Math.min(...lat) - 0.02, Math.min(...lon) - 0.02, Math.max(...lat) + 0.02, Math.max(...lon) + 0.02]).catch(() => ({ places: [] }))
    const on = new Set(o.a.places.map(p => p.place.at.join()))
    const help = near.places.filter(p => HELP.has(p.cat)).sort((a, b) => Number(on.has(b.at.join())) - Number(on.has(a.at.join()))).slice(0, 400)
    const body = { dest, mode: s.mode, shape: o.route.shape, steps: o.route.steps, km: o.route.km, seconds: o.route.seconds, quiet: o.a.quiet, help, startedAt: old?.startedAt ?? now, etaAt }
    if (old) { set({ trip: { ...old, ...body, etaAt: Math.max(old.etaAt, etaAt) } }); const add = Math.ceil((etaAt - old.etaAt) / 60_000); if (add > 0 && old.id) void api.extend(old.id, old.secret!, Math.min(180, add)).catch(() => {}); return }
    const chosen = s.contacts.map(c => c.phone).filter(p => !out.includes(p))
    set({ trip: { ...body, share: chosen, id: null, secret: null, sos: false } }); setPlan(null); setDone(false)
    try { const r = await api.start({ name: s.name, dest: dest.name, destAt: dest.at, shape: o.route.shape, mode: s.mode, etaAt, links: linksOf(chosen) }, s.key); set({ trip: { ...get().trip!, id: r.id, secret: r.secret, told: toldNames(r.told) } }); if (share && needsLink(chosen, r.told)) setOpen('share') } catch { const t = get().trip; if (t) set({ trip: { ...t, failed: true } }) }
  }
  const reroute = async (at: LL) => {
    setRerouting(true)
    try { const p = await compare(at, trip!.dest.at, trip!.mode, Date.now(), 10); await begin(p.options.find(o => o.best)!, trip!.dest, false) } catch (e) { setErr((e as Error).message) }
    setRerouting(false)
  }

  const sel = plan?.options.find(o => o.id === picked)
  const routes = useMemo(() => trip ? [{ id: 't', shape: trip.shape, selected: true, quiet: trip.quiet }] : (plan?.options ?? []).map(o => ({ id: o.id, shape: o.route.shape, selected: o.id === picked, quiet: o.a.quiet })), [trip?.shape, plan, picked])
  const pins = useMemo(() => sel?.a.places, [sel])
  const center = useMemo(() => centre(city), [city])

  return <main className={`app ${trip ? 'on-trip' : plan ? 'on-results' : 'on-plan'}`}>
    <MapView label="Map" center={center} routes={routes} places={trip ? undefined : pins} reports={reports} from={trip ? trip.shape[0] : from?.at} to={trip ? trip.dest.at : to?.at} me={track.fix?.at} follow={!!trip} onSelect={trip ? undefined : setPicked} onPick={onMap ? pickAt : undefined} />
    {onMap && <div className="toast" role="status">Tap the map to choose a place.<button onClick={() => setOnMap(null)}>Cancel</button></div>}
    <div className="panel"><div className="panel-in">
      {trip ? <Trip track={track} onSos={() => setSos(true)} onCall={setCall} onReport={() => setReport({ at: null })} onReroute={reroute} rerouting={rerouting} onDone={() => { setDone(true); setOpen(null); setErr('') }} />
        : plan && from && to ? <Results plan={plan} from={from} to={to} picked={picked} onPick={setPicked} out={out} onOut={setOut} onBack={() => setPlan(null)} onStart={o => begin(o, to)} onContacts={() => setOpen('settings')} />
        : <>
          <header className="bar"><span className="brand"><img src="/icon.svg" alt="" width="32" height="32" />Safeway</span><button className="icon" aria-label="How Safeway works" onClick={() => setOpen('about')}><CircleHelp /></button><button className="icon" aria-label="Settings" onClick={() => setOpen('settings')}><Gear /></button><SosButton onFire={() => setSos(true)} /></header>
          <h1>{done ? 'Glad you’re safe. Where next?' : 'Where are you going?'}</h1>
          <div className="ends">
            <button className="field" onClick={() => setSearch('from')}><small>From</small><b className={from ? '' : 'none'}>{from?.name ?? 'Choose a start'}</b></button>
            <button className="field" onClick={() => setSearch('to')}><small>To</small><b className={to ? '' : 'none'}>{to?.name ?? 'Choose a destination'}</b></button>
            <button className="icon swap" aria-label="Swap start and destination" onClick={() => { setFrom(to); setTo(from) }}><ArrowUpDown /></button>
          </div>
          {!to && (s.home || s.work) && <div className="chips">{s.home && <button onClick={() => choose('to', s.home!)}><MapPin />Home</button>}{s.work && <button onClick={() => choose('to', s.work!)}><MapPin />Work</button>}</div>}
          <Segmented label="How you’re travelling" value={s.mode} options={MODES} onChange={mode => set({ mode })} />
          <div className="pair">
            <label>Leaving{when && Math.abs(nextTime(when) - Date.now()) > 43_200_000 ? ' (tomorrow)' : ''}<input id="when" type="time" value={when} onChange={e => setWhen(e.target.value)} aria-describedby="when-note" />{!when && <span className="now" id="when-note">Now, {clock(Date.now())}</span>}</label>
            <label>Willing to add<select id="extra" value={extra} onChange={e => { setExtra(e.target.value); set({ extra: Number(e.target.value) }) }}>{[5, 10, 15, 20].map(m => <option key={m} value={m}>Up to {m} min</option>)}</select></label>
          </div>
          {err && <p className="error" role="alert">{err}</p>}
          <button className="btn primary" disabled={busy} onClick={run}>{busy ? 'Checking what’s open on the way…' : <>Compare routes<ArrowRight /></>}</button>
          {!s.contacts.length && <button className="link-row" onClick={() => setOpen('settings')}><Users /><span><b>Add someone you trust</b><small>So SOS and trip links reach them in one tap</small></span></button>}
          <button className="link-row" onClick={() => setReport({ at: null })}><Flag /><span><b>Report a street problem</b><small>Dark streets, harassment, blocked paths</small></span></button>
        </>}
      {trip && err && <p className="error" role="alert">{err}</p>}
    </div></div>
    {search && <SpotPicker title={search === 'from' ? 'Where are you starting?' : 'Where are you going?'} here={search === 'from'} near={search === 'to' ? from?.at : undefined} onClose={() => setSearch(null)} onDone={x => choose(search, x)} onMap={() => { setOnMap(search); setSearch(null) }} />}
    {open === 'feedback' && <FeedbackSheet onClose={() => setOpen(null)} />}
    {open === 'settings' && <Settings onFeedback={() => setOpen('feedback')} onClose={() => setOpen(null)} />}
    {open === 'about' && <About onClose={() => setOpen(null)} />}
    {open === 'share' && trip?.id && <ShareSheet trip={trip} onClose={() => setOpen(null)} />}
    {report && <ReportSheet at={report.at ?? track.fix?.at} onClose={() => setReport(null)} onMap={() => { setReport(null); setOnMap('report') }} />}
    {sos && <SosScreen at={track.fix?.at ?? null} onClose={() => setSos(false)} />}
    {call !== null && <FakeCall delay={call} onClose={() => setCall(null)} />}
  </main>
}
