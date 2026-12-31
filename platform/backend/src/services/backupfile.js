// The format of an encrypted backup, and nothing else: magic, header (JSON), then pieces of AES-256-GCM. Each piece is
// numbered and the last one is marked, so a file that was cut, reordered or changed is refused, never half read.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';

const MAGIC = Buffer.from('PMPBACK1'), PIECE = 1024 * 1024, TAG = 16;
export class BackupError extends Error { constructor(code) { super(code); this.code = code; } }

// The recovery key: 160 random bits as 8 groups of 4, without 0 1 8 9 (they look like letters).
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newKey() {
  let n = BigInt('0x' + crypto.randomBytes(20).toString('hex')), s = '';
  for (let i = 0; i < 32; i++) { s = ABC[Number(n & 31n)] + s; n >>= 5n; }
  return s.match(/.{4}/g).join('-');
}
// → as newKey() writes it, whatever the case and the separators, and with 0 1 8 read as O I B; null when it cannot be one
export const readKey = v => { const s = String(v ?? '').toUpperCase().replace(/[018]/g, c => ({ 0: 'O', 1: 'I', 8: 'B' })[c]).replace(/[^A-Z2-7]/g, ''); return s.length === 32 ? s.match(/.{4}/g).join('-') : null; };
export const keyId = key => crypto.createHash('sha256').update('pmp-backup-id:' + key).digest('hex').slice(0, 12);

const cipherKey = (key, salt) => Buffer.from(crypto.hkdfSync('sha256', key, salt, 'pmp-backup', 32));
const nonce = (n, last) => { const b = Buffer.alloc(12); b.writeUInt32BE(n, 7); b[11] = last ? 1 : 0; return b; };
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

// meta: goes in first, encrypted like the rest. info: readable without the key.
export async function* seal(source, key, meta, info) {
  const salt = crypto.randomBytes(16), header = Buffer.from(JSON.stringify({ ...info, key: keyId(key), salt: salt.toString('base64') })), k = cipherKey(key, salt);
  const head = Buffer.concat([MAGIC, u32(header.length), header]);
  let n = 0;
  const piece = (data, last) => {
    const c = crypto.createCipheriv('aes-256-gcm', k, nonce(n++, last), { authTagLength: TAG });
    c.setAAD(head);
    return Buffer.concat([u32(data.length), c.update(data), c.final(), c.getAuthTag()]);
  };
  yield head;
  yield piece(Buffer.from(JSON.stringify(meta)), false);
  let kept = [], size = 0;
  for await (const d of source) {
    kept.push(d); size += d.length;
    if (size <= PIECE) continue;
    const all = Buffer.concat(kept);
    let at = 0;
    for (; all.length - at > PIECE; at += PIECE) yield piece(all.subarray(at, at + PIECE), false);
    kept = [all.subarray(at)]; size = all.length - at;
  }
  yield piece(Buffer.concat(kept), true);
}

async function exactly(f, length) {
  const b = Buffer.alloc(length);
  for (let at = 0; at < length;) {
    const { bytesRead } = await f.read(b, at, length - at);
    if (!bytesRead) throw new BackupError('backup_damaged');
    at += bytesRead;
  }
  return b;
}
async function head(f) {
  if (!(await exactly(f, MAGIC.length)).equals(MAGIC)) throw new BackupError('backup_not_one');
  const size = await exactly(f, 4), n = size.readUInt32BE();
  if (n > 4096) throw new BackupError('backup_damaged');
  const raw = await exactly(f, n);
  try { return { info: JSON.parse(raw), aad: Buffer.concat([MAGIC, size, raw]) }; } catch { throw new BackupError('backup_damaged'); }
}
export async function readInfo(file) {
  const f = await fs.open(file);
  try { return (await head(f)).info; } finally { await f.close(); }
}

// Yields the meta (an object) and then the content. A piece is yielded only after it was found genuine.
export async function* unseal(file, key) {
  const f = await fs.open(file);
  try {
    const { info, aad } = await head(f);
    if (info.key !== keyId(key)) throw new BackupError('backup_wrong_key');
    const k = cipherKey(key, Buffer.from(String(info.salt), 'base64')), end = (await f.stat()).size;
    let at = aad.length;
    for (let n = 0, last = false; !last; n++) {
      const length = (await exactly(f, 4)).readUInt32BE();
      if (length > PIECE) throw new BackupError('backup_damaged');
      const data = await exactly(f, length), tag = await exactly(f, TAG);
      at += 4 + length + TAG;
      last = at === end;
      const d = crypto.createDecipheriv('aes-256-gcm', k, nonce(n, last), { authTagLength: TAG });
      d.setAAD(aad); d.setAuthTag(tag);
      let plain;
      try { plain = Buffer.concat([d.update(data), d.final()]); } catch { throw new BackupError('backup_damaged'); }
      if (n === 0) { if (last) throw new BackupError('backup_damaged'); yield JSON.parse(plain); } else yield plain;
    }
  } finally { await f.close(); }
}
