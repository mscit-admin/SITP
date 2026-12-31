-- 011 — The built-in main colour is dark grey now. Restoring the defaults had stored the old one: it goes, so the new one shows.
UPDATE app_settings SET value = value - 'color' WHERE key = 'branding' AND value ->> 'color' = '#0e4a5a';
