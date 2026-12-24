import { ArrowLeft, ChevronRight, Navigation, TriangleAlert, Users } from 'lucide-react'
import { useRef, useState } from 'react'
import { FACTOR_LABELS, HELP, type Analysis } from '../../shared/score.ts'
import { CATEGORIES } from '../../shared/types.ts'
import type { Option, Plan } from '../plan.ts'
import { useLinks } from '../links.ts'
import { useStore, type Spot } from '../store.ts'
import { CAT, clock, KIND, metres, mins } from '../util.ts'
import { lampLabel, Lamps, Ring, Sheet } from '../ui/bits.tsx'

const title = (o: Option, only: boolean) => only ? 'Only route in your time limit' : o.best ? (o.fastest ? 'Fastest and best at night' : 'Best at night') : o.fastest ? 'Fastest' : 'Another option'

function verdict(plan: Plan) {
  const best = plan.options.find(o => o.best)!, fast = plan.options.find(o => o.fastest)!
  const lull = best.a.quiet.length ? ` Expect a quiet stretch of about ${metres(best.a.longestQuiet)}.` : ''
  if (plan.options.length === 1) return `No other route fits the time you’re willing to add.${lull}`
  if (best === fast) return `No longer route is clearly better, so take the fastest.${lull}`
  const gain = best.a.openCount + best.a.usualCount - fast.a.openCount - fast.a.usualCount
  const shorter = fast.a.longestQuiet - best.a.longestQuiet
  const why = [gain > 2 && `passes ${gain} more places likely to be open`, shorter > 150 && `cuts the longest quiet stretch from ${metres(fast.a.longestQuiet)} to ${metres(best.a.longestQuiet)}`].filter(Boolean)
  const cost = best.extraMin > 0 ? `${best.extraMin} extra ${best.extraMin === 1 ? 'minute' : 'minutes'}` : 'About the same time, but this route'
  return `${cost} ${why.length ? why.join(' and ') : 'scores higher overall'}.${lull}`
}

export function Results({ plan, from, to, picked, onPick, out, onOut, onBack, onStart, onContacts }: { plan: Plan; from: Spot; to: Spot; picked: string; onPick: (id: string) => void; out: string[]; onOut: (phones: string[]) => void; onBack: () => void; onStart: (o: Option) => void; onContacts: () => void }) {
  const who = useRef<HTMLFieldSetElement>(null), [detail, setDetail] = useState(false), sel = plan.options.find(o => o.id === picked)!
  const { contacts } = useStore(), state = useLinks(), chosen = contacts.filter(c => !out.includes(c.phone)), telling = chosen.filter(c => state(c.link) === 'on')
  return <>
    <button className="back" onClick={onBack}><ArrowLeft />Edit trip</button>
    <h1>{to.name}</h1>
    <p className="dim">From {from.name}, leaving {clock(plan.depart)}</p>
    <p className="verdict">{verdict(plan)}</p>
    <div className="options" role="radiogroup" aria-label="Routes">{plan.options.map(o => <button key={o.id} className="option" role="radio" aria-checked={o.id === picked} onClick={() => onPick(o.id)}>
      <span className="option-top"><span><b>{title(o, plan.options.length === 1)}</b><span className="time">{mins(o.route.seconds)}<small>{o.route.km.toFixed(1)} km{o.extraMin > 0 && `, +${o.extraMin} min`}</small></span></span><Ring value={o.a.score} /></span>
      <Lamps strip={o.a.strip} label={lampLabel(o.a)} />
      <span className="facts"><span>{o.a.openCount} listed open</span><span>{o.a.usualCount} usually open</span><span>{o.a.longestQuiet > 100 ? `Quiet for up to ${metres(o.a.longestQuiet)}` : 'No quiet stretches'}</span></span>
    </button>)}</div>
    {sel.a.thin && <p className="warn"><TriangleAlert />Few places are mapped along this route. The score may say more about the map than the street.</p>}
    {sel.a.reports.length > 0 && <p className="warn"><TriangleAlert />{sel.a.reports.length} {sel.a.reports.length === 1 ? 'problem' : 'problems'} reported along this route: {[...new Set(sel.a.reports.map(r => KIND[r.kind].label.toLowerCase()))].join(', ')}.</p>}
    {!plan.reportsLoaded && <p className="warn"><TriangleAlert />Community reports didn’t load, so they aren’t in these scores.</p>}
    <button className="link-row" onClick={() => setDetail(true)}>What’s along this route<ChevronRight /></button>
    <fieldset className="who" ref={who}><legend>Share this trip with</legend>
      {contacts.length > 0 && <ul className="rows">{contacts.map(c => { const on = !out.includes(c.phone), st = state(c.link); return <li key={c.phone}><label className="row check"><input type="checkbox" checked={on} onChange={() => onOut(on ? [...out, c.phone] : out.filter(x => x !== c.phone))} /><span><b>{c.name}</b><small>{!on ? 'Won’t get this trip' : st === 'on' ? 'Told as soon as you start' : st === 'unknown' ? 'Checking alerts…' : 'Alerts aren’t on, so you’ll send them a link'}</small></span></label></li> })}</ul>}
      <p className="dim">{!contacts.length ? 'You haven’t added anyone yet.' : !chosen.length ? 'Nobody will know about this trip. An SOS still goes to everyone with alerts on.' : out.length ? 'An SOS still goes to everyone with alerts on, including people you leave out.' : 'This choice is only for this trip.'}</p>
      {(!contacts.length || contacts.every(c => ['none', 'waiting'].includes(state(c.link)))) && <button className="btn ghost" onClick={onContacts}>{contacts.length ? 'Turn on automatic alerts' : 'Add someone'}</button>}
    </fieldset>
    <div className="dock">{contacts.length > 0 && <button className="sharing" onClick={() => who.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}><Users /><span>{!chosen.length ? 'Not sharing this trip' : `Sharing with ${chosen.length > 2 ? `${chosen.length} people` : chosen.map(c => c.name).join(' and ')}`}</span><u>Change</u></button>}<button className="btn primary" onClick={() => onStart(sel)}><Navigation />{telling.length ? `Start and tell ${telling.length > 2 ? `${telling.length} people` : telling.map(c => c.name).join(' and ')}` : 'Start this trip'}</button></div>
    <p className="fine">The score estimates activity, not safety. Times allow for typical traffic.</p>
    {detail && <Detail only={plan.options.length === 1} o={sel} a={sel.a} onClose={() => setDetail(false)} />}
  </>
}

function Detail({ o, a, only, onClose }: { only: boolean; o: Option; a: Analysis; onClose: () => void }) {
  const [all, setAll] = useState(false)
  const help = a.places.filter(p => HELP.has(p.place.cat) && p.state !== 'closed')
  return <Sheet title="Along this route" onClose={onClose}>
    <div className="split"><Ring value={a.score} size={76} /><p><b>{title(o, only)}, {mins(o.route.seconds)}</b><br />{a.longestQuiet > 100 ? `The longest stretch without open places is ${metres(a.longestQuiet)}.` : 'You’re never far from somewhere open.'}</p></div>
    <Lamps strip={a.strip} label={lampLabel(a)} />
    <h3>How the score adds up</h3>
    <ul className="bars">{a.parts.map(p => <li key={p.factor}><span>{FACTOR_LABELS[p.factor]}</span><b>{p.got} of {p.max}</b><i><i style={{ width: `${p.got / p.max * 100}%` }} /></i></li>)}{a.penalty > 0 && <li><span>Community reports</span><b>−{a.penalty}</b></li>}</ul>
    <h3>When you pass</h3>
    <table><thead><tr><th>Place</th><th>Listed open</th><th>Usually open</th><th>Closed</th></tr></thead><tbody>{CATEGORIES.map(c => {
      const l = a.places.filter(p => p.place.cat === c), n = (s: string) => l.filter(p => p.state === s).length
      return l.length ? <tr key={c}><td><i className="dot" style={{ background: CAT[c].color }} />{CAT[c].many}</td><td>{n('open')}</td><td>{n('usual')}</td><td>{n('closed')}</td></tr> : null
    })}<tr><td>Mapped cameras</td><td colSpan={3}>{a.cameraCount}</td></tr></tbody></table>
    {help.length > 0 && <><h3>Where you could get help</h3>
      <ul className="stops">{(all ? help : help.slice(0, 8)).map((p, i) => <li key={i}><i className="dot" style={{ background: CAT[p.place.cat].color }} /><span><b>{p.place.name || CAT[p.place.cat].label}</b><small>{CAT[p.place.cat].label}, {p.state === 'open' ? 'listed open' : 'usually open'}</small></span><time>{clock(p.time)}</time></li>)}</ul>
      {help.length > 8 && !all && <button className="btn ghost" onClick={() => setAll(true)}>Show all {help.length}</button>}</>}
  </Sheet>
}
