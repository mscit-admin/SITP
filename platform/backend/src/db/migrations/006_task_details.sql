-- 006 — Details of a task: its number in the project, priority, type, labels, checklist and files.

-- ---- number: ERP-125. Given once by the database, never reused; projects.code goes in front of it ----
CREATE TABLE project_counters (project_id integer PRIMARY KEY REFERENCES projects(id), last_task integer NOT NULL);
ALTER TABLE tasks ADD COLUMN number integer,
  ADD COLUMN priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('urgent', 'high', 'normal', 'low')),
  ADD COLUMN type text NOT NULL DEFAULT 'task' CHECK (type IN ('task', 'feature', 'bug', 'improvement'));
UPDATE tasks t SET number = n.v FROM (SELECT id, row_number() OVER (PARTITION BY project_id ORDER BY id) AS v FROM tasks) n WHERE n.id = t.id;
INSERT INTO project_counters SELECT project_id, max(number) FROM tasks GROUP BY project_id;
ALTER TABLE tasks ALTER COLUMN number SET NOT NULL, ADD UNIQUE (project_id, number);

-- a counter row of its own: every change in a project already holds a shared lock on the row in projects
CREATE FUNCTION pmp_task_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO project_counters AS c VALUES (NEW.project_id, 1)
    ON CONFLICT (project_id) DO UPDATE SET last_task = c.last_task + 1 RETURNING last_task INTO NEW.number;
  RETURN NEW;
END $$;
CREATE TRIGGER number BEFORE INSERT ON tasks FOR EACH ROW EXECUTE FUNCTION pmp_task_number();

-- ---- labels ----
CREATE TABLE labels (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id integer NOT NULL REFERENCES projects(id),
  name       text NOT NULL,
  color      text NOT NULL DEFAULT 'gray' CHECK (color IN ('gray', 'blue', 'green', 'yellow', 'orange', 'red', 'purple', 'pink')),
  UNIQUE (project_id, id)
);
CREATE UNIQUE INDEX labels_name_key ON labels (project_id, lower(name));
CREATE TABLE task_labels (
  project_id integer NOT NULL,
  task_id    integer NOT NULL,
  label_id   integer NOT NULL,
  PRIMARY KEY (project_id, task_id, label_id),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks (project_id, id),
  FOREIGN KEY (project_id, label_id) REFERENCES labels (project_id, id) ON DELETE CASCADE
);
CREATE INDEX task_labels_label ON task_labels (project_id, label_id);

-- ---- checklist ----
CREATE TABLE checklist_items (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id integer NOT NULL,
  task_id    integer NOT NULL,
  text       text NOT NULL,
  sort       integer NOT NULL DEFAULT 0,
  done_at    timestamptz,
  done_by    integer REFERENCES users(id),
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks (project_id, id)
);
CREATE INDEX checklist_items_task ON checklist_items (project_id, task_id, sort, id);

-- ---- files: in the database, so every backup has them. Sent in parts, which keeps each request small ----
CREATE TABLE attachments (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  integer NOT NULL,
  task_id     integer NOT NULL,
  name        text NOT NULL,
  type        text NOT NULL,                         -- decided by the server
  size        integer NOT NULL CHECK (size > 0),
  sha256      text,                                  -- set together with ready_at
  ready_at    timestamptz,                           -- NULL: still being sent
  uploaded_by integer NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks (project_id, id)
);
CREATE INDEX attachments_task ON attachments (project_id, task_id, id);
CREATE TABLE attachment_parts (
  project_id    integer NOT NULL,
  attachment_id integer NOT NULL,
  n             integer NOT NULL CHECK (n >= 0),
  data          bytea NOT NULL,
  PRIMARY KEY (project_id, attachment_id, n),
  FOREIGN KEY (project_id, attachment_id) REFERENCES attachments (project_id, id) ON DELETE CASCADE
);
ALTER TABLE attachment_parts ALTER COLUMN data SET STORAGE EXTERNAL;   -- files are mostly compressed already
