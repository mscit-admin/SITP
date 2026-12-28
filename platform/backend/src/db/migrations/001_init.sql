-- 001 — Phase 1: users and sessions, projects, membership, project structure, audit trail.
--
-- Project isolation is also enforced by the database: every operational table carries project_id, and children
-- reference their parent through (project_id, id), so a component can never sit in another project's group.
-- Multi-tenancy later: add organizations and projects.organization_id; everything below a project follows it.

CREATE TABLE users (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username             text NOT NULL CHECK (username = lower(username)),
  full_name            text NOT NULL,
  email                text,
  password_hash        text NOT NULL,
  is_system_admin      boolean NOT NULL DEFAULT false,
  is_active            boolean NOT NULL DEFAULT true,
  language             text NOT NULL DEFAULT 'ar' CHECK (language IN ('ar', 'en')),
  must_change_password boolean NOT NULL DEFAULT true,
  totp_secret          text,
  totp_enabled         boolean NOT NULL DEFAULT false,
  totp_last_step       bigint,
  failed_attempts      integer NOT NULL DEFAULT 0,
  last_failed_at       timestamptz,
  locked_until         timestamptz,
  last_login_at        timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_key ON users (username);
CREATE UNIQUE INDEX users_email_key ON users (lower(email)) WHERE email IS NOT NULL;

CREATE TABLE user_recovery_codes (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id   integer NOT NULL REFERENCES users(id),
  code_hash text NOT NULL,
  used_at   timestamptz
);
CREATE INDEX user_recovery_codes_user ON user_recovery_codes (user_id);

CREATE TABLE sessions (
  id           text PRIMARY KEY,                    -- SHA-256 of the cookie token
  user_id      integer NOT NULL REFERENCES users(id),
  mfa_stage    text CHECK (mfa_stage IN ('verify', 'enroll')),   -- NULL: fully signed in
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE INDEX sessions_user ON sessions (user_id) WHERE revoked_at IS NULL;

CREATE TABLE projects (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL,
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  description text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'planning' CHECK (status IN ('planning', 'active', 'on_hold', 'done', 'archived')),
  start_date  date,
  due_date    date,
  labels      jsonb NOT NULL DEFAULT '{}',          -- names of the three levels, e.g. {"group_ar": "الإدارات"}
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (due_date IS NULL OR start_date IS NULL OR due_date >= start_date)
);
CREATE UNIQUE INDEX projects_code_key ON projects (upper(code));

CREATE TABLE project_members (
  project_id integer NOT NULL REFERENCES projects(id),
  user_id    integer NOT NULL REFERENCES users(id),
  role       text NOT NULL CHECK (role IN ('manager', 'member', 'observer', 'client')),
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_members_user ON project_members (user_id);

CREATE TABLE groups (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  integer NOT NULL REFERENCES projects(id),
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  weight      numeric(8,2) NOT NULL DEFAULT 1 CHECK (weight >= 0),
  sort        integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  UNIQUE (project_id, id)
);

CREATE TABLE components (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  integer NOT NULL,
  group_id    integer NOT NULL,
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  weight      numeric(8,2) NOT NULL DEFAULT 1 CHECK (weight >= 0),
  sort        integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, group_id) REFERENCES groups (project_id, id)
);
CREATE INDEX components_group ON components (project_id, group_id);

CREATE TABLE tasks (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id    integer NOT NULL,
  component_id  integer NOT NULL,
  title_ar      text NOT NULL,
  title_en      text NOT NULL,
  description   text NOT NULL DEFAULT '',
  weight        numeric(8,2) NOT NULL DEFAULT 1 CHECK (weight >= 0),
  sort          integer NOT NULL DEFAULT 0,
  percent       integer NOT NULL DEFAULT 0 CHECK (percent BETWEEN 0 AND 100),
  test_status   text NOT NULL DEFAULT 'not_tested' CHECK (test_status IN ('not_tested', 'passed', 'failed', 'retest')),
  review_status text NOT NULL DEFAULT 'not_reviewed'
                CHECK (review_status IN ('not_reviewed', 'in_review', 'changes_requested', 'approved')),
  version       integer NOT NULL DEFAULT 1,         -- optimistic locking: a stale edit is refused
  updated_at    timestamptz NOT NULL DEFAULT now(),
  archived_at   timestamptz,
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, component_id) REFERENCES components (project_id, id),
  CONSTRAINT tasks_passed_is_complete CHECK (test_status <> 'passed' OR percent = 100)
);
CREATE INDEX tasks_component ON tasks (project_id, component_id);

CREATE TABLE task_notes (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id integer NOT NULL,
  task_id    integer NOT NULL,
  text       text NOT NULL,
  by_id      integer NOT NULL REFERENCES users(id),
  by_name    text NOT NULL,
  at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks (project_id, id)
);
CREATE INDEX task_notes_task ON task_notes (project_id, task_id, id);

-- ---- append-only logs with a hash chain ----
-- row_hash = SHA-256(prev_hash | content), computed by the database on insert. A changed, removed or inserted row
-- breaks the chain; `npm run verify-audit` and GET /api/audit/verify recompute it.
CREATE TABLE audit_log (
  seq        bigint PRIMARY KEY,
  ts         timestamptz NOT NULL,
  project_id integer REFERENCES projects(id),       -- NULL: platform-level action (users)
  user_id    integer REFERENCES users(id),
  username   text NOT NULL,
  action     text NOT NULL,
  entity     text NOT NULL,
  entity_id  integer,
  label      text NOT NULL DEFAULT '',              -- name of the item at that time
  old_value  jsonb,
  new_value  jsonb,
  ip         text,
  prev_hash  text NOT NULL,
  row_hash   text NOT NULL
);
CREATE INDEX audit_log_project ON audit_log (project_id, seq DESC);

CREATE TABLE auth_log (
  seq        bigint PRIMARY KEY,
  ts         timestamptz NOT NULL,
  user_id    integer REFERENCES users(id),
  username   text,
  event      text NOT NULL,
  success    boolean NOT NULL,
  detail     jsonb,
  ip         text,
  user_agent text,
  prev_hash  text NOT NULL,
  row_hash   text NOT NULL
);

CREATE TABLE log_chain_head (tbl text PRIMARY KEY, last_seq bigint NOT NULL, last_hash text NOT NULL);
INSERT INTO log_chain_head VALUES ('audit_log', 0, ''), ('auth_log', 0, '');

-- jsonb text output is deterministic; the time is hashed as an epoch, independent of the session time zone.
CREATE FUNCTION pmp_row_hash(r jsonb, ts timestamptz) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT encode(sha256(convert_to((r - 'row_hash' - 'ts')::text || '|' || extract(epoch FROM ts)::text, 'UTF8')), 'hex') $$;

CREATE FUNCTION pmp_chain_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h log_chain_head;
BEGIN
  SELECT * INTO STRICT h FROM log_chain_head WHERE tbl = TG_TABLE_NAME FOR UPDATE;   -- one writer at a time
  NEW.ts := clock_timestamp();
  NEW.seq := h.last_seq + 1;
  NEW.prev_hash := h.last_hash;
  NEW.row_hash := '';
  NEW.row_hash := pmp_row_hash(to_jsonb(NEW), NEW.ts);
  UPDATE log_chain_head SET last_seq = NEW.seq, last_hash = NEW.row_hash WHERE tbl = TG_TABLE_NAME;
  RETURN NEW;
END $$;

CREATE FUNCTION pmp_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER chain BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION pmp_chain_insert();
CREATE TRIGGER chain BEFORE INSERT ON auth_log FOR EACH ROW EXECUTE FUNCTION pmp_chain_insert();
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION pmp_append_only();
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON auth_log FOR EACH STATEMENT EXECUTE FUNCTION pmp_append_only();
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON task_notes FOR EACH STATEMENT EXECUTE FUNCTION pmp_append_only();
