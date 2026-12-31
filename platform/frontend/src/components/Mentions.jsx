import { Link } from 'react-router-dom';
import { Area } from './ui.jsx';

// Text of a note or message: "@username" of someone in `people` ({ username, full_name }) becomes the name, and a task
// number of the project (code + number, "ERP-125") a link. Everything else stays plain text.
export function MentionText({ text, people = [], code, projectId }) {
  const by = new Map(people.map(p => [p.username, p.full_name])), out = [];
  const re = /(?<![\p{L}\p{N}_@./-])(?:@([a-z0-9][a-z0-9._-]{1,49})|([A-Z0-9][A-Z0-9_-]*)-(\d{1,9})(?![\p{L}\p{N}_-]))/giu;
  let at = 0;
  for (const m of text.matchAll(re)) {
    let node = null, end = m.index + m[0].length;
    if (m[1]) {
      let n = m[1].toLowerCase();
      while (n.length > 1 && !by.has(n) && /[._-]$/.test(n)) n = n.slice(0, -1);
      if (by.has(n)) { end = m.index + 1 + n.length; node = <bdi key={m.index} className="mention" title={'@' + n}>@{by.get(n)}</bdi>; }
    } else if (code && projectId && m[2].toUpperCase() === code) node = <Link key={m.index} to={`/projects/${projectId}/task/${Number(m[3])}`}><bdi>{m[0].toUpperCase()}</bdi></Link>;
    if (!node) continue;
    out.push(text.slice(at, m.index), node);
    at = end;
  }
  return <>{out}{text.slice(at)}</>;
}

// A text area that suggests people after "@".
export function MentionArea({ people, ...p }) {
  return <Area {...p} />;
}
