-- 022 — The built-in main colour is navy now. Restoring the defaults had stored the old one: it goes, so the new one shows.
UPDATE app_settings SET value = value - 'color' WHERE key = 'branding' AND value ->> 'color' = '#171717';
