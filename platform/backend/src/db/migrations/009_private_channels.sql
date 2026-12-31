-- 009 — Groups are private channels now: one kind of thing on screen, public (table channels: everyone in the project) or
-- private (table chat_groups: chosen members). A private one may belong to a project; then only its people can be members.
ALTER TABLE chat_groups ADD COLUMN project_id integer REFERENCES projects(id);
CREATE INDEX chat_groups_project ON chat_groups (project_id) WHERE project_id IS NOT NULL;
