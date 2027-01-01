-- 018 — What the mail server answered when it refused an email, for the Email page of the administrators.
ALTER TABLE email_log ADD COLUMN reply text;
