import { useEffect, useMemo, useState } from 'react'
import { METRICS, summarise, type Metric, type StatRow } from '../../shared/stats.ts'
import { api } from '../api.ts'
import { CITIES } from '../plan.ts'
import { Segmented } from '../ui/bits.tsx'

const LABEL = Object.assign({}, ...Object.values(METRICS)) as Record<Metric, string>
const TILES: Metric[] = ['start', 'arrived', 'sos', 'report_live', 'active', 'accept']
const num = new Intl.NumberFormat('en-IN')
const date = (day: number, long = false) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', ...(long && { weekday: 'short' }), timeZone: 'UTC' }).format(day * 86_400_000)
const change = (n: number, p: number) => n === p ? 'Same as before' : `${num.format(Math.abs(n - p))} ${n > p ? 'more' : 'fewer'} than before`

export function Numbers({ k }: { k: string }) {
  const [data, setData] = useState<{ today: number; rows: StatRow[] } | null>(null), [err, setErr] = useState(''), [days, setDays] = useState<'7' | '30' | '90'>('30'), [city, setCity] = useState(''), [pick, setPick] = useState<Metric>('start')
  useEffect(() => {
    const load = () => { if (document.visibilityState === 'visible') api.stats(k).then(d => { setData(d); setErr('') }).catch(e => setErr((e as Error).message)) }
    load()
    const t = setInterval(load, 60_000)
    return () => clearInterval(t)
  }, [k])
  const s = useMemo(() => data && summarise(data.rows, Number(days), data.today, city), [data, days, city])
  if (!s) return <p role="status">{err || 'Loading numbers…'}</p>
  const of = (m: Metric) => s.now[m] ?? 0
  return <section className="numbers">
    <div className="filters"><Segmented label="Period" value={days} onChange={setDays} options={[{ id: '7', label: '7 days' }, { id: '30', label: '30 days' }, { id: '90', label: '90 days' }]} />
      <select id="stats-city" aria-label="City" value={city} onChange={e => setCity(e.target.value)}><option value="">All cities</option>{CITIES.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
    {err && <p className="error" role="alert">{err}</p>}
    <div className="tiles" role="radiogroup" aria-label="Show on the chart">{TILES.map(m => <button key={m} role="radio" aria-checked={pick === m} onClick={() => setPick(m)}>
      <small>{LABEL[m]}</small><b>{num.format(of(m))}</b>
      <small>{m === 'arrived' && s.arrivalRate != null ? `${Math.round(s.arrivalRate * 100)}% of finished trips` : s.prev ? change(of(m), s.prev[m] ?? 0) : '\u00a0'}</small>
    </button>)}</div>
    {city && <p className="dim">Contacts, notifications and app problems aren’t linked to a city, so they show as zero here.</p>}
    <Days title={LABEL[pick]} from={s.from} values={s.daily[pick] ?? Array<number>(Number(days)).fill(0)} />
    {Object.entries(METRICS).map(([group, ms]) => <div key={group}><h3>{group}</h3><table><thead><tr><th>Last {days} days</th><th>Total</th>{s.prev && <th>Before</th>}</tr></thead><tbody>
      {(Object.keys(ms) as Metric[]).map(m => <tr key={m} className={of(m) ? '' : 'zero'}><td><button onClick={() => { setPick(m); document.querySelector('.days')?.scrollIntoView({ block: 'center' }) }}>{LABEL[m]}</button></td><td>{num.format(of(m))}</td>{s.prev && <td>{num.format(s.prev[m] ?? 0)}</td>}</tr>)}
    </tbody></table></div>)}
    <p className="dim">Counting began with this version, apart from a few earlier invites, trips and reports still on record. Days run midnight to midnight in India. Your own testing is included.</p>
  </section>
}

/** One bar per day for a single measure. The table below carries the same values. */
function Days({ title, from, values }: { title: string; from: number; values: number[] }) {
  const [at, setAt] = useState<number | null>(null), n = values.length
  const peak = Math.max(...values), top = peak <= 4 ? 4 : [1, 2, 2.5, 5, 10].map(x => x * 10 ** Math.floor(Math.log10(peak))).find(x => x >= peak && Number.isInteger(x / 2)) ?? peak
  const move = (e: React.PointerEvent<HTMLDivElement>) => { const b = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - b.left) / b.width * n)))) }
  const step = (e: React.KeyboardEvent) => { const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (d) { e.preventDefault(); setAt(Math.max(0, Math.min(n - 1, (at ?? n - 1) + d))) } }
  return <figure className="days">
    <figcaption><b>{title}</b> <span className="dim">per day</span></figcaption>
    <div className="plot">
      <div className="axis" aria-hidden><span>{num.format(top)}</span><span>{num.format(top / 2)}</span><span>0</span></div>
      <div className="bars-area" tabIndex={0} role="img" aria-label={`${title} per day. Highest ${num.format(peak)}. Use the arrow keys to read each day.`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onKeyDown={step} onBlur={() => setAt(null)}>
        <i className="grid" /><i className="grid mid" />
        {values.map((v, i) => <span key={i} className={at === i ? 'on' : ''}><i style={{ height: `${v / top * 100}%`, minHeight: v ? 3 : 0 }} /></span>)}
        {at !== null && <div className="tip" role="status" style={{ left: `${Math.min(82, Math.max(18, (at + 0.5) / n * 100))}%` }}><b>{num.format(values[at])}</b> {date(from + at, true)}</div>}
        {!peak && <p className="none-yet">None in this period</p>}
      </div>
      <div className="dates" aria-hidden><span>{date(from)}</span><span>{date(from + Math.floor((n - 1) / 2))}</span><span>Today</span></div>
    </div>
    <details><summary>Show daily numbers</summary><div className="scroll"><table><thead><tr><th>Day</th><th>{title}</th></tr></thead><tbody>{values.map((v, i) => <tr key={i}><td>{date(from + i, true)}</td><td>{num.format(v)}</td></tr>).reverse()}</tbody></table></div></details>
  </figure>
}
