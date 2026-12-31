// /api/projects/:projectId — following a task. Behind projectScope (middleware/scope.js).
// It is a personal setting: no audit row, and the task keeps its version.
import { Router } from 'express';
import { query } from '../db/pool.js';
import { need, projectTx } from '../middleware/scope.js';
import { openTask } from '../services/checklist.js';
import { setWatching, watchersOf } from '../services/watch.js';
import { idParam, notFound } from '../utils/http.js';

const r = Router();
const URL = '/tasks/:id/watch';

r.get(URL, need('task.view'), async (req, res) => {
  const { projectId } = req.scope, taskId = idParam(req.params.id);
  if (!(await query('SELECT 1 FROM tasks WHERE project_id = $1 AND id = $2', [projectId, taskId])).rows[0]) throw notFound('task_not_found');
  res.json(await watchersOf({ query }, projectId, taskId, req.user.id));
});
for (const [method, on] of [['put', true], ['delete', false]]) {
  r[method](URL, need('task.view'), async (req, res) => {
    const { projectId } = req.scope, taskId = idParam(req.params.id);
    res.json(await projectTx(req, async db => {
      await openTask(db, projectId, taskId, () => {});
      await setWatching(db, projectId, taskId, req.user.id, on);
      return watchersOf(db, projectId, taskId, req.user.id);
    }));
  });
}

export default r;
