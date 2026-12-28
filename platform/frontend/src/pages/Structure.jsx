import { useState } from 'react';
import { Link } from 'react-router-dom';
import ItemForm, { itemUrl } from '../components/ItemForm.jsx';
import { Bar, Check, Confirm, Loaded, Pct, Tag, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';

export default function Structure({ p }) {
  const { t, nm } = useI18n(), { attempt } = useToast();
  const [archived, setArchived] = useState(false), [form, setForm] = useState(null), [ask, setAsk] = useState(null);
  const tree = useLoad(() => api.get(p.url + (archived ? '?archived=1' : '')), [p.url, archived]);
  const edit = p.can('structure.edit') && p.editable;
  // the page around this tab shows the same totals
  const changed = async () => { setForm(null); setAsk(null); await Promise.all([tree.reload(), p.reload()]); };
  const act = async (level, item, action) => { if (await attempt(() => api.post(itemUrl(p, level, item.id) + '/' + action))) await changed(); else setAsk(null); };

  const buttons = (level, item, parentArchived) => edit && (item.archived_at
    ? <button className="btn small" disabled={parentArchived} onClick={() => act(level, item, 'restore')}>{t('restore')}</button>
    : !parentArchived && <><button className="btn small" onClick={() => setForm({ level, item })}>{t('edit')}</button><button className="btn small" onClick={() => setAsk({ level, item })}>{t('archive')}</button></>);

  return (
    <Loaded state={tree}>{d => {
      const parents = d.groups.filter(g => !g.archived_at).map(g => [g.id, nm(g)]);
      return (
        <>
          <div className="toolbar">
            {edit && <button className="btn primary" onClick={() => setForm({ level: 'group', item: {} })}>{t('add_to', { name: p.level('group') })}</button>}
            {p.can('structure.edit') && <Check label={t('show_archived')} value={archived} onChange={setArchived} />}
          </div>
          {!d.groups.length && <div className="empty"><p className="muted">{edit ? t('empty_structure') : t('none')}</p></div>}
          {d.groups.map(g => (
            <section key={g.id} className={'card group' + (g.archived_at ? ' dim' : '')}>
              <div className="group-head">
                <h2>{nm(g)} {g.archived_at && <Tag>{t('archived')}</Tag>}</h2>
                <span className="muted small">{t('weight')} <bdi className="num">{g.weight}</bdi></span><Pct value={g.pct} />
                <span className="row">{buttons('group', g, false)}{edit && !g.archived_at && <button className="btn small" onClick={() => setForm({ level: 'component', item: { group_id: g.id } })}>{t('add_to', { name: p.level('component') })}</button>}</span>
              </div>
              {g.components.length ? <ul className="components">{g.components.map(c => (
                <li key={c.id} className={c.archived_at ? 'dim' : ''}>
                  <span className="c-name">{c.archived_at || g.archived_at ? nm(c) : <Link to={`/projects/${p.id}/tasks?component=${c.id}`} title={t('open_tasks')}>{nm(c)}</Link>} {c.archived_at && <Tag>{t('archived')}</Tag>}</span>
                  <span className="muted small">{c.tasks ? t('done_of', { done: c.done, total: c.tasks }) : t('no_progress')}</span>
                  <Bar value={c.pct} label={nm(c)} /><Pct value={c.pct} />
                  <span className="row">{buttons('component', c, !!g.archived_at)}</span>
                </li>
              ))}</ul> : <p className="muted">{t('none')}</p>}
            </section>
          ))}
          {form && <ItemForm p={p} {...form} parents={parents} onClose={() => setForm(null)} onSaved={changed} />}
          {ask && <Confirm title={t('archive_ask', { name: nm(ask.item) })} note={t('archive_note')} action={t('archive')} onClose={() => setAsk(null)} onConfirm={() => act(ask.level, ask.item, 'archive')} />}
        </>
      );
    }}</Loaded>
  );
}
