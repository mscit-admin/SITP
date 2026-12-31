-- 012 — Outgoing email: what was sent of the notifications, what each person wants, one-time links to choose a password.
ALTER TABLE notifications ADD COLUMN emailed_at timestamptz;             -- sent, or not to be sent (settled either way)
UPDATE notifications SET emailed_at = now();                             -- nothing of before
CREATE INDEX notifications_to_email ON notifications (user_id) WHERE emailed_at IS NULL AND read_at IS NULL;

ALTER TABLE users
  ADD COLUMN email_prefs jsonb NOT NULL DEFAULT '{}',                    -- group of notifications → now | daily | off (services/mail.js)
  ADD COLUMN emailed_at  timestamptz,                                    -- the last notification email, so they come in groups
  ADD COLUMN digest_day  date;                                           -- the last day whose summary was dealt with

CREATE TABLE password_links (
  token_hash text PRIMARY KEY,                                           -- SHA-256: the link itself is only in the email
  user_id    integer NOT NULL UNIQUE REFERENCES users(id),               -- a new link replaces the one before
  expires_at timestamptz NOT NULL
);

CREATE TABLE email_log (                                                 -- never the text of an email
  id      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at      timestamptz NOT NULL DEFAULT now(),
  user_id integer REFERENCES users(id),
  address text NOT NULL,
  kind    text NOT NULL CHECK (kind IN ('test', 'invite', 'password', 'news', 'digest')),
  error   text                                                           -- NULL: the mail server accepted it
);
CREATE INDEX email_log_at ON email_log (at);
