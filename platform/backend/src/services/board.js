// Stages of the board. A stage is not stored: it follows from progress, start and review, so the board and the task list
// can never disagree. The columns of a project (services/columns.js) each belong to one stage. Pure functions.
import { bad, forbidden } from '../utils/http.js';

export const STAGES = ['todo', 'doing', 'review', 'done'];

export function stageOf(t) {
  if (t.percent === 100) return t.review_status === 'approved' ? 'done' : t.review_status === 'changes_requested' ? 'doing' : 'review';
  return t.percent > 0 || t.actual_start ? 'doing' : 'todo';
}

// The fields that bring task t into a stage. Reopening finished work needs its new percentage: it is not guessed.
export function moveTo(t, stage, { percent, mayApprove, day }) {
  const from = stageOf(t);
  if (from === stage) return {};
  if ((from === 'done' || stage === 'done') && !mayApprove) throw forbidden({ permission: 'task.approve' });
  if (stage === 'done') return { percent: 100, review_status: 'approved' };
  if (stage === 'review') return { percent: 100, review_status: 'in_review' };
  if (stage === 'todo') return { percent: 0, actual_start: null, review_status: 'not_reviewed', ...(t.test_status === 'passed' ? { test_status: 'not_tested' } : {}) };
  if (t.percent < 100) return { actual_start: day };
  if (!percent) throw bad('percent_required');
  return { percent, review_status: mayApprove ? 'changes_requested' : 'not_reviewed', ...(t.test_status === 'passed' ? { test_status: 'retest' } : {}) };
}
