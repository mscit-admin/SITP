-- ETS — a new permission for writing notes on the project phases' sub-items on the data-entry screen (/phases).
--
--   prj_note — may add / edit a free-text note on each sub-item of the project phases, on the project-phases
--              data-entry screen. Separate from prj_edit (entering the completion %), so a role can be allowed to
--              annotate without being allowed to change the figures, or vice versa.
--
-- The note itself is stored inside the existing `project.phases` settings JSON (a `note` field on each sub-item);
-- there is NO schema change for the note — this migration only registers the permission by granting it.
--
-- Default: granted to the roles that already hold prj_edit (project managers / administrators), so existing project
-- managers can annotate right away; administrators can then grant or revoke it per role or per user.
--
-- Idempotent and forward-only: a set-union that only adds the permission when missing. Per-user overrides
-- (user_permissions) are untouched. seed.js carries the same grant, so a fresh database matches this migration.
-- Rollback note: the grant is additive and harmless; rolling the application back to a build without the feature
-- needs no down-migration (the permission is simply never checked and the stored notes are ignored).

UPDATE roles
  SET permissions = (SELECT array_agg(DISTINCT p) FROM unnest(permissions || ARRAY['prj_note']) AS p)
  WHERE NOT ('prj_note' = ANY(permissions))
    AND ('prj_edit' = ANY(permissions));
