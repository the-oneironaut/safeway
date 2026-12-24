import { Briefcase, Clock, Home, LocateFixed, Map as MapIcon, MapPin } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { LL } from '../../shared/types.ts'
import { api } from '../api.ts'
import { centre, cityById, searchCity } from '../plan.ts'
import { useStore, type Spot } from '../store.ts'
import { Sheet } from './bits.tsx'

export function locate(): Promise<GeolocationPosition> {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) return no(new Error('This browser can’t share your location.'))
    navigator.geolocation.getCurrentPosition(ok, e => no(new Error(e.code === 1 ? 'Location is turned off for Safeway. Allow it in your browser settings, or search for a place.' : 'Your location could not be found. Try again outdoors, or search for a place.')), { enableHighAccuracy: true, timeout: 12_000, maximumAge: 20_000 })
  })
}
export async function nameOf(at: LL): Promise<Spot> {
  const [hit] = await api.reverse(at).catch(() => [])
  return { name: hit?.name ?? 'Pinned place', area: hit?.area, at }
}

export function SpotPicker({ title, onDone, onClose, onMap, here }: { title: string; onDone: (s: Spot) => void; onClose: () => void; onMap?: () => void; here?: boolean }) {
  const s = useStore(), [q, setQ] = useState(''), [hits, setHits] = useState<Spot[] | null>(null), [note, setNote] = useState(''), [busy, setBusy] = useState(false)
  const city = cityById(s.city)
  useEffect(() => {
    setNote('')
    if (q.trim().length < 3) { setHits(null); return }
    let on = true
    const t = setTimeout(async () => {
      try { const r = await api.search(q.trim(), centre(city), city.bbox); if (on) { setHits(r); if (!r.length) setNote(`Nothing found in ${city.name}. Try a nearby landmark or a different spelling.`) } } catch (e) {
        const local = await searchCity(city, q.trim()).catch(() => [])
        if (!on) return
        setHits(local); setNote(local.length ? 'Full search isn’t responding, so these are only places we have saved.' : `${(e as Error).message} You can also choose on the map.`)
      }
    }, 350)
    return () => { on = false; clearTimeout(t) }
  }, [q, city])
  const useHere = async () => {
    setBusy(true); setNote('')
    try { const { coords } = await locate(), at: LL = [coords.latitude, coords.longitude]; onDone({ ...(await nameOf(at)), at }) } catch (e) { setNote((e as Error).message); setBusy(false) }
  }
  const row = (spot: Spot, icon: React.ReactNode, label?: string) => <li key={(label ?? '') + spot.name + spot.at}><button className="row" onClick={() => onDone(spot)}>{icon}<span><b>{label ?? spot.name}</b><small>{label ? spot.name : spot.area}</small></span></button></li>
  return <Sheet title={title} onClose={onClose}>
    <input id="spot-search" autoFocus type="search" autoComplete="off" placeholder={`Search in ${city.name}`} aria-label={`Search in ${city.name}`} value={q} onChange={e => setQ(e.target.value)} />
    {note && <p className="note" role="status">{note}</p>}
    <ul className="rows">
      {hits ? hits.map(h => row(h, <MapPin />)) : <>
        {here && <li><button className="row" onClick={useHere} disabled={busy}><LocateFixed /><span><b>{busy ? 'Finding you…' : 'Use my location'}</b></span></button></li>}
        {onMap && <li><button className="row" onClick={onMap}><MapIcon /><span><b>Choose on the map</b></span></button></li>}
        {s.home && row(s.home, <Home />, 'Home')}
        {s.work && row(s.work, <Briefcase />, 'Work')}
        {s.recent.map(r => row(r, <Clock />))}
      </>}
    </ul>
  </Sheet>
}
