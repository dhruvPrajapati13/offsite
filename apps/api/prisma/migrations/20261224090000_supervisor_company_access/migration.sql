-- Preserve role IDs, member assignments, project access and approval rule references.
UPDATE "Role"
SET "name" = 'Supervisor', "updatedAt" = CURRENT_TIMESTAMP
WHERE "isSystem" AND "key" = 'site_engineer';

UPDATE "Role"
SET "permissions" = "permissions" - 'dashboard', "updatedAt" = CURRENT_TIMESTAMP
WHERE NOT "isAdmin" AND "permissions" ? 'dashboard';
