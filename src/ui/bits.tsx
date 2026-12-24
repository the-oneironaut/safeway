import { X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import type { Analysis } from '../../shared/score.ts'

/** The route drawn as a string of street lamps: bright where places are open, dark where they aren't */
export function Lamps({ strip, label }: { strip: number[]; label: string }) {
  return <div className="lamps" role="img" aria-label={label}>{strip.map((v, i) => <i key={i} style={{ '--v': v.toFixed(2) } as never} />)}</div>
}
export function Ring({ value, size = 64 }: { value: number; size?: number }) {
  const c = 2 * Math.PI * 27
  return <div className="ring" style={{ width: size, height: size }}>
    <svg viewBox="0 0 64 64" aria-hidden><circle cx="32" cy="32" r="27" /><circle cx="32" cy="32" r="27" strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} /></svg>
    <b>{value}</b>
  </div>
}
export function Sheet({ title, onClose, children, foot }: { title: string; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), close = useRef(onClose)
  close.current = onClose
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close() }, [])
  return <dialog ref={ref} className="sheet" aria-label={title} onCancel={e => { e.preventDefault(); close.current() }} onClick={e => { if (e.target === ref.current) onClose() }}>
    <div className="sheet-in">
      <header><h2>{title}</h2><button className="icon" aria-label="Close" onClick={onClose}><X /></button></header>
      <div className="sheet-body">{children}</div>
      {foot && <footer>{foot}</footer>}
    </div>
  </dialog>
}
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string; icon?: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(o => <button key={o.id} role="radio" aria-checked={o.id === value} onClick={() => onChange(o.id)}>{o.icon}{o.label}</button>)}</div>
}
export const lampLabel = (a: Analysis) => a.quiet.length ? `Activity along the route, with ${a.quiet.length} quiet ${a.quiet.length === 1 ? 'stretch' : 'stretches'}` : 'Activity along the route, with no long quiet stretches'
