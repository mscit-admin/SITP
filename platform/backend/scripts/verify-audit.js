// Verifies the hash chains of the logs; exit code 1 when a row was changed, removed or inserted.
import { pool } from '../src/db/pool.js';
import { verifyLogs } from '../src/services/logchain.js';

const r = await verifyLogs();
for (const t of r.tables) console.log(`${t.table}: ${t.ok ? 'intact' : 'BROKEN'} (${t.rows} rows)`, t.ok ? '' : JSON.stringify(t.breaks));
await pool.end();
process.exit(r.ok ? 0 : 1);
