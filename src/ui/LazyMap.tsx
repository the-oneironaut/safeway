import { lazy, Suspense, type ComponentProps } from 'react'
// The map is most of the download, so the form appears first
const Full = lazy(() => import('./MapView.tsx'))
export const MapView = (p: ComponentProps<typeof Full>) => <Suspense fallback={<div className="map" />}><Full {...p} /></Suspense>
