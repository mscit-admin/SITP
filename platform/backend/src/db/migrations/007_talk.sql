-- 007 — Phase 4: channels of a project, direct messages, mentions and watched tasks.

-- ---- conversations ----
CREATE TABLE channels (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  integer NOT NULL REFERENCES projects(id),
  name        text NOT NULL,
  is_general  boolean NOT NULL DEFAULT false,            -- one per project, made with it; its name on screen is translated
  created_by  integer REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (project_id, id),
  CHECK (NOT (is_general AND archived_at IS NOT NULL))
);
CREATE UNIQUE INDEX channels_general ON channels (project_id) WHERE is_general;
CREATE UNIQUE INDEX channels_name_key ON channels (project_id, lower(name)) WHERE archived_at IS NULL;
INSERT INTO channels(project_id, name, is_general) SELECT id, 'general', true FROM projects;
CREATE FUNCTION pmp_general_channel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO channels(project_id, name, is_general) VALUES (NEW.id, 'general', true);
  RETURN NULL;
END $$;
CREATE TRIGGER general_channel AFTER INSERT ON projects FOR EACH ROW EXECUTE FUNCTION pmp_general_channel();

CREATE TABLE direct_threads (                            -- two people; the smaller id first, so there is one thread per pair
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_a     integer NOT NULL REFERENCES users(id),
  user_b     integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_a, user_b),
  CHECK (user_a < user_b)
);
CREATE INDEX direct_threads_b ON direct_threads (user_b);

CREATE TABLE messages (                                  -- in a channel (with its project) or in a direct thread
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id integer,
  channel_id integer,
  thread_id  integer REFERENCES direct_threads(id),
  user_id    integer NOT NULL REFERENCES users(id),
  text       text NOT NULL,                              -- emptied when the message is deleted
  reply_to   integer REFERENCES messages(id),            -- in the same conversation: checked by the service
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at  timestamptz,
  deleted_at timestamptz,
  FOREIGN KEY (project_id, channel_id) REFERENCES channels (project_id, id),
  CHECK (num_nonnulls(channel_id, thread_id) = 1),
  CHECK ((channel_id IS NULL) = (project_id IS NULL))
);
CREATE INDEX messages_channel ON messages (project_id, channel_id, id) WHERE channel_id IS NOT NULL;
CREATE INDEX messages_thread ON messages (thread_id, id) WHERE thread_id IS NOT NULL;

CREATE TABLE chat_reads (                                -- how far a person has read; no row: nothing yet
  user_id    integer NOT NULL REFERENCES users(id),
  channel_id integer REFERENCES channels(id),
  thread_id  integer REFERENCES direct_threads(id),
  last_id    integer NOT NULL DEFAULT 0,
  muted      boolean NOT NULL DEFAULT false,
  CHECK (num_nonnulls(channel_id, thread_id) = 1),
  UNIQUE (user_id, channel_id),
  UNIQUE (user_id, thread_id)
);

-- ---- watching a task ----
CREATE TABLE task_watchers (
  project_id integer NOT NULL,
  task_id    integer NOT NULL,
  user_id    integer NOT NULL REFERENCES users(id),
  watching   boolean NOT NULL,                           -- false: they stopped, and nothing starts it again but they themselves
  PRIMARY KEY (project_id, task_id, user_id),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks (project_id, id)
);
CREATE INDEX task_watchers_user ON task_watchers (user_id) WHERE watching;
INSERT INTO task_watchers SELECT project_id, id, assignee_id, true FROM tasks WHERE assignee_id IS NOT NULL;

-- ---- notifications ----
-- mention: in a note (entity_id: the task); note, change: of a watched task (entity_id: the task); chat_mention: in a
-- channel (entity_id: the message). Mentions in a direct thread need none: every message there is for the reader.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check,
  ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('assigned', 'due_soon', 'overdue', 'milestone_due_soon', 'milestone_overdue', 'mention', 'note', 'change', 'chat_mention')),
  ADD COLUMN actor_id integer REFERENCES users(id),      -- who did it (the last one)
  ADD COLUMN times    integer NOT NULL DEFAULT 1,        -- how many of them this row stands for
  ADD COLUMN detail   jsonb;                             -- e.g. the names of the changed fields; never content, which is read through current access
-- unread news of one task stay one row, which counts up
CREATE UNIQUE INDEX notifications_unread_once ON notifications (user_id, kind, entity_id) WHERE read_at IS NULL AND kind IN ('note', 'change');
