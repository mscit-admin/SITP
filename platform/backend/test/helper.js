// Each test file gets its own throw-away database, so the files can run at the same time.
//   TEST_DATABASE_URL=postgres://user:pw@127.0.0.1/postgres npm test      (the role needs CREATEDB)
import pg from 'pg';

const adminUrl = process.env.TEST_DATABASE_URL;
if (!adminUrl) throw new Error('TEST_DATABASE_URL is not set (see platform/README.md)');

export const PASSWORD = 'Passw0rd-123';

export async function start(env = {}) {
  const name = `pmp_test_${process.pid}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${name}`);
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(adminUrl);
  url.pathname = '/' + name;
  Object.assign(process.env, { PMP_ENV_FILE: '/dev/null', DATABASE_URL: url.href, APP_SECRET: 'test-only-0123456789-'.padEnd(48, 'x'), NODE_ENV: 'test',
    COOKIE_SECURE: 'false', BCRYPT_ROUNDS: '4', LOG_LEVEL: 'silent', MFA_MODE: 'optional', API_RATE_LIMIT: '100000',
    LOGIN_IP_RATE_LIMIT: '100000', MAX_FAILED_LOGINS: '3', ...env });
  const { pool } = await import('../src/db/pool.js');
  await (await import('../src/db/migrate.js')).migrate({ log: () => {} });
  const hash = await (await import('../src/services/passwords.js')).hashPassword(PASSWORD);
  const server = (await import('../src/app.js')).createApp().listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;

  const addUser = async (username, { admin: isAdmin = false, mustChange = false } = {}) => (await pool.query(
    `INSERT INTO users(username, full_name, password_hash, is_system_admin, must_change_password) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [username, username + ' name', hash, isAdmin, mustChange])).rows[0].id;

  function client() {
    let cookie = '';
    const call = async (method, path, body, headers = {}) => {
      const res = await fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { 'x-requested-with': 'pmp', ...(body === undefined ? {} : { 'content-type': 'application/json' }), cookie, ...headers } });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, data: await res.json(), headers: res.headers };
    };
    return { call, get: p => call('GET', p), post: (p, b = {}) => call('POST', p, b), patch: (p, b) => call('PATCH', p, b),
      put: (p, b) => call('PUT', p, b), del: p => call('DELETE', p), cookie: () => cookie, setCookie: c => { cookie = c; } };
  }
  const signIn = async username => {
    const c = client(), r = await c.post('/auth/login', { username, password: PASSWORD });
    if (r.data.stage !== 'done') throw new Error(`sign-in of ${username} failed: ${JSON.stringify(r.data)}`);
    return c;
  };
  const stop = async () => {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await pool.end();
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.end();
  };
  return { base, pool, addUser, client, signIn, stop };
}
