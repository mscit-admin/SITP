-- 014 — "Forgot password?" on the sign-in page.
ALTER TABLE users ADD COLUMN forgot_sent timestamptz[] NOT NULL DEFAULT '{}';      -- the emails of the last 24 hours, for the limits (services/passwordlinks.js)
ALTER TABLE password_links ADD COLUMN asked boolean NOT NULL DEFAULT false;        -- by a visitor of the sign-in page, not sent by an administrator
ALTER TABLE email_log DROP CONSTRAINT email_log_kind_check,
  ADD CONSTRAINT email_log_kind_check CHECK (kind IN ('test', 'invite', 'password', 'forgot', 'news', 'digest'));
