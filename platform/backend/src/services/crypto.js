import crypto from 'node:crypto';
import { config } from '../config.js';

const derive = (purpose, secret = config.appSecret) => Buffer.from(crypto.hkdfSync('sha256', secret, 'pmp', purpose, 32));

// AES-256-GCM, "v1:iv:tag:ciphertext". `context` (e.g. the user id) is authenticated: a value copied to another
// row does not decrypt. purpose: each kind of secret has its own key.
export function encrypt(plain, context, purpose = 'totp') {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', derive(purpose), iv, { authTagLength: 16 });
  c.setAAD(Buffer.from(String(context)));
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), enc.toString('base64url')].join(':');
}
export function decrypt(blob, context, purpose = 'totp', secret = config.appSecret) {     // secret: of the server a backup came from
  const [v, iv, tag, enc] = String(blob).split(':');
  if (v !== 'v1') throw new Error('Unknown cipher version');
  const d = crypto.createDecipheriv('aes-256-gcm', derive(purpose, secret), Buffer.from(iv, 'base64url'), { authTagLength: 16 });
  d.setAAD(Buffer.from(String(context)));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
}

export const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
export const randomToken = () => crypto.randomBytes(32).toString('base64url');
export const recoveryHash = code => crypto.createHmac('sha256', derive('recovery'))
  .update(String(code || '').trim().toLowerCase()).digest('hex');

// n characters of an alphabet, without modulo bias
function randomChars(abc, n) {
  let s = '';
  const cut = 256 - (256 % abc.length);
  while (s.length < n) for (const x of crypto.randomBytes(n * 2)) if (x < cut && s.length < n) s += abc[x % abc.length];
  return s;
}
export const recoveryCodes = () => Array.from({ length: 10 }, () =>
  randomChars('abcdefghjkmnpqrstuvwxyz23456789', 12).match(/.{4}/g).join('-'));
// No look-alikes (0 O o 1 l I): these are read aloud or copied by hand.
export function temporaryPassword() {
  for (;;) {
    const s = randomChars('abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', 16);
    if (/[a-z]/i.test(s) && /\d/.test(s)) return s;
  }
}
