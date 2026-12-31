-- 013 — Changes of tasks that wait for approval, in projects that want it.
ALTER TABLE projects ADD COLUMN approval_required boolean NOT NULL DEFAULT false;

CREATE TABLE change_requests (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id   integer NOT NULL,
  task_id      integer NOT NULL,
  requester_id integer NOT NULL REFERENCES users(id),
  before       jsonb NOT NULL,                           -- the requested fields: what each was when it was asked for, and
  after        jsonb NOT NULL,                           -- what it should become. Ids, except board_column: names, for a moved card
  task_version integer NOT NULL,
  day          date NOT NULL,                            -- the work was started or finished on this day, not on the day of the approval
  revision     integer NOT NULL DEFAULT 1,               -- counts up with every change of the request: nobody approves what they have not seen
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'rejected', 'withdrawn')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  decided_at   timestamptz,
  decided_by   integer REFERENCES users(id),
  reason       text NOT NULL DEFAULT '',
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks (project_id, id),
  CHECK ((status = 'open') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL))
);
CREATE UNIQUE INDEX change_requests_one_open ON change_requests (project_id, task_id, requester_id) WHERE status = 'open';
CREATE INDEX change_requests_decided ON change_requests (project_id, decided_at DESC) WHERE status <> 'open';

-- entity_id of the request_* kinds: the request
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check,
  ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('assigned', 'due_soon', 'overdue', 'milestone_due_soon', 'milestone_overdue', 'mention', 'note', 'change', 'chat_mention', 'group_mention',
    'request_asked', 'request_approved', 'request_rejected'));
CREATE UNIQUE INDEX notifications_asked_once ON notifications (user_id, entity_id) WHERE read_at IS NULL AND kind = 'request_asked';
