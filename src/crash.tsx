import { Component, type ReactNode } from 'react'
import { scrub } from '../shared/scrub.ts'
import { api } from './api.ts'

declare const __VERSION__: string
export const VERSION = __VERSION__
const sent = new Set<string>()

/** Sends the error text and nothing about the person. At most three different crashes per visit. */
function report(e: unknown) {
  if (!import.meta.env.PROD || !(e instanceof Error) || e.name === 'AbortError' || /ResizeObserver/.test(e.message)) return
  // Browser extensions throw inside our page too
  if (/(chrome|moz|safari-web)-extension:/.test(e.stack ?? '')) return
  const text = scrub(`${e.name}: ${e.message}\n${(e.stack ?? '').split('\n').filter(l => !l.includes(e.message)).slice(0, 6).join('\n')}`).slice(0, 1500)
  if (sent.has(text) || sent.size >= 3) return
  sent.add(text)
  api.feedback({ kind: 'crash', text, version: VERSION }).catch(() => {})
}
export function watchForCrashes() {
  window.addEventListener('error', (e: ErrorEvent) => report(e.error))
  window.addEventListener('unhandledrejection', (e: PromiseRejectionEvent) => report(e.reason))
}
/** If a screen breaks, help must still be one tap away */
export class Safety extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError = () => ({ broken: true })
  componentDidCatch(e: unknown) { report(e) }
  render() {
    return this.state.broken ? <main className="solo"><h1>Something broke</h1><p>We’ve been told. Reloading usually fixes it, and a trip you’re sharing will carry on.</p><button className="btn primary" onClick={() => location.reload()}>Reload Safeway</button><a className="btn danger" href="tel:112">Call 112</a></main> : this.props.children
  }
}
