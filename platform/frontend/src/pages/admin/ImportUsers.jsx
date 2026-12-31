// /admin/users/import: file → review → how people get in and an optional project → import → what came of it.
// The file is read here (lib/sheet.js); the server checks and creates (routes/userimport.js), in batches.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, Check, Confirm, Field, Select, Tag, useLoad } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import { useLeaveGuard } from '../../lib/leave.js';
import { acrossFile, batches, EXAMPLE, FIELDS, LIMITS, readPeople, writeXlsx } from '../../lib/sheet.js';

const ROLES = ['manager', 'member', 'observer', 'client'];
const CHECKED = 50, CREATED = 20, MAILED = 4;             // people in one request; hashing 20 passwords takes some seconds
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
function save(name, bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function ImportUsers() {
  const { t } = useI18n(), [file, setFile] = useState(null), [job, setJob] = useState(null), [saved, setSaved] = useState(false);
  const busy = !!job && !job.done, guard = useLeaveGuard(busy || (!!job && !saved && job.created.some(x => x.temporary_password)));
  const again = () => { setFile(null); setJob(null); setSaved(false); };
  return (
    <>
      <p><Link to="/admin/users">{t('users')}</Link></p>
      <div className="head"><h1>{t('im_title')}</h1></div>
      {job ? <Run job={job} setJob={setJob} saved={saved} onSaved={() => setSaved(true)} onAgain={again} />
        : file ? <Review file={file} onOther={() => setFile(null)} onStart={setJob} /> : <Choose onRead={setFile} />}
      {guard && <Confirm title={t('im_leave')} note={t(busy ? 'im_leave_busy' : 'im_leave_passwords')} action={t('im_leave_yes')} onClose={guard.stay} onConfirm={async () => guard.leave()} />}
    </>
  );
}

function Choose({ onRead }) {
  const { t, lang, errText } = useI18n(), [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const read = async input => {
    const f = input.files[0];
    if (!f) return;
    setBusy(true); setError(null);
    try {
      if (f.size > LIMITS.bytes) throw Object.assign(new Error('im_too_big'), { code: 'im_too_big' });
      const { users, ignored } = await readPeople(new Uint8Array(await f.arrayBuffer())), rows = [];
      for (const b of batches(users, CHECKED)) rows.push(...(await api.post('/users/import/check', { users: b })).rows);
      const given = new Map(users.map(u => [u.row, u]));
      onRead({ name: f.name, ignored, rows: acrossFile(rows).map(x => ({ ...x, given: given.get(x.row) })) });
    } catch (e) { setError(e.code ? e : { code: 'im_unreadable' }); input.value = ''; setBusy(false); }        // the same file can be chosen again
  };
  const template = () => save(t('im_template_name') + '.xlsx', writeXlsx({ name: t('im_template_name'), rtl: lang === 'ar', head: FIELDS.map(f => t(f)),
    rows: [[t('im_ex_name'), EXAMPLE, 'example@example.com', '00123', '0910000000', t('im_ex_job'), t('im_ex_dept'), lang === 'ar' ? 'العربية' : 'English']] }));
  return (
    <section className="card narrow">
      <Field label={t('im_file')} hint={t('im_file_d', { max: LIMITS.people })}>{id => <input id={id} type="file" disabled={busy} accept=".xlsx,.csv,.txt,text/csv" onChange={e => read(e.target)} />}</Field>
      <div role="status">{busy && <p className="muted">{t('im_reading')}</p>}</div>
      {error && <p className="form-error" role="alert">{errText(error)}</p>}
      <p>{t('im_columns')}</p><p>{t('im_columns_2')}</p>
      <div className="row"><button type="button" className="btn" onClick={template}>{t('im_template')}</button><span className="muted small">{t('im_template_d')}</span></div>
    </section>
  );
}

function Problems({ list }) {
  const { errText } = useI18n();
  return <ul className="im-problems">{list.map((p, i) => <li key={i}>{errText({ code: p.code, data: p })}</li>)}</ul>;
}
const Person = ({ u }) => <><strong><bdi>{u.full_name || '—'}</bdi></strong><div className="muted small"><bdi>{u.username || '—'}</bdi></div></>;

function Review({ file, onOther, onStart }) {
  const { t, nm, lang } = useI18n(), mail = useLoad(() => api.get('/me/email'), []).data?.enabled, projects = (useLoad(() => api.get('/projects'), []).data?.projects ?? []).filter(p => p.status !== 'archived');
  const good = file.rows.filter(x => !x.problems.length), bad = file.rows.length - good.length;
  const [onlyBad, setOnlyBad] = useState(false), [link, setLink] = useState(true), [project, setProject] = useState(''), [role, setRole] = useState('member');
  const byLink = !!mail && link, noAddress = good.filter(x => !x.user.email).length, shown = onlyBad && bad ? file.rows.filter(x => x.problems.length) : file.rows;
  const start = () => {
    const list = batches(good.map(x => ({ row: x.row, ...x.given })), CREATED).map(users => ({ users, batch: random() }));
    onStart({ list, next: 0, total: good.length, byLink, project: projects.find(p => String(p.id) === project) ?? null, role, given: new Map(file.rows.map(x => [x.row, x.given])),
      created: [], left: file.rows.filter(x => x.problems.length).map(({ row, problems }) => ({ row, problems })), sent: 0, failed: [], error: null, done: false });
  };
  return (
    <>
      <section className="block"><h2>{t('im_step_review')}</h2>
        <div className="toolbar"><bdi className="code">{file.name}</bdi><Tag kind="good">{t('im_counts', { ok: good.length })}</Tag><button className="btn small" onClick={onOther}>{t('im_other')}</button></div>
        {bad > 0 && <p className="notice">{t('im_counts_bad', { bad })}. {t('im_fix')}</p>}
        {file.ignored.length > 0 && <p className="muted small">{t('im_unread', { names: file.ignored.join(lang === 'ar' ? '، ' : ', ') })}</p>}
        {bad > 0 && <Check label={t('im_only_bad')} value={onlyBad} onChange={setOnlyBad} />}
        <div className="table-wrap im-rows" tabIndex={0} role="region" aria-label={t('im_step_review')}><table>
          <thead><tr><th>{t('im_row')}</th><th>{t('im_person')}</th><th>{t('im_state')}</th><th>{t('email')}</th><th>{t('employee_no')}</th><th>{t('phone')}</th><th>{t('job_title')}</th><th>{t('department')}</th><th>{t('language')}</th></tr></thead>
          <tbody>{shown.map(({ row, given: g, problems }) => (
            <tr key={row}><td className="num">{row}</td><td><Person u={g} /></td><td>{problems.length ? <Problems list={problems} /> : <Tag kind="good">{t('im_ok')}</Tag>}</td>
              <td><bdi>{g.email ?? '—'}</bdi></td><td><bdi>{g.employee_no ?? '—'}</bdi></td><td><bdi dir="ltr">{g.phone ?? '—'}</bdi></td><td>{g.job_title ?? '—'}</td><td>{g.department ?? '—'}</td>
              <td>{{ ar: 'العربية', en: 'English' }[g.language ?? 'ar'] ?? <bdi>{g.language}</bdi>}</td></tr>
          ))}</tbody></table></div></section>
      {!good.length ? <p className="notice bad" role="alert">{t('im_none')}</p> : <section className="card narrow">
        <fieldset className="plain"><legend>{t('im_step_enter')}</legend>
          {mail ? <>
            <label className="check"><input type="radio" name="enter" checked={link} onChange={() => setLink(true)} />{t('im_by_link')}</label><p className="muted small">{t('im_by_link_d')} {noAddress > 0 && t('im_no_address', { n: noAddress })}</p>
            <label className="check"><input type="radio" name="enter" checked={!link} onChange={() => setLink(false)} />{t('im_by_password')}</label><p className="muted small">{t('im_by_password_d')}</p>
          </> : <p>{t('im_mail_off')}</p>}</fieldset>
        <div className="two-col tight">
          <Select label={`${t('im_project')} (${t('optional')})`} value={project} onChange={setProject} options={[['', t('im_no_project')], ...projects.map(p => [p.id, `${nm(p)} (${p.code})`])]} />
          {project && <Select label={t('role')} hint={t('role_hint_' + role)} value={role} onChange={setRole} options={ROLES.map(r => [r, t('role_' + r)])} />}
        </div>
        <div className="dialog-actions"><button className="btn primary" onClick={start}>{t('im_start', { n: good.length })}</button></div>
      </section>}
    </>
  );
}

function Run({ job, setJob, saved, onSaved, onAgain }) {
  const { t, lang, nm, errText } = useI18n(), started = useRef(false), [phase, setPhase] = useState('create'), [busy, setBusy] = useState(false);
  // j is worked on in place and shown after every request, so a later step never starts from old state
  const j = useRef(job).current, show = more => { Object.assign(j, more); setJob({ ...j }); };

  const invite = async users => {
    setPhase('mail'); show({ failed: users.map(user => ({ user, code: 'im_not_tried' })) });
    for (let i = 0; i < users.length; i += MAILED) {
      const now = users.slice(i, i + MAILED);
      let results;
      try { results = (await api.post('/users/import/invite', { user_ids: now.map(u => u.id) })).results; } catch (e) { results = now.map(u => ({ user_id: u.id, error: e.code, data: e.data, server: true })); }
      const came = new Map(results.map(r => [r.user_id, r]));
      show({ sent: j.sent + results.filter(r => !r.error).length, failed: j.failed.flatMap(f => { const r = came.get(f.user.id); return !r ? [f] : r.error ? [{ ...f, code: r.error, data: r.data }] : []; }) });
      if (results.some(r => r.server)) return;                              // the mail server is the problem: the others would only wait for it too
    }
  };
  const end = async () => {
    setBusy(true); show({ error: null });
    const waiting = j.created.filter(x => j.byLink && x.user.email && !x.temporary_password).map(x => x.user);
    if (waiting.length) await invite(waiting);
    show({ done: true }); setBusy(false);
  };
  const work = async () => {
    setBusy(true); show({ error: null });
    while (j.next < j.list.length) {
      try {
        const r = await api.post('/users/import' + (j.project ? '/projects/' + j.project.id : ''), { ...j.list[j.next], invite: j.byLink, ...(j.project ? { role: j.role } : {}) });
        show({ next: j.next + 1, created: [...j.created, ...r.created], left: [...j.left, ...r.left_out].sort((a, b) => a.row - b.row) });
      } catch (e) { show({ error: e }); setBusy(false); return; }
    }
    await end();
  };
  useEffect(() => { if (!started.current) { started.current = true; work(); } }, []);               // eslint-disable-line react-hooks/exhaustive-deps
  const resend = async () => { setBusy(true); await invite(j.failed.map(f => f.user)); setBusy(false); };

  if (!job.done) {
    const mails = phase === 'mail', handled = job.list.slice(0, job.next).reduce((n, b) => n + b.users.length, 0), all = mails ? job.sent + job.failed.length : job.total;
    const n = mails ? job.sent + job.failed.filter(f => f.code !== 'im_not_tried').length : handled, now = job.list[job.next]?.users;
    return (
      <section className="card narrow">
        <h2>{t(mails ? 'im_mailing' : job.error ? 'im_title' : 'im_working')}</h2>
        <Bar value={all ? n / all * 100 : 0} label={t(mails ? 'im_mailing' : 'im_working')} /><p role="status" className="im-count">{t('im_of', { n, total: all })}</p>
        {job.error && now ? <div role="alert"><p className="form-error">{t('im_stopped', { from: now[0].row, to: now.at(-1).row })} {errText(job.error)}</p><p>{t('im_stopped_d')}</p>
          <div className="dialog-actions"><button className="btn" onClick={end}>{t('im_finish')}</button><button className="btn primary" onClick={work}>{t('retry')}</button></div></div> : <p className="muted">{t('im_stay')}</p>}
      </section>
    );
  }
  const secrets = job.created.filter(x => x.temporary_password), missed = job.list.slice(job.next).reduce((n, b) => n + b.users.length, 0);
  const download = () => { save(`${t('im_file_name')} ${new Date().toLocaleDateString('en-CA')}.xlsx`, writeXlsx({ name: t('im_file_name'), rtl: lang === 'ar', head: [t('full_name'), t('username'), t('temporary_password')],
    rows: secrets.map(x => [x.user.full_name, x.user.username, x.temporary_password]) })); onSaved(); };
  return (
    <>
      <section className="block" role="status"><h2>{t('im_done')}</h2>
        <p>{t('im_created', { n: job.created.length })}{job.byLink && <> · {t('im_sent', { n: job.sent })}</>}</p>{job.project && job.created.length > 0 && <p>{t('im_to_project', { project: nm(job.project), role: t('role_' + job.role) })}</p>}
        {missed > 0 && <p className="notice bad">{t('im_not_reached', { n: missed })}</p>}</section>
      {secrets.length > 0 && <section className="card block"><h2>{t('im_passwords')}</h2>
        <p className={'notice ' + (saved ? 'good' : '')} role="status">{t(saved ? 'im_downloaded' : 'im_passwords_d')}</p><p><button className="btn primary" onClick={download}>{t('im_download')}</button></p>
        <div className="table-wrap im-rows" tabIndex={0} role="region" aria-label={t('im_passwords')}><table><thead><tr><th>{t('im_person')}</th><th>{t('temporary_password')}</th></tr></thead>
          <tbody>{secrets.map(x => <tr key={x.row}><td><Person u={x.user} /></td><td><code dir="ltr">{x.temporary_password}</code></td></tr>)}</tbody></table></div></section>}
      {job.failed.length > 0 && <section className="block"><h2>{t('im_not_sent')} ({job.failed.length})</h2><p>{t('im_not_sent_d')}</p>
        <p><button className="btn" disabled={busy} onClick={resend}>{t(busy ? 'im_mailing' : 'im_send_again')}</button></p>
        <div className="table-wrap im-rows" tabIndex={0} role="region" aria-label={t('im_not_sent')}><table><thead><tr><th>{t('im_person')}</th><th>{t('email')}</th><th>{t('im_state')}</th></tr></thead>
          <tbody>{job.failed.map(f => <tr key={f.user.id}><td><Person u={f.user} /></td><td><bdi>{f.user.email}</bdi></td><td>{f.code === 'im_not_tried' ? t('im_not_tried') : errText({ code: f.code, data: f.data })}</td></tr>)}</tbody></table></div></section>}
      {job.left.length > 0 && <section className="block"><h2>{t('im_left')} ({job.left.length})</h2>
        <div className="table-wrap im-rows" tabIndex={0} role="region" aria-label={t('im_left')}><table><thead><tr><th>{t('im_row')}</th><th>{t('im_person')}</th><th>{t('im_state')}</th></tr></thead>
          <tbody>{job.left.map(x => <tr key={x.row}><td className="num">{x.row}</td><td><Person u={job.given.get(x.row)} /></td><td><Problems list={x.problems} /></td></tr>)}</tbody></table></div></section>}
      <div className="row im-end"><Link className="btn" to="/admin/users">{t('users')}</Link><AgainButton blocked={secrets.length > 0 && !saved} onAgain={onAgain} /></div>
    </>
  );
}

function AgainButton({ blocked, onAgain }) {
  const { t } = useI18n(), [ask, setAsk] = useState(false);
  return <><button className="btn" onClick={() => (blocked ? setAsk(true) : onAgain())}>{t('im_again')}</button>
    {ask && <Confirm title={t('im_again')} note={t('im_leave_passwords')} action={t('confirm')} onClose={() => setAsk(false)} onConfirm={async () => onAgain()} />}</>;
}
