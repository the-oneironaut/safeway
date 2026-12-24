import { useEffect, useState } from 'react'
import { api } from './api.ts'
import { get, useStore } from './store.ts'

export type LinkState = 'on' | 'waiting' | 'none' | 'unknown'
let known: Record<string, boolean> | null = null
/** Whether each contact's phone is connected, refreshed while the screen is open */
export function useLinks() {
  const { contacts } = useStore(), [map, setMap] = useState(known), ids = contacts.map(c => c.link ?? '').join()
  useEffect(() => {
    if (!ids.replace(/,/g, '')) return
    let live = true
    const load = () => { if (document.visibilityState === 'visible') api.links(get().key).then(r => { known = Object.fromEntries(r.map(l => [l.id, l.on])); if (live) setMap(known) }).catch(() => {}) }
    load()
    const t = setInterval(load, 8000)
    document.addEventListener('visibilitychange', load)
    return () => { live = false; clearInterval(t); document.removeEventListener('visibilitychange', load) }
  }, [ids])
  return (link?: string): LinkState => !link ? 'none' : !map ? 'unknown' : map[link] ? 'on' : 'waiting'
}
