import { api } from './api.ts'
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
export const pushSupported = 'PushManager' in window && 'serviceWorker' in navigator && 'Notification' in window

/** This phone's push address, if alerts are already on */
export async function currentSub() {
  if (!pushSupported || Notification.permission !== 'granted') return null
  return (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null
}
/** Asks permission and returns the details the server needs. Call from a tap. */
export async function subscribe() {
  if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in your browser settings, then try again.')
  const { push } = await api.config()
  if (!push) throw new Error('Alerts aren’t available right now. Try again later.')
  const reg = await navigator.serviceWorker.ready
  const existing = await reg.pushManager.getSubscription()
  const sub = existing ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(push) })
    .catch(() => { throw new Error('This browser couldn’t turn on alerts. Try Chrome, or check that notifications are allowed on this phone.') })
  // Google can silently lose messages sent in the first second of a new subscription (12 of 27 in
  // our test), so don't tell anyone alerts are on until that has passed
  if (!existing) await new Promise(r => setTimeout(r, 3000))
  const j = sub.toJSON()
  return { endpoint: sub.endpoint, ...j.keys }
}
