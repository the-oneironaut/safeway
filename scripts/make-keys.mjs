// Prints the secrets the server needs. Usage: node scripts/make-keys.mjs mailto:you@example.com > .dev.vars
import { createECDH, randomBytes } from 'node:crypto'
const k = createECDH('prime256v1'); k.generateKeys()
console.log(`VAPID_PUBLIC=${k.getPublicKey('base64url')}
VAPID_PRIVATE=${Buffer.concat([Buffer.alloc(32), k.getPrivateKey()]).subarray(-32).toString('base64url')}
VAPID_SUBJECT=${process.argv[2] ?? 'mailto:admin@example.com'}
ADMIN_TOKEN=${randomBytes(24).toString('base64url')}
HASH_SALT=${randomBytes(24).toString('base64url')}`)
