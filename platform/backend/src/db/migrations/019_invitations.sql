-- 019 — Invitations by name and email, and news for someone who was added to a project.
ALTER TABLE users
  ADD COLUMN invited_by integer REFERENCES users(id),                    -- who invited them; NULL: made in another way
  ADD COLUMN invited_at timestamptz;                                     -- the last time the invitation was sent
CREATE INDEX users_invited_by ON users (invited_by, invited_at) WHERE invited_by IS NOT NULL;

-- project_added: entity_id is the project
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check,
  ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('assigned', 'due_soon', 'overdue', 'milestone_due_soon', 'milestone_overdue', 'mention', 'note', 'change', 'chat_mention', 'group_mention',
    'request_asked', 'request_approved', 'request_rejected', 'project_added'));
