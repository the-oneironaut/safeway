// Web Push for Workers: VAPID (RFC 8292) and aes128gcm payloads (RFC 8291), using only WebCrypto.
export interface Subscription { endpoint: string; p256dh: string; auth: string }
export interface Vapid { publicKey: string; privateKey: string; subject: string }

const enc = new TextEncoder()
export const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of parts) { out.set(p, i); i += p.length }
  return out
}
async function hkdf(secret: Uint8Array, salt: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey('raw', secret as BufferSource, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, key, bytes * 8))
}

export async function encrypt(sub: Subscription, text: string) {
  const theirs = unb64(sub.p256dh)
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey) as ArrayBuffer)
  const peer = await crypto.subtle.importKey('raw', theirs as BufferSource, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peer } as never, pair.privateKey, 256))
  const ikm = await hkdf(shared, unb64(sub.auth), join(enc.encode('WebPush: info\0'), theirs, ours), 32)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const cek = await hkdf(ikm, salt, enc.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(ikm, salt, enc.encode('Content-Encoding: nonce\0'), 12)
  const key = await crypto.subtle.importKey('raw', cek as BufferSource, 'AES-GCM', false, ['encrypt'])
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource }, key, join(enc.encode(text), new Uint8Array([2])) as BufferSource)
  const size = new Uint8Array(4)
  new DataView(size.buffer).setUint32(0, 4096)
  return join(salt, size, new Uint8Array([ours.length]), ours, new Uint8Array(body))
}

export async function vapidHeader(endpoint: string, v: Vapid) {
  const pub = unb64(v.publicKey)
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64(pub.slice(1, 33)), y: b64(pub.slice(33, 65)), d: v.privateKey }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const part = (o: object) => b64(enc.encode(JSON.stringify(o)))
  const head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: v.subject })}`
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head))
  return `vapid t=${head}.${b64(sig)}, k=${v.publicKey}`
}

// Only real push services, so the endpoint a client sends can't aim our requests elsewhere
const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/
export function validEndpoint(url: string) {
  try { const u = new URL(url); return u.protocol === 'https:' && !u.port && HOSTS.test(u.hostname) } catch { return false }
}

/** 'gone' means the subscription no longer exists and should be deleted */
export async function send(sub: Subscription, v: Vapid, data: object): Promise<'sent' | 'gone' | 'failed'> {
  // An SOS may hang on this, so a dropped connection or a busy push service gets two more goes
  for (let i = 0; ; i++) {
    const r = await fetch(sub.endpoint, {
      method: 'POST', signal: AbortSignal.timeout(6000),
      headers: { authorization: await vapidHeader(sub.endpoint, v), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '3600', urgency: 'high' },
      body: await encrypt(sub, JSON.stringify(data)) as BodyInit,
    }).catch(e => { console.warn('push error', (e as Error).message); return null })
    if (r?.ok) return 'sent'
    if (r) console.warn('push rejected', r.status)
    if (r?.status === 404 || r?.status === 410) return 'gone'
    if (i === 2 || (r && r.status < 500 && r.status !== 429)) return 'failed'
    await new Promise(ok => setTimeout(ok, 500 * (i + 1)))
  }
}
