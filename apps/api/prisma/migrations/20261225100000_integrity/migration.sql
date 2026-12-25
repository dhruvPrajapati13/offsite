-- Sessions end when the password changes; wrong passwords are counted per email.
ALTER TABLE "User" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "LoginAttempt" (
    "email" TEXT NOT NULL,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "windowStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoginAttempt_pkey" PRIMARY KEY ("email")
);

-- Document numbers are unique per company and series.
CREATE TABLE "DocumentNumber" (
    "companyId" UUID NOT NULL,
    "series" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "number" TEXT NOT NULL,

    CONSTRAINT "DocumentNumber_pkey" PRIMARY KEY ("companyId", "series", "key")
);

ALTER TABLE "DocumentNumber" ADD CONSTRAINT "DocumentNumber_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Numbers already given out. Documents that share a number keep it (pnpm db:check lists them); it is just never given out again.
INSERT INTO "DocumentNumber" ("companyId", "series", "key", "number")
SELECT "companyId", 'MR', LOWER("number"), "number" FROM "MaterialRequest"
ON CONFLICT DO NOTHING;

INSERT INTO "DocumentNumber" ("companyId", "series", "key", "number")
SELECT "companyId", CASE "type"::text WHEN 'received' THEN 'GRN' WHEN 'transfer_out' THEN 'DC' ELSE 'MRET' END, LOWER("number"), "number"
FROM "MaterialEntry"
WHERE "number" IS NOT NULL AND "type"::text IN ('received', 'transfer_out', 'returned')
ON CONFLICT DO NOTHING;
