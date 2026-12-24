import { LngLatBounds, Map as GLMap, Popup, setWorkerUrl, type GeoJSONSource, type LayerSpecification } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { useEffect, useRef, useState } from 'react'
import { measure, resample } from '../../shared/geo.ts'
import type { Feature } from 'geojson'
import type { LL, Report } from '../../shared/types.ts'
import type { PassedPlace, Stretch } from '../../shared/score.ts'
import { CAT, KIND } from '../util.ts'

setWorkerUrl(workerUrl)

export interface MapRoute { id: string; shape: LL[]; selected: boolean; quiet?: Stretch[] }
interface Props {
  center: LL; routes?: MapRoute[]; places?: Pick<PassedPlace, 'place' | 'state'>[]; reports?: Report[]
  from?: LL | null; to?: LL | null; me?: LL | null; trail?: LL[]; follow?: boolean
  onSelect?: (id: string) => void; onPick?: (p: LL) => void; label: string
}
const xy = (p: LL) => [p[1], p[0]]
const font = { 'text-font': ['Noto Sans Regular'] }
const road = (id: string, classes: string[], color: string, w: [number, number]): LayerSpecification => ({
  id, type: 'line', source: 'omt', 'source-layer': 'transportation', filter: ['match', ['get', 'class'], classes, true, false],
  layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 10, w[0], 18, w[1]] },
})
const base: LayerSpecification[] = [
  { id: 'bg', type: 'background', paint: { 'background-color': '#181020' } },
  { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', paint: { 'fill-color': '#1a1f24', 'fill-opacity': 0.8 } },
  { id: 'green', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['match', ['get', 'class'], ['wood', 'grass'], true, false], paint: { 'fill-color': '#1a1f24', 'fill-opacity': 0.6 } },
  { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': '#15233a' } },
  { id: 'building', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': '#22172c' } },
  road('minor', ['minor', 'service', 'track', 'path'], '#33253f', [0.2, 12]),
  road('mid', ['tertiary', 'secondary'], '#483757', [0.8, 18]),
  road('main', ['primary', 'trunk', 'motorway'], '#5f4a70', [1.4, 22]),
  { id: 'rail', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: ['match', ['get', 'class'], ['rail', 'transit'], true, false], paint: { 'line-color': '#3c4a5e', 'line-width': 1, 'line-dasharray': [4, 3] } },
]
const labels: LayerSpecification[] = [
  { id: 'road-name', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 13, layout: { ...font, 'symbol-placement': 'line', 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']], 'text-size': 11 }, paint: { 'text-color': '#a18db0', 'text-halo-color': '#181020', 'text-halo-width': 1.5 } },
  { id: 'place-name', type: 'symbol', source: 'omt', 'source-layer': 'place', filter: ['match', ['get', 'class'], ['city', 'town', 'suburb', 'quarter', 'neighbourhood', 'village'], true, false], layout: { ...font, 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']], 'text-size': ['interpolate', ['linear'], ['zoom'], 10, 11, 15, 14], 'text-max-width': 8 }, paint: { 'text-color': '#c9b8d4', 'text-halo-color': '#181020', 'text-halo-width': 1.5 } },
]
const empty = { type: 'FeatureCollection' as const, features: [] }
const line = (shape: LL[], properties = {}): Feature => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: shape.map(xy) } })
const point = (p: LL, properties = {}): Feature => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: xy(p) } })
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches

function slice(shape: LL[], q: Stretch) {
  const total = measure(shape).at(-1)!
  return resample(shape, Math.max(10, total / 800)).filter(s => s.m >= q.from && s.m <= q.to).map(s => s.at)
}

export default function MapView(p: Props) {
  const box = useRef<HTMLDivElement>(null), map = useRef<GLMap | null>(null), live = useRef(p)
  const [ready, setReady] = useState(false), [failed, setFailed] = useState(false)
  live.current = p

  useEffect(() => {
    let m: GLMap
    try {
      m = new GLMap({
        container: box.current!, center: xy(live.current.center) as [number, number], zoom: 12, attributionControl: { compact: true }, dragRotate: false,
        style: {
          version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
          sources: {
            omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
            ...Object.fromEntries(['routes', 'quiet', 'trail', 'places', 'reports', 'ends'].map(id => [id, { type: 'geojson', data: empty }])),
          },
          layers: [
            ...base,
            { id: 'route-hit', type: 'line', source: 'routes', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 28 } },
            { id: 'route-other', type: 'line', source: 'routes', filter: ['!', ['get', 'selected']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#a892b8', 'line-width': 4, 'line-opacity': 0.75 } },
            { id: 'route-glow', type: 'line', source: 'routes', filter: ['get', 'selected'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffc46b', 'line-width': 20, 'line-blur': 16, 'line-opacity': 0.4 } },
            { id: 'route-on', type: 'line', source: 'routes', filter: ['get', 'selected'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffc46b', 'line-width': 5 } },
            { id: 'quiet-line', type: 'line', source: 'quiet', layout: { 'line-join': 'round' }, paint: { 'line-color': '#6d4bd0', 'line-width': 5 } },
            { id: 'trail-line', type: 'line', source: 'trail', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#f6eef7', 'line-width': 3, 'line-dasharray': [0.5, 2] } },
            ...labels,
            { id: 'place-dots', type: 'circle', source: 'places', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 2.5, 16, 7], 'circle-color': ['case', ['==', ['get', 'state'], 'closed'], '#181020', ['get', 'color']], 'circle-opacity': ['case', ['==', ['get', 'state'], 'usual'], 0.6, 1], 'circle-stroke-width': ['case', ['==', ['get', 'state'], 'closed'], 1, 1.5], 'circle-stroke-color': ['case', ['==', ['get', 'state'], 'closed'], '#7d6b8a', '#181020'] } },
            { id: 'report-dots', type: 'circle', source: 'reports', paint: { 'circle-radius': 9, 'circle-color': '#ff5d6c', 'circle-opacity': 0.35, 'circle-stroke-width': 2, 'circle-stroke-color': '#ff5d6c' } },
            { id: 'end-dots', type: 'circle', source: 'ends', paint: { 'circle-radius': ['match', ['get', 'k'], 'me', 9, 7], 'circle-color': ['match', ['get', 'k'], 'me', '#5aa2ff', 'to', '#f6eef7', '#181020'], 'circle-stroke-width': 3, 'circle-stroke-color': ['match', ['get', 'k'], 'to', '#181020', '#f6eef7'] } },
          ],
        },
      })
    } catch { setFailed(true); return } // no WebGL
    map.current = m
    m.touchZoomRotate.disableRotation()
    m.on('load', () => setReady(true))
    m.on('click', e => {
      const pr = live.current
      if (pr.onPick) return pr.onPick([e.lngLat.lat, e.lngLat.lng])
      const f = m.queryRenderedFeatures(e.point, { layers: ['place-dots', 'report-dots'] })[0]
      if (f) {
        const el = document.createElement('div')
        const b = document.createElement('strong'), s = document.createElement('span')
        b.textContent = String(f.properties.title); s.textContent = String(f.properties.sub)
        el.appendChild(b as Node); el.appendChild(s as Node)
        new Popup({ closeButton: false, offset: 10 }).setLngLat(e.lngLat).setDOMContent(el).addTo(m)
        return
      }
      const r = m.queryRenderedFeatures(e.point, { layers: ['route-hit'] })[0]
      if (r) pr.onSelect?.(String(r.properties.id))
    })
    const ro = new ResizeObserver(() => m.resize())
    ro.observe(box.current!)
    return () => { ro.disconnect(); m.remove(); map.current = null }
  }, [])

  const put = (id: string, features: Feature[]) => (map.current?.getSource(id) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features })
  useEffect(() => {
    if (!ready) return
    put('routes', (p.routes ?? []).map(r => line(r.shape, { id: r.id, selected: r.selected })))
    put('quiet', (p.routes ?? []).filter(r => r.selected).flatMap(r => (r.quiet ?? []).map(q => slice(r.shape, q)).filter(s => s.length > 1).map(s => line(s))))
  }, [ready, p.routes])
  useEffect(() => {
    if (ready) put('places', (p.places ?? []).map(({ place, state }) => point(place.at, { state, color: CAT[place.cat].color, title: place.name || CAT[place.cat].label, sub: `${CAT[place.cat].label} · ${state === 'open' ? 'listed open' : state === 'usual' ? 'usually open' : 'likely closed'} when you pass` })))
  }, [ready, p.places])
  useEffect(() => { if (ready) put('reports', (p.reports ?? []).map(r => point(r.at, { title: KIND[r.kind].label, sub: `Reported by ${r.count} ${r.count === 1 ? 'person' : 'people'}` }))) }, [ready, p.reports])
  useEffect(() => { if (ready) put('trail', (p.trail?.length ?? 0) > 1 ? [line(p.trail!)] : []) }, [ready, p.trail])
  useEffect(() => {
    if (ready) put('ends', [p.from && point(p.from, { k: 'from' }), p.to && point(p.to, { k: 'to' }), p.me && point(p.me, { k: 'me' })].filter(x => !!x))
  }, [ready, p.from, p.to, p.me])

  // Frame the routes when they change, not every time a different one is chosen
  const frame = (p.routes ?? []).map(r => `${r.shape.length}:${r.shape[0]}`).join() || `${p.from}|${p.to}`
  useEffect(() => {
    const pts = [...(p.routes ?? []).flatMap(r => r.shape), ...[p.from, p.to].filter(x => !!x)]
    if (!ready || !pts.length || (p.follow && p.me)) return
    const b = new LngLatBounds()
    pts.forEach(x => b.extend(xy(x) as [number, number]))
    map.current!.fitBounds(b, { padding: 44, maxZoom: 15, duration: reduced ? 0 : 600 })
  }, [ready, frame])
  useEffect(() => { if (ready && p.follow && p.me) map.current!.easeTo({ center: xy(p.me) as [number, number], zoom: Math.max(15, map.current!.getZoom()), duration: reduced ? 0 : 600 }) }, [ready, p.follow, p.me?.[0], p.me?.[1]])
  useEffect(() => { if (ready && !p.routes?.length && !p.from && !p.to) map.current!.jumpTo({ center: xy(p.center) as [number, number], zoom: 12 }) }, [p.center[0], p.center[1]])

  return <div className={`map${p.onPick ? ' picking' : ''}`} role="region" aria-label={p.label}>{failed ? <p className="map-off">The map can’t be drawn on this device. Everything else still works.</p> : <div ref={box} />}</div>
}
