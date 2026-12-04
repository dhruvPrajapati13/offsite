# Offsite

Construction management web app: projects, team schedule, finance, payroll, reports and settings for construction companies.
Multi-company SaaS. See `Offsite_Development_Plan.docx` for the full plan and roadmap.

**Current status: Milestone 1 (Foundation)**: sign-up and sign-in, multiple companies per user, roles and permissions,
team and project access, company settings and masters, project list and project workspace with Files.
Team Schedule, Finance, Payroll, Dashboard and Reports show what's coming and are built in later milestones.

## Stack

| Part | Tech |
| --- | --- |
| `apps/web` | Next.js 16 (App Router), React 19, Tailwind CSS 4, TanStack Query, React Hook Form + Zod |
| `apps/api` | NestJS 12 (ESM), Prisma 7 with the `pg` driver adapter, PostgreSQL, argon2, JWT |
| `packages/shared` | Zod schemas, permission keys and API types used by both apps |

The browser only talks to the web app; `/api/*` is proxied to the API (`next.config.ts`), so the refresh-token cookie
stays first-party and no CORS is needed.

## Setup

Requires Node 20+, pnpm 10 and PostgreSQL.

```bash
pnpm install
cp apps/api/.env.example apps/api/.env   # then set DATABASE_URL / DATABASE_URL_TEST and the two JWT secrets
pnpm db:migrate                          # creates offsite_dev and applies migrations
pnpm db:seed                             # demo company and users
pnpm dev                                 # web on http://localhost:3000, API on http://localhost:4000
```

API docs (OpenAPI): http://localhost:4000/docs

### Demo logins (after `pnpm db:seed`)

All use the password `Admin@123`.

| Email | Role | Sees |
| --- | --- | --- |
| admin@offsite.test | Admin | everything |
| pm@offsite.test | Project Manager | all 8 projects (assigned to each) |
| site@offsite.test | Site Engineer | 2 projects only, no Settings |
| accounts@offsite.test | Accountant | all projects (read), finance and payroll |
| hr@offsite.test | HR | team schedule and payroll |

## Tests

```bash
pnpm test           # API unit tests + API e2e tests (uses DATABASE_URL_TEST, wiped on each run)
pnpm build          # production build of all packages
pnpm test:browser   # Playwright smoke test against the built apps (run pnpm build first)
```

The API e2e suite covers auth and refresh-token rotation, company isolation (other companies' data is a 404),
role permissions, project-level access, the last-admin rule, validation errors, Excel export and signed file links.
The browser test signs up a company, creates projects, uploads a file, invites a Site Engineer, and checks they
must change their temporary password and only see their assigned project.

## How things work

- **Tenancy**: company routes are `/companies/:companyId/...`. The global `AuthGuard` (`apps/api/src/common/guards.ts`)
  verifies the access token, loads the caller's active membership in that company, and checks `@RequirePermission`.
  Every query is scoped by `companyId`.
- **Permissions**: a role is a matrix of section × action (`view`, `create`, `edit`, `delete`, `approve`),
  defined in `packages/shared/src/permissions.ts`. Admin always has everything. Members either see all projects or
  only the ones they're assigned to (`projectAccessWhere`).
- **Sessions**: 15-minute access token kept in memory in the browser; 30-day rotating refresh token in an httpOnly
  cookie, stored hashed. Reusing a revoked refresh token ends all of that user's sessions.
- **Inviting people**: no email provider yet, so a new member gets a temporary password shown once to the admin.
  They must change it at first sign-in.
- **Files**: stored on local disk under `apps/api/uploads` behind `StorageService` (swap for S3 later). Files are served
  through short-lived signed links.
- **Audit**: changes to companies, members, roles, masters, projects and files are written to `AuditLog`.

## Layout

```
apps/api/prisma/            schema, migrations, seed
apps/api/src/common/        guard, validation, errors, audit, request context
apps/api/src/<module>/      auth, companies, members, roles, masters, projects, files
apps/web/src/app/           routes: (auth)/login|signup, c/[companyId]/..., p/[projectId]/...
apps/web/src/features/      data hooks and feature components (projects, settings)
apps/web/src/components/    UI kit and app shell
apps/web/e2e/               Playwright smoke test
```

## Next (Milestone 2)

BOQ, tasks and progress, to-dos, project attendance, project transactions, Design tab with drawing versions.
