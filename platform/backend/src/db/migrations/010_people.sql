-- 010 — More about a person, entered by administrators, and one search over all of it (services/people.js).
ALTER TABLE users ADD COLUMN employee_no text, ADD COLUMN phone text,
  ADD COLUMN job_title text NOT NULL DEFAULT '', ADD COLUMN department text NOT NULL DEFAULT '';
CREATE UNIQUE INDEX users_employee_no_key ON users (lower(employee_no)) WHERE employee_no IS NOT NULL;

-- Text as it is compared in a search: small letters, أ إ آ = ا, ى = ي, ة = ه, no vowel signs, Arabic digits as 0-9.
CREATE FUNCTION pmp_plain(s text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(translate(regexp_replace(s, '[\u064B-\u0652\u0640]', '', 'g'), 'أإآىة٠١٢٣٤٥٦٧٨٩', 'ااايه0123456789')) $$;
