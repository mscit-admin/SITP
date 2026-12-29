// Recomputes the hash chains of audit_log and auth_log (see migration 001).
import { pool } from '../db/pool.js';

const BATCH = 5000;

// Kinds of break: changed (the content no longer gives the stored hash), missing_before and missing_at_end (rows from … to
// are gone), link_broken (does not follow the row before it), end_differs (the end is not the recorded one).
async function verifyTable(c, tbl) {
  const breaks = [];
  let prevSeq = 0, prevHash = '', rows = 0;
  for (;;) {
    const { rows: batch } = await c.query(`SELECT seq, prev_hash, row_hash,
        pmp_row_hash(to_jsonb(l), l.ts) AS calc
      FROM ${tbl} l WHERE seq > $1 ORDER BY seq LIMIT ${BATCH}`, [prevSeq]);
    for (const r of batch) {
      rows++;
      if (r.calc !== r.row_hash) breaks.push({ seq: r.seq, kind: 'changed' });
      if (r.seq !== prevSeq + 1) breaks.push({ seq: r.seq, kind: 'missing_before', from: prevSeq + 1, to: r.seq - 1 });
      else if (r.prev_hash !== prevHash) breaks.push({ seq: r.seq, kind: 'link_broken' });
      prevSeq = r.seq; prevHash = r.row_hash;
    }
    if (batch.length < BATCH) break;
  }
  const head = (await c.query('SELECT last_seq, last_hash FROM log_chain_head WHERE tbl=$1', [tbl])).rows[0];
  if (head.last_seq > prevSeq) breaks.push({ seq: prevSeq, kind: 'missing_at_end', from: prevSeq + 1, to: head.last_seq });
  else if (head.last_seq !== prevSeq || head.last_hash !== prevHash) breaks.push({ seq: prevSeq, kind: 'end_differs' });
  return { table: tbl, ok: !breaks.length, rows, broken: breaks.length, breaks: breaks.slice(0, 50) };
}

export async function verifyLogs() {
  const c = await pool.connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const tables = [await verifyTable(c, 'audit_log'), await verifyTable(c, 'auth_log')];
    return { ok: tables.every(t => t.ok), tables };
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    c.release();
  }
}
