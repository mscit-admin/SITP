-- 004 — Administration: settings changed from the screen, and announcements.
-- A missing key means the default (from the code or /etc/pmp/pmp.env).
CREATE TABLE app_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by integer REFERENCES users(id)
);

CREATE TABLE announcements (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  text_ar    text NOT NULL,
  text_en    text NOT NULL DEFAULT '',
  kind       text NOT NULL DEFAULT 'info' CHECK (kind IN ('info', 'warning')),
  starts_at  timestamptz NOT NULL DEFAULT now(),
  ends_at    timestamptz CHECK (ends_at > starts_at),
  is_active  boolean NOT NULL DEFAULT true,
  created_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
