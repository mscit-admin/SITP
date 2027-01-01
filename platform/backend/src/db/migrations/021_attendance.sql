-- 021 — Attendance and leave: presences opened and closed by signing in and out, their corrections, notes, requests for leave.
ALTER TABLE users
  ADD COLUMN manager_id        integer REFERENCES users(id),                            -- decides about leave and sees the attendance
  ADD COLUMN annual_leave_days integer CHECK (annual_leave_days BETWEEN 0 AND 366),     -- NULL: as in the settings
  ADD COLUMN followed          boolean,                                                 -- NULL: by the rule (services/attendance.js)
  ADD CONSTRAINT users_manager_other CHECK (manager_id <> id);
CREATE INDEX users_manager ON users (manager_id) WHERE manager_id IS NOT NULL;

CREATE TABLE presences (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    integer NOT NULL REFERENCES users(id),
  day        date NOT NULL,                              -- of the organisation, on which it began
  started_at timestamptz NOT NULL,
  ended_at   timestamptz,                                -- NULL: still there
  confirmed  boolean NOT NULL DEFAULT true,              -- false: nobody closed it, it ends where the person was last seen
  seen_at    timestamptz NOT NULL DEFAULT now(),         -- the last request while it is open, for that end; overwritten each time
  voided     boolean NOT NULL DEFAULT false,             -- taken back by a correction
  CHECK (ended_at >= started_at),
  CHECK (NOT voided OR ended_at IS NOT NULL)
);
CREATE UNIQUE INDEX presences_one_open ON presences (user_id) WHERE ended_at IS NULL;
CREATE INDEX presences_user_day ON presences (user_id, day);

CREATE TABLE presence_changes (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  presence_id integer NOT NULL REFERENCES presences(id),
  changed_by  integer NOT NULL REFERENCES users(id),
  at          timestamptz NOT NULL DEFAULT now(),
  reason      text NOT NULL,
  before      jsonb,                                     -- { start, end, confirmed }; NULL: added
  after       jsonb                                      -- NULL: taken back
);
CREATE INDEX presence_changes_presence ON presence_changes (presence_id);

-- Who was expected on which working day, written on that day: no row, no absence (attendance off, service down, restored from a backup).
CREATE TABLE attendance_days (
  user_id integer NOT NULL REFERENCES users(id),
  day     date NOT NULL,
  starts  time,                                          -- NULL: lateness could not be judged
  grace   integer NOT NULL,
  PRIMARY KEY (user_id, day)
);
CREATE INDEX attendance_days_day ON attendance_days (day);

CREATE TABLE attendance_notes (
  user_id integer NOT NULL REFERENCES users(id),
  day     date NOT NULL,
  note    text NOT NULL,
  at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);

CREATE TABLE leave_requests (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       integer NOT NULL REFERENCES users(id),
  type          text NOT NULL CHECK (type IN ('annual', 'sick', 'emergency', 'unpaid', 'mission', 'other')),
  first_day     date NOT NULL,
  last_day      date NOT NULL,
  reason        text NOT NULL DEFAULT '',
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'asked', 'approved', 'rejected', 'withdrawn', 'cancelled')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  asked_at      timestamptz,
  decided_at    timestamptz,
  decided_by    integer REFERENCES users(id),
  decision_note text NOT NULL DEFAULT '',
  CHECK (last_day >= first_day),
  CHECK (status NOT IN ('approved', 'rejected', 'cancelled') OR (decided_at IS NOT NULL AND decided_by IS NOT NULL AND decided_by <> user_id))
);
CREATE INDEX leave_requests_user ON leave_requests (user_id, first_day);
CREATE INDEX leave_requests_open ON leave_requests (id) WHERE status = 'asked';

-- leave_*: entity_id is the request; like group_mention without a project
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check, DROP CONSTRAINT notifications_project,
  ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('assigned', 'due_soon', 'overdue', 'milestone_due_soon', 'milestone_overdue', 'mention', 'note', 'change', 'chat_mention', 'group_mention',
    'request_asked', 'request_approved', 'request_rejected', 'project_added', 'leave_asked', 'leave_approved', 'leave_rejected')),
  ADD CONSTRAINT notifications_project CHECK ((project_id IS NULL) = (kind IN ('group_mention', 'leave_asked', 'leave_approved', 'leave_rejected')));
CREATE UNIQUE INDEX notifications_leave_once ON notifications (user_id, kind, entity_id) WHERE kind IN ('leave_asked', 'leave_approved', 'leave_rejected');
