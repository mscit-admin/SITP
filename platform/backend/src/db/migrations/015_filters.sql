-- 015 — Saved filters of the task list and the board.
-- owner_id points at the person, not at the membership: a filter outlives it, and is there again when the person comes back.
CREATE TABLE saved_filters (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id integer NOT NULL REFERENCES projects(id),
  owner_id   integer NOT NULL REFERENCES users(id),
  name       text NOT NULL,
  shared     boolean NOT NULL DEFAULT false,             -- with everyone who sees the tasks of the project
  fields     jsonb NOT NULL,                             -- { field of GET /tasks: value }, checked by services/filters.js
  UNIQUE (project_id, id)
);
CREATE UNIQUE INDEX saved_filters_name_key ON saved_filters (project_id, owner_id, lower(name));

-- What a page opens with for one person: a saved filter or a ready-made one (a key of BUILTIN in services/filters.js).
CREATE TABLE filter_defaults (
  project_id integer NOT NULL REFERENCES projects(id),
  user_id    integer NOT NULL REFERENCES users(id),
  page       text NOT NULL CHECK (page IN ('list', 'board')),
  filter_id  integer,
  builtin    text,
  PRIMARY KEY (project_id, user_id, page),
  FOREIGN KEY (project_id, filter_id) REFERENCES saved_filters (project_id, id) ON DELETE CASCADE,
  CHECK (num_nonnulls(filter_id, builtin) = 1)
);
CREATE INDEX filter_defaults_filter ON filter_defaults (project_id, filter_id) WHERE filter_id IS NOT NULL;
