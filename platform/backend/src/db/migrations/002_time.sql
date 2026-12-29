-- 002 — Phase 2: assignee and dates of tasks, milestones, working calendar, daily progress snapshots, notifications.

ALTER TABLE tasks
  ADD COLUMN assignee_id   integer,
  ADD COLUMN planned_start date,
  ADD COLUMN planned_due   date,
  ADD COLUMN actual_start  date,
  ADD COLUMN actual_done   date;

-- Work already recorded: its dates come from the audit trail, else from the last change of the task.
UPDATE tasks t SET
  actual_start = least(coalesce(a.started, t.updated_at::date), coalesce(a.finished, t.updated_at::date)),
  actual_done  = CASE WHEN t.percent = 100 THEN coalesce(a.finished, t.updated_at::date) END
FROM tasks x LEFT JOIN LATERAL (
  SELECT min(ts) FILTER (WHERE (new_value->>'percent')::int > 0)::date AS started,
         max(ts) FILTER (WHERE (new_value->>'percent')::int = 100)::date AS finished
  FROM audit_log WHERE entity = 'task' AND entity_id = x.id AND new_value ? 'percent') a ON true
WHERE x.id = t.id AND t.percent > 0;

ALTER TABLE tasks
  -- only a member of the project can be assigned; members are unassigned before they leave
  ADD FOREIGN KEY (project_id, assignee_id) REFERENCES project_members (project_id, user_id),
  ADD CONSTRAINT tasks_planned_order CHECK (planned_due IS NULL OR planned_start IS NULL OR planned_due >= planned_start),
  ADD CONSTRAINT tasks_actual_order CHECK (actual_done IS NULL OR (actual_start IS NOT NULL AND actual_done >= actual_start)),
  ADD CONSTRAINT tasks_done_is_complete CHECK ((actual_done IS NOT NULL) = (percent = 100));
CREATE INDEX tasks_assignee ON tasks (assignee_id) WHERE archived_at IS NULL AND percent < 100;

CREATE TABLE milestones (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  integer NOT NULL REFERENCES projects(id),
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  due_date    date NOT NULL,
  done_date   date,
  archived_at timestamptz,
  UNIQUE (project_id, id)
);

-- Platform-wide working calendar. Weekdays: 0 = Sunday … 6 = Saturday.
CREATE TABLE calendar (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  weekend  integer[] NOT NULL CHECK (weekend <@ ARRAY[0,1,2,3,4,5,6] AND cardinality(weekend) < 7)
);
INSERT INTO calendar(weekend) VALUES ('{5,6}');          -- Friday and Saturday
CREATE TABLE holidays (
  day     date PRIMARY KEY,
  name_ar text NOT NULL,
  name_en text NOT NULL
);

-- Overall progress at the end of each day (the last write of the day stays): the "actual" line of the S-curve.
CREATE TABLE project_snapshots (
  project_id integer NOT NULL REFERENCES projects(id),
  day        date NOT NULL,
  pct        numeric(5,2) NOT NULL,
  PRIMARY KEY (project_id, day)
);

CREATE TABLE notifications (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    integer NOT NULL REFERENCES users(id),
  project_id integer NOT NULL REFERENCES projects(id),
  kind       text NOT NULL CHECK (kind IN ('assigned', 'due_soon', 'overdue', 'milestone_due_soon', 'milestone_overdue')),
  entity_id  integer NOT NULL,                           -- task, or milestone for the milestone_* kinds
  due        date,                                       -- the date it is about: a new date alerts again
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz
);
CREATE UNIQUE INDEX notifications_once ON notifications (user_id, kind, entity_id, due) WHERE kind <> 'assigned';
CREATE INDEX notifications_user ON notifications (user_id, id DESC);
