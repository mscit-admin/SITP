// Restores an encrypted backup into the database of the settings file, for example on a new server. The service has to be
// stopped. The recovery key is the first line of standard input:
//   node scripts/restore-backup.js <file.pmpbak>
import { readFileSync } from 'node:fs';
import { assertConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { pool, query } from '../src/db/pool.js';
import { BackupError, checkBackup, folder, makeBackup, restore } from '../src/services/backup.js';
import { readKey } from '../src/services/backupfile.js';

const WORDS = { backup_not_one: 'this file is not an encrypted backup of the platform', backup_damaged: 'the file is damaged or incomplete', backup_wrong_key: 'this recovery key does not open this backup',
  backup_newer: 'the backup is from a newer version: update the platform first', backup_no_space: 'there is not enough free space for a backup of the present data' };
const file = process.argv[2], key = readKey(readFileSync(0, 'utf8').split('\n')[0]);
try {
  if (!file) throw new Error('usage: node scripts/restore-backup.js <file.pmpbak>   (the recovery key on standard input)');
  if (!key) throw new Error('a recovery key has 32 letters and digits, in 8 groups of 4');
  assertConfig();
  await checkBackup(file, key);
  await migrate({ log: () => {} });
  if (await folder() && (await query('SELECT count(*)::int AS n FROM projects')).rows[0].n) console.log('present data saved as ' + await makeBackup('before-restore', key));
  await restore(file, key);
  console.log('restored');
} catch (e) {
  console.error(e instanceof BackupError ? WORDS[e.code] ?? e.code : e.message);
  process.exitCode = 1;
}
await pool.end();
