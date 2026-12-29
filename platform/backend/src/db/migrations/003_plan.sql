-- 003 — Phase 3: estimated effort and dependencies between tasks (finish to start).
ALTER TABLE tasks ADD COLUMN effort_hours numeric(8,1) CHECK (effort_hours >= 0);

CREATE TABLE task_dependencies (
  project_id    integer NOT NULL,
  task_id       integer NOT NULL,
  depends_on_id integer NOT NULL,                        -- has to finish before task_id starts
  PRIMARY KEY (project_id, task_id, depends_on_id),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks (project_id, id),
  FOREIGN KEY (project_id, depends_on_id) REFERENCES tasks (project_id, id),
  CHECK (task_id <> depends_on_id)                       -- longer circles: services/plan.js
);
CREATE INDEX task_dependencies_reverse ON task_dependencies (project_id, depends_on_id);
