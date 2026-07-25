// AES-256-GCM at-rest encryption for QuickBooks OAuth tokens.
// Item 9 requires tokens encrypted at rest; unlike gmail_connections (plaintext),
// QBO tokens are ciphertext in the DB and only ever decrypted server-side.
// Stored as `iv:authTag:ciphertext`, all base64. The key is derived from any-length
// QUICKBOOKS_TOKEN_KEY via SHA-256 so operators can use a passphrase or a raw key.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'

const ALGO = 'aes-256-gcm'
const IV_BYTES = 12

function key(): Buffer {
  const secret = process.env.QUICKBOOKS_TOKEN_KEY
  if (!secret) throw new Error('QUICKBOOKS_TOKEN_KEY is not set — QBO tokens cannot be encrypted')
  return createHash('sha256').update(secret).digest()
}

export function encryptToken(plaintext: string): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGO, key(), iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`
}

export function decryptToken(payload: string): string {
  const [ivB64, tagB64, ctB64] = payload.split(':')
  if (!ivB64 || !tagB64 || !ctB64) throw new Error('Malformed encrypted token')
  const decipher = createDecipheriv(ALGO, key(), Buffer.from(ivB64, 'base64'))
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8')
}
