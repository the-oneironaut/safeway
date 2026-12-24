import { createECDH, createPublicKey, randomBytes, verify } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import * as ece from 'http_ece'
import { b64, encrypt, send, unb64, validEndpoint, vapidHeader } from '../worker/push.ts'

it('encrypts so that a standard client can decrypt', async () => {
  const them = createECDH('prime256v1'); them.generateKeys()
  const auth = randomBytes(16)
  const out = await encrypt({ endpoint: '', p256dh: b64(them.getPublicKey()), auth: b64(auth) }, 'She pressed SOS ✓')
  expect(ece.decrypt(Buffer.from(out), { version: 'aes128gcm', privateKey: them, authSecret: auth }).toString()).toBe('She pressed SOS ✓')
})
it('signs a verifiable VAPID token', async () => {
  const k = createECDH('prime256v1'); k.generateKeys()
  const pub = k.getPublicKey()
  const h = await vapidHeader('https://fcm.googleapis.com/x', { publicKey: b64(pub), privateKey: b64(k.getPrivateKey()), subject: 'mailto:a@example.com' })
  const [a, b, sig] = h.match(/t=([^,]+)/)![1].split('.')
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } })
  expect(verify('sha256', Buffer.from(`${a}.${b}`), { key, dsaEncoding: 'ieee-p1363' }, unb64(sig))).toBe(true)
})
it('only accepts real push services', () => {
  expect(validEndpoint('https://fcm.googleapis.com/fcm/send/x')).toBe(true)
  expect(validEndpoint('https://web.push.apple.com/x')).toBe(true)
  for (const u of ['http://fcm.googleapis.com/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/x', 'https://evilpush.apple.com/x', 'https://169.254.169.254/', 'nope']) expect(validEndpoint(u)).toBe(false)
})

afterEach(() => vi.unstubAllGlobals())
it('retries a dropped or busy send, but not a refused or expired one', async () => {
  const them = createECDH('prime256v1'); them.generateKeys(); const k = createECDH('prime256v1'); k.generateKeys()
  const sub = { endpoint: 'https://fcm.googleapis.com/x', p256dh: b64(them.getPublicKey()), auth: b64(randomBytes(16)) }, v = { publicKey: b64(k.getPublicKey()), privateKey: b64(k.getPrivateKey()), subject: 'https://example.com' }
  const run = async (...replies: (number | Error)[]) => { const f = vi.fn(async () => { const r = replies.shift()!; if (r instanceof Error) throw r; return new Response(null, { status: r }) }); vi.stubGlobal('fetch', f); return [await send(sub, v, {}), f.mock.calls.length] }
  expect(await run(new Error('dropped'), 503, 201)).toEqual(['sent', 3])
  expect(await run(503, 503, 503)).toEqual(['failed', 3])
  expect(await run(410)).toEqual(['gone', 1]); expect(await run(403)).toEqual(['failed', 1])
})
