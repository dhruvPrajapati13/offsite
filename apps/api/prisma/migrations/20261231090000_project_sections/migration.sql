-- Missing keys inherit role permissions. No existing assignments change.
ALTER TABLE "CompanyMember" ADD COLUMN "projectSections" JSONB NOT NULL DEFAULT '{}';
