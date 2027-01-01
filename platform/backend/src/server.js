import { createApp } from './app.js';
import { assertConfig, config } from './config.js';
import { migrate } from './db/migrate.js';
import { pool } from './db/pool.js';
import { sweep } from './services/attendance.js';
import { cleanUploads } from './services/attachments.js';
import { dailyBackup, restorePending } from './services/backup.js';
import { copyDue, copyNow } from './services/offsite.js';
import { closeStreams } from './services/live.js';
import { logger } from './services/logs.js';
import { cleanMailLog, sendNews } from './services/mail.js';
import { runHourly } from './services/notifications.js';
import { dummyHash } from './services/passwords.js';

assertConfig();
await restorePending();                                 // before anyone is answered
await migrate({ log: m => logger.info(m) });
await dummyHash();                                      // so the first unknown username is not slower than the rest

const server = createApp().listen(config.port, config.host, () => logger.info(`listening on http://${config.host}:${config.port}`));
setInterval(() => pool.query(`DELETE FROM sessions WHERE expires_at < now() - interval '30 days'`)
  .catch(e => logger.warn({ err: e.message }, 'session cleanup failed')), 3600_000).unref();

// Snapshots and date alerts: at start, then every hour (each run is safe to repeat).
const daily = () => runHourly().then(r => logger.debug(r, 'daily work'), e => logger.error({ err: e.message }, 'daily work failed'));
daily();
setInterval(daily, 3600_000).unref();

const uploads = () => cleanUploads(pool).catch(e => logger.warn({ err: e.message }, 'cleanup of unfinished uploads failed'));
uploads();
setInterval(uploads, 3600_000).unref();

// News by email, every minute. A round that is still going is not joined by another.
setInterval(() => sendNews().catch(e => logger.error({ err: e.message }, 'sending email failed')), 60_000).unref();
setInterval(cleanMailLog, 3600_000).unref();

setInterval(() => dailyBackup().then(name => { if (name) copyNow(); }).catch(e => logger.error({ err: e.message }, 'daily backup failed')), 60_000).unref();
setInterval(() => copyDue().catch(e => logger.error({ err: e.message }, 'copying backups failed')), 60_000).unref();

// Presences that nobody closed, and who is expected today: at start, then every minute
const presences = () => sweep().catch(e => logger.error({ err: e.message }, 'attendance failed'));
presences();
setInterval(presences, 60_000).unref();

let stopping = false;
// pmp:restart ends with a code that makes systemd start the service again (Restart=on-failure)
for (const [sig, code] of [['SIGTERM', 0], ['SIGINT', 0], ['pmp:restart', 75]]) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    logger.info(`${sig}: stopping`);
    closeStreams();                                     // open pages connect again by themselves
    server.close(() => pool.end().then(() => process.exit(code)));
    setTimeout(() => server.closeAllConnections(), 2000).unref();   // connections kept open by browsers
    setTimeout(() => process.exit(code), 10_000).unref();
  });
}
