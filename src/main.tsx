import '@fontsource-variable/anek-latin'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { Connect } from './screens/Connect.tsx'
import { Moderate } from './screens/Moderate.tsx'
import { Watch } from './screens/Watch.tsx'
import './style.css'

if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js').catch(() => {})
const invite = location.pathname.match(/^\/c\/([\w-]+)$/)?.[1]
const trip = location.pathname.match(/^\/t\/([\w-]+)$/)?.[1]
if (trip || invite) document.querySelector('link[rel=manifest]')!.setAttribute('href', trip ? `/api/watch/${trip}/manifest` : `/api/connect/${invite}/manifest`)
createRoot(document.getElementById('root')!).render(trip ? <Watch id={trip} /> : invite ? <Connect id={invite} /> : location.pathname === '/moderate' ? <Moderate /> : <App />)
