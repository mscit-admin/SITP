// Weighted progress, bottom up: tasks → component → group → project. Weights are relative inside their parent.
// A component without tasks (or with zero weights only) has no progress yet: it is null and left out of the average.
export function weighted(items) {
  let w = 0, s = 0;
  for (const i of items) if (i.pct !== null && i.weight > 0) { w += i.weight; s += i.weight * i.pct; }
  return w ? Math.round((s / w) * 100) / 100 : null;
}

// groups, components: rows; stats: per component { component_id, tasks, done, pct }. Archived rows never count.
export function rollUp(groups, components, stats) {
  const by = new Map(stats.map(s => [s.component_id, s]));
  const comps = components.map(c => ({ ...c, tasks: by.get(c.id)?.tasks ?? 0, done: by.get(c.id)?.done ?? 0, pct: by.get(c.id)?.pct ?? null }));
  const out = groups.map(g => {
    const mine = comps.filter(c => c.group_id === g.id);
    const live = mine.filter(c => !c.archived_at);
    return { ...g, components: mine, tasks: live.reduce((a, c) => a + c.tasks, 0), done: live.reduce((a, c) => a + c.done, 0), pct: weighted(live) };
  });
  const live = out.filter(g => !g.archived_at);
  return { groups: out, pct: weighted(live), tasks: live.reduce((a, g) => a + g.tasks, 0), done: live.reduce((a, g) => a + g.done, 0) };
}
