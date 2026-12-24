import { useState } from 'react'
import { REPORT_KINDS, type LL, type ReportKind } from '../../shared/types.ts'
import { api } from '../api.ts'
import { get } from '../store.ts'
import { KIND } from '../util.ts'
import { Sheet } from '../ui/bits.tsx'
import { locate, SpotPicker } from '../ui/SpotPicker.tsx'

async function here(): Promise<LL> { const { coords } = await locate(); return [coords.latitude, coords.longitude] }

export function ReportSheet({ at, onClose, onMap }: { at?: LL | null; onClose: () => void; onMap?: () => void }) {
  const [kind, setKind] = useState<ReportKind | null>(null), [where, setWhere] = useState<{ name: string; at: LL } | null>(at ? { name: 'The spot you chose', at } : null)
  const [pick, setPick] = useState(false), [state, setState] = useState<'idle' | 'busy' | 'shown' | 'saved'>('idle'), [err, setErr] = useState('')
  const send = async () => {
    setState('busy'); setErr('')
    try {
      const p = where?.at ?? await here()
      setState((await api.report(kind!, p, get().device)).shown ? 'shown' : 'saved')
    } catch (e) { setErr((e as Error).message); setState('idle') }
  }
  if (pick) return <SpotPicker title="Where did it happen?" here onMap={onMap} onClose={() => setPick(false)} onDone={s => { setWhere(s); setPick(false) }} />
  if (state === 'shown' || state === 'saved') return <Sheet title="Thank you" onClose={onClose} foot={<button className="btn light" onClick={onClose}>Done</button>}>
    <p>{state === 'shown' ? 'Others have reported this too, so it now counts in route scores.' : 'It will appear on the map once someone else confirms it.'}</p>
    {(kind === 'harassment' || kind === 'followed') && <p>If you’d like to talk to someone, the women’s helpline is free and open 24 hours. <a href="tel:181">Call 181</a>. In an emergency, <a href="tel:112">call 112</a>.</p>}
  </Sheet>
  return <Sheet title="Report a street problem" onClose={onClose} foot={<button className="btn primary" disabled={!kind || state === 'busy'} onClick={send}>{state === 'busy' ? 'Sending…' : 'Send report'}</button>}>
    <p className="warn"><span>Nobody watches these reports live, and we can’t send help. In danger? <a href="tel:112">Call 112</a></span></p>
    <div className="kinds" role="radiogroup" aria-label="What happened">{REPORT_KINDS.map(k => <button key={k} role="radio" aria-checked={k === kind} onClick={() => setKind(k)}><b>{KIND[k].label}</b><small>{KIND[k].hint}</small></button>)}</div>
    <button className="field" onClick={() => setPick(true)}><small>Where</small><b>{where?.name ?? 'Where I am now'}</b></button>
    {err && <p className="error" role="alert">{err}</p>}
    <p className="dim">Anonymous. We save the type, a rounded location and the day.</p>
  </Sheet>
}
