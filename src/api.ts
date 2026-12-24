import type { LL, Mode, Report, ReportKind, TripView } from '../shared/types.ts'
import type { StatRow } from '../shared/stats.ts'

export class ApiError extends Error { constructor(message: string, readonly status: number) { super(message) } }
async function call<T>(path: string, body?: object, secret?: string, method = body ? 'POST' : 'GET'): Promise<T> {
  let r: Response
  try {
    r = await fetch(`/api${path}`, { method, body: body && JSON.stringify(body), headers: { ...(body && { 'content-type': 'application/json' }), ...(secret && { authorization: `Bearer ${secret}` }) }, signal: AbortSignal.timeout(30_000) })
  } catch { throw new ApiError('You seem to be offline. Check your connection and try again.', 0) }
  const data = await r.json().catch(() => ({})) as T & { error?: string }
  if (!r.ok) throw new ApiError(data.error ?? 'Something went wrong. Try again.', r.status)
  return data
}
export interface Feedback { id: number; kind: 'message' | 'crash'; text: string; version: string; browser: string; count: number; done: number; updated_at: number }
export interface AdminReport { id: number; kind: ReportKind; lat: number; lon: number; status: string; count: number }
export const api = {
  config: () => call<{ push: string | null }>('/config'),
  /** Counts only that it happened and in which city */
  tally: (what: 'search' | 'route_failed' | 'search_failed', city: string) => { call('/tally', { what, city }).catch(() => {}) },
  reports: (bbox: number[]) => call<Report[]>(`/reports?bbox=${bbox.join()}`),
  report: (kind: ReportKind, at: LL, device: string) => call<{ shown: boolean }>('/reports', { kind, at, device }),
  start: (b: { name: string; dest: string; destAt: LL; shape: LL[]; mode: Mode; etaAt: number; links?: string[]; sos?: boolean }, key: string) => call<{ id: string; secret: string; told: string[] }>(b.sos ? '/trips?sos=1' : '/trips', b, key),
  share: (id: string, s: string, links: string[], key: string) => call<{ told: string[] }>(`/trips/${id}/share`, { links, key }, s),
  ping: (id: string, s: string, b: { at: LL; time: number; accuracy: number; battery?: number }) => call(`/trips/${id}/ping`, b, s),
  extend: (id: string, s: string, minutes: number) => call<{ etaAt: number }>(`/trips/${id}/extend`, { minutes }, s),
  sos: (id: string, s: string, at: LL | undefined, links: string[], key: string) => call<{ watchers: number }>(`/trips/${id}/sos`, { at, links, key }, s),
  clear: (id: string, s: string) => call(`/trips/${id}/clear`, {}, s),
  end: (id: string, s: string, arrived: boolean) => call(`/trips/${id}/end`, { arrived }, s),
  watch: (id: string) => call<TripView>(`/watch/${encodeURIComponent(id)}`),
  subscribe: (id: string, b: object) => call(`/watch/${encodeURIComponent(id)}/subscribe`, b),
  watching: (id: string, endpoint: string) => call<{ on: boolean }>(`/watch/${encodeURIComponent(id)}/watching`, { endpoint }),
  links: (key: string) => call<{ id: string; on: boolean }[]>('/links', undefined, key),
  invite: (key: string, name: string) => call<{ id: string }>('/links', { name }, key),
  unlink: (key: string, id: string) => call(`/links/${id}/remove`, {}, key),
  testLink: (key: string, id: string) => call<{ sent: boolean }>(`/links/${id}/test`, {}, key),
  connection: (id: string, endpoint?: string) => call<{ name: string; state: 'open' | 'you' | 'taken'; trip: string | null }>(`/connect/${encodeURIComponent(id)}`, { endpoint }),
  connect: (id: string, sub: object) => call(`/connect/${encodeURIComponent(id)}/on`, sub),
  disconnect: (id: string, endpoint: string) => call(`/connect/${encodeURIComponent(id)}/off`, { endpoint }),
  adminReports: (key: string) => call<AdminReport[]>('/admin/reports', undefined, key),
  feedback: (b: { kind: 'message' | 'crash'; text: string; version: string }) => call('/feedback', b),
  adminFeedback: (key: string) => call<Feedback[]>('/admin/feedback', undefined, key),
  resolve: (key: string, id: number, done: boolean) => call(`/admin/feedback/${id}`, { done }, key),
  adminAlerts: (key: string, act: 'on' | 'off' | 'check', sub: object) => call<{ on: boolean }>(`/admin/alerts/${act}`, sub, key),
  stats: (key: string) => call<{ today: number; rows: StatRow[] }>('/admin/stats', undefined, key),
  seen: (city: string, first: boolean) => call('/seen', { city, first }),
  moderate: (key: string, id: number, status: string) => call(`/admin/reports/${id}`, { status }, key),
}
