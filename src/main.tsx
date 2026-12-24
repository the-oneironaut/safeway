import '@fontsource-variable/anek-latin'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { Moderate } from './screens/Moderate.tsx'
import { Watch } from './screens/Watch.tsx'
import './style.css'

if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js').catch(() => {})
const trip = location.pathname.match(/^\/t\/([\w-]+)$/)?.[1]
if (trip) document.querySelector('link[rel=manifest]')!.setAttribute('href', `/api/watch/${trip}/manifest`)
createRoot(document.getElementById('root')!).render(trip ? <Watch id={trip} /> : location.pathname === '/moderate' ? <Moderate /> : <App />)
