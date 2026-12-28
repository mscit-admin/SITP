import pg from 'pg';
import { config } from '../config.js';

pg.types.setTypeParser(1700, v => (v === null ? null : parseFloat(v)));   // numeric → number (weights, percentages)
pg.types.setTypeParser(1082, v => v);                                      // date → 'YYYY-MM-DD', no time-zone shift
pg.types.setTypeParser(20, v => (v === null ? null : Number(v)));          // bigint counters

export const pool = new pg.Pool({ ...(config.databaseUrl ? { connectionString: config.databaseUrl } : {}), max: config.poolMax });
pool.on('error', e => console.error('idle database client failed:', e.message));

export const query = (text, params) => pool.query(text, params);

export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
