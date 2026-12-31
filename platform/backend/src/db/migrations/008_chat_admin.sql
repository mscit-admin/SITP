-- 008 — Groups (conversations of chosen people, apart from projects), and what administrators decide about conversations.
CREATE TABLE chat_groups (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL,
  post        text NOT NULL DEFAULT 'all' CHECK (post IN ('all', 'managers')),          -- who writes; managers: the owners
  created_by  integer REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE TABLE chat_group_members (
  group_id  integer NOT NULL REFERENCES chat_groups(id),
  user_id   integer NOT NULL REFERENCES users(id),
  is_owner  boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT now(),
  from_id   integer NOT NULL DEFAULT 0,                  -- sees messages after this one: nothing from before they joined
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX chat_group_members_user ON chat_group_members (user_id);

ALTER TABLE channels ADD COLUMN post text NOT NULL DEFAULT 'all' CHECK (post IN ('all', 'managers'));

ALTER TABLE messages ADD COLUMN group_id integer REFERENCES chat_groups(id), DROP CONSTRAINT messages_check,
  ADD CONSTRAINT messages_one_place CHECK (num_nonnulls(channel_id, thread_id, group_id) = 1);
CREATE INDEX messages_group ON messages (group_id, id) WHERE group_id IS NOT NULL;
ALTER TABLE chat_reads ADD COLUMN group_id integer REFERENCES chat_groups(id), DROP CONSTRAINT chat_reads_check,
  ADD CONSTRAINT chat_reads_one_place CHECK (num_nonnulls(channel_id, thread_id, group_id) = 1), ADD UNIQUE (user_id, group_id);

-- What an administrator decided for one person. No row: the same as everybody.
CREATE TABLE chat_users (
  user_id integer PRIMARY KEY REFERENCES users(id),
  access  text NOT NULL DEFAULT 'normal' CHECK (access IN ('normal', 'read', 'blocked')),
  direct  boolean NOT NULL DEFAULT true
);

-- group_mention: in a group (entity_id: the message), the only news without a project
ALTER TABLE notifications ALTER COLUMN project_id DROP NOT NULL, DROP CONSTRAINT notifications_kind_check,
  ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('assigned', 'due_soon', 'overdue', 'milestone_due_soon', 'milestone_overdue', 'mention', 'note', 'change', 'chat_mention', 'group_mention')),
  ADD CONSTRAINT notifications_project CHECK ((project_id IS NULL) = (kind = 'group_mention'));

-- Writing and managing channels are permissions of their own now, and both need reading (services/access.js). Where an
-- administrator had taken reading from a role, they go with it; and whoever could not manage the project keeps not managing its channels.
UPDATE app_settings s SET value = s.value || x.v FROM (
  SELECT jsonb_object_agg(r || ':' || p, false) AS v FROM app_settings a, unnest(ARRAY['manager', 'member', 'observer']) r, unnest(ARRAY['chat.post', 'channels.manage']) p
  WHERE a.key = 'permissions' AND NOT (r = 'observer' AND p = 'channels.manage')
    AND (a.value ->> (r || ':chat.use') = 'false' OR (p = 'channels.manage' AND a.value ->> (r || ':project.manage') = 'false'))) x
WHERE s.key = 'permissions' AND x.v IS NOT NULL;
UPDATE app_settings SET value = value || '{"member:channels.manage": true}'
WHERE key = 'permissions' AND value ->> 'member:project.manage' = 'true' AND value ->> 'member:chat.use' IS DISTINCT FROM 'false';
