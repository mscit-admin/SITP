-- 020 — Working days of a project, and of one person in a project. Nothing here: the calendar of the organisation.
-- In tables of their own, so that they are never part of what a client sees of the project.
CREATE TABLE project_weeks (
  project_id integer PRIMARY KEY REFERENCES projects(id),
  weekend    integer[] NOT NULL CHECK (weekend <@ ARRAY[0,1,2,3,4,5,6] AND cardinality(weekend) < 7)
);
-- Dated exceptions: a day off of the project, with its name, or a day it works although it would be off.
CREATE TABLE project_days (
  project_id integer NOT NULL REFERENCES projects(id),
  day        date NOT NULL,
  works      boolean NOT NULL,
  name_ar    text,
  name_en    text,
  PRIMARY KEY (project_id, day),
  CHECK ((name_ar IS NULL) = works AND (name_en IS NULL) = works)
);
-- The weekly days off agreed with this person for this project; NULL: those of the project. It ends with the membership.
ALTER TABLE project_members ADD COLUMN weekend integer[] CHECK (weekend <@ ARRAY[0,1,2,3,4,5,6] AND cardinality(weekend) < 7);
