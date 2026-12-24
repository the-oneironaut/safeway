import { useState } from 'react'
import { api } from '../api.ts'
import { VERSION } from '../crash.tsx'
import { Sheet } from '../ui/bits.tsx'

export function FeedbackSheet({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState(''), [state, setState] = useState<'idle' | 'busy' | 'done'>('idle'), [err, setErr] = useState('')
  const send = async () => { setState('busy'); setErr(''); try { await api.feedback({ kind: 'message', text, version: VERSION }); setState('done') } catch (e) { setErr((e as Error).message); setState('idle') } }
  if (state === 'done') return <Sheet title="Thank you" onClose={onClose} foot={<button className="btn light" onClick={onClose}>Done</button>}><p>The team will see your message. We can’t reply, because we don’t know who sent it.</p></Sheet>
  return <Sheet title="Something wrong with the app?" onClose={onClose} foot={<button className="btn primary" disabled={text.trim().length < 3 || state === 'busy'} onClick={send}>{state === 'busy' ? 'Sending…' : 'Send'}</button>}>
    <label>What happened, and what did you expect?<textarea id="feedback" rows={5} maxLength={1000} value={text} onChange={e => setText(e.target.value)} /></label>
    {err && <p className="error" role="alert">{err}</p>}
    <p className="dim">We also get your app version and browser. Leave out names, numbers and addresses. This isn’t for emergencies: <a href="tel:112">call 112</a>.</p>
  </Sheet>
}
