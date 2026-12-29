-- 005 — Board columns of a project. No rows: the four standard columns (services/board.js).
CREATE TABLE board_columns (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id integer NOT NULL REFERENCES projects(id),
  stage      text NOT NULL CHECK (stage IN ('todo', 'doing', 'review', 'done')),   -- what being in the column means; never changes
  name_ar    text NOT NULL,
  name_en    text NOT NULL DEFAULT '',
  sort       integer NOT NULL,
  UNIQUE (project_id, id)
);
-- Where a card was put. It counts while the task is in the stage of that column; otherwise the first column of its stage.
ALTER TABLE tasks ADD COLUMN board_column_id integer,
  ADD FOREIGN KEY (project_id, board_column_id) REFERENCES board_columns (project_id, id) ON DELETE SET NULL (board_column_id);
CREATE INDEX tasks_board_column ON tasks (project_id, board_column_id) WHERE board_column_id IS NOT NULL;
