# Offsite

Construction management web app for construction companies: projects and site work, team schedule, finance,
payroll, dashboards, reports and settings. It's a multi-company SaaS: one person can belong to several companies and
switch between them, and each company's data is isolated.

The product plan and roadmap are in `Offsite_Development_Plan.docx`.

**Status:** Milestones 1–4 are built (foundation, project work, company modules, dashboards and reports).
Not done yet: BOQ, and go-live preparation (hosting, backups, monitoring, email). See [Not done yet](#not-done-yet).

## Contents

- [What's in the app](#whats-in-the-app)
- [Getting started](#getting-started)
- [Scripts](#scripts)
- [Tests](#tests)
- [How it works](#how-it-works)
- [Business rules](#business-rules)
- [Project layout](#project-layout)
- [Adding things](#adding-things)
- [Not done yet](#not-done-yet)

## What's in the app

| Section | What it does |
| --- | --- |
| **Dashboard** | Company KPIs (approvals, active projects, cash and bank, receivables, payables, net cash, staff present, payroll due), active projects with cost vs budget and delays, cash in vs out, spending by type, receivables vs payables, salary cost by staff type, 30-day attendance, activity feed. Filters: period, project, branch. |
| **Approvals** | Inbox of what's waiting for you, what you've raised, and (for Settings editors) everything; approve or reject with a comment. |
| **Reports** | 31 reports in seven groups (sales, payments, progress & tasks, purchase & expense, party balances, materials & inventory, team & payroll). Each opens on screen, downloads as Excel, or prints / saves as PDF. |
| **Projects** | Project list with progress, money in/out, pin, filters and Excel export. Inside each project: **Overview** (financial and operational dashboards), **Design** (drawing versions, approve/reject, pinned comments), **BOQ** (under construction), **Party**, **Transactions** (payments, purchase bills, expenses and sales invoices with CGST + SGST), **Tasks** (groups, quantities, progress with photos, dependencies, delays, timeline), **Attendance** (named labour under contractors, wages, overtime), **Material** (stock by category with estimate, received and current stock; material requests with approval; receive at site (GRN) against approved requests; used and wastage entries tagged to tasks; transfers to other projects; material history), **Files**, **Settings**. The Transactions tab adds material purchase bills (from unbilled received items or direct), material returns and payment requests against a bill. |
| **Library** | The company's material library: categories and materials with unit, HSN and specifications, used by every project. |
| **Team Schedule** | Daily staff attendance sheet, weekly roster (project + shift per person per day), leave requests and balances, monthly register (muster roll export), staff directory, setup (shifts, leave types, holidays, week-offs). |
| **Finance** | Overview, all transactions across projects and the office, payment requests (raise → approve → mark paid), party balances and ledgers, bank and cash accounts with statements and transfers. |
| **Payroll** | Monthly payroll runs worked out from attendance, salary setup per person, salary advances, labour contractor bills, salary templates. Paying a run posts salary entries to Finance; payslips open from the run and print as PDF. |
| **Settings** | Company profile and documents, team and access, roles and permissions, cost codes and units, multi-level approval rules. |

Notifications are in-app (the bell in the top bar). There is no email yet.

## Getting started

### Requirements

- Node.js 20 or newer (developed on 26), pnpm 10
- PostgreSQL (developed on 18), running locally

### Setup

```bash
pnpm install
cp apps/api/.env.example apps/api/.env   # then fill in the values below
pnpm db:migrate                          # creates the offsite_dev database and applies migrations
pnpm db:seed                             # demo company, users and data
pnpm dev                                 # web on http://localhost:3000, API on http://localhost:4000
```

API docs (OpenAPI): http://localhost:4000/docs

### Environment (`apps/api/.env`)

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Development database, e.g. `postgresql://USER:PASSWORD@localhost:5432/offsite_dev?schema=public` |
| `DATABASE_URL_TEST` | Database for the API tests; it is emptied on every test run, so never point it at real data |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Two different long random strings |
| `JWT_ACCESS_TTL` | Access token lifetime (default `15m`) |
| `REFRESH_TTL_DAYS` | Refresh token lifetime in days (default `30`) |
| `PORT` | API port (default `4000`) |
| `WEB_ORIGIN` | Web app URL (default `http://localhost:3000`) |
| `UPLOAD_DIR` | Where uploaded files are stored (default `./uploads`) |

`.env` is git-ignored. Keep real credentials out of every other file.

### Demo data and logins

`pnpm db:seed` creates **Sample Builders Pvt Ltd** with 8 projects. **Green Valley Residency** is fully filled in
(parties, transactions, tasks, labour attendance, drawings) and **Skyline Commercial Tower** partly. The seed
also adds staff profiles, shifts, a roster, two months of staff attendance, leave, holidays, bank and cash accounts,
payment requests, salary setup, an advance and a paid payroll run for last month. Running it again only adds what's
missing.

All demo users have the password `Admin@123`:

| Email | Role | Can use |
| --- | --- | --- |
| admin@offsite.test | Admin | everything |
| pm@offsite.test | Project Manager | all 8 projects; dashboard, projects (approve), team schedule, finance (view, create), reports |
| site@offsite.test | Site Engineer | 2 projects; dashboard, projects (edit), team schedule (mark attendance), own expenses and payment requests |
| accounts@offsite.test | Accountant | all projects (read); finance (incl. approve), payroll, reports |
| hr@offsite.test | HR | team schedule (incl. leave approval), payroll, reports |

## Scripts

Run from the repository root.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Builds the shared package, then runs shared (watch), API (watch) and web (dev) together |
| `pnpm build` | Production build of shared, API and web |
| `pnpm lint` | Lints the API (oxlint) and the web app (ESLint) |
| `pnpm test` | API unit tests, then API end-to-end tests against `DATABASE_URL_TEST` |
| `pnpm test:browser` | Playwright browser tests |
| `pnpm db:migrate` | Applies Prisma migrations to the development database (creates new ones in development) |
| `pnpm db:seed` | Adds the demo company and data |
| `pnpm db:studio` | Opens Prisma Studio on the development database |

## Tests

```bash
pnpm test           # API unit + end-to-end tests
pnpm build          # needed before browser tests unless pnpm dev is running
pnpm test:browser   # Playwright, against running dev servers or the built apps
```

**API unit tests** (`apps/api/src/**/*.spec.ts`): request context helpers and the salary calculator.

**API end-to-end tests** (`apps/api/test/*.e2e-spec.ts`) run the real app against `DATABASE_URL_TEST`:

| Suite | Covers |
| --- | --- |
| `foundation` | sign-up and sign-in, refresh-token rotation and reuse, company isolation (another company's data is a 404), roles and permissions, project access, the last-admin rule, validation errors, Excel export, signed file links |
| `site` | GST maths, party balances and ledgers, who sees which transactions, task roll-up, delays and dependency loops, labour wages and the one-project-per-day rule, drawing review and pins |
| `approvals` | rule matching, level-by-level approval, rejection, admin override, "allow skip", notifications |
| `finance` | account balances and transfers, office entries, pending entries excluded from totals, payment request → approval → payment |
| `team` | holidays and week-offs, roster, bulk marking and crew punch, leave types and balances, no self-service routes |
| `payroll` | pay from attendance (monthly and daily staff), PF/ESI rules, TDS and adjustments, approval and payment split by project, advance recovery, payslip access, labour contractor bills |
| `dashboard` | KPIs, permission-gated blocks, project scoping, progress over time, cost by cost code |
| `reports` | catalogue by role, sales/GST, cost codes, ageing buckets, statements, attendance and salary registers, Excel export, isolation |

To run one suite against its own database (created on first use), set `E2E_DB_SUFFIX`; this lets suites run side by
side:

```bash
cd apps/api
E2E_DB_SUFFIX=payroll npx vitest run --config ./vitest.config.e2e.ts test/payroll.e2e-spec.ts   # uses offsite_test_payroll
```

**Browser tests** (`apps/web/e2e`) each sign up a fresh company. They reuse servers already running on ports 3000 and
4000; otherwise they start the built API and web app.

| Test | Flow |
| --- | --- |
| `smoke` | sign up, create projects, upload a file, invite a Site Engineer who must change their password and sees only their project |
| `site` | add a vendor, a purchase bill with 18% GST, a task with progress, a worker's attendance with overtime; upload and approve a drawing |
| `company` | set an approval rule, approve a payment request and pay it from a bank account, check self-service leave is gone, run and pay payroll and open a payslip |
| `insights` | add an expense, check both dashboards, open a report and download it as Excel |

## How it works

### Stack

| Part | Tech |
| --- | --- |
| `apps/web` | Next.js 16 (App Router), React 19, Tailwind CSS 4, TanStack Query, React Hook Form + Zod |
| `apps/api` | NestJS 12 (ESM, Vitest), Prisma 7 with the `pg` driver adapter, PostgreSQL, argon2, JWT, ExcelJS |
| `packages/shared` | Zod schemas, permission keys, business rules and API types used by both apps |

These are newer major versions than many tutorials assume. Next.js 16 calls middleware "proxy"; NestJS 12 is ESM-only
(relative imports end in `.js`) and validates with Zod through `@Body({ schema })`; Prisma 7 is configured in
`apps/api/prisma.config.ts` and generates its client into `apps/api/src/generated`.

### Requests and sessions

- The browser only talks to the web app. `/api/*` is proxied to the API (`apps/web/next.config.ts`), so the
  refresh-token cookie stays first-party and no CORS is needed.
- A 15-minute access token is kept in memory in the browser; a 30-day rotating refresh token lives in an httpOnly
  cookie and is stored hashed. Reusing a revoked refresh token ends all of that user's sessions.
- There is no email provider yet, so a new member gets a temporary password shown once to the admin and must change it
  at first sign-in.

### Companies and permissions

- Company routes are `/companies/:companyId/...`. The global `AuthGuard` (`apps/api/src/common/guards.ts`) checks the
  access token, loads the caller's active membership in that company (a 404 if there is none), and checks
  `@RequirePermission`. Every query is scoped by `companyId`.
- A role is a matrix of section × action (`view`, `create`, `edit`, `delete`, `approve`) defined in
  `packages/shared/src/permissions.ts`. Admin always has everything; roles are edited in Settings.
- Members see either all projects or only the ones they're assigned to (`projectAccessWhere`). Project data,
  dashboards and reports respect this.
- The web app hides what a role can't use (`usePermission`), but the API always enforces it.

### Approvals and notifications

- One approval engine (`apps/api/src/approvals`) serves transactions, payment requests, leave and payroll runs.
- A document is matched to the active rule for its type whose amount range fits (the most specific minimum wins). With
  no matching rule it's approved at once.
- Levels are approved in order, each by a role or a named person. With "allow skip", a later level may approve first.
- Admins can act at any level and their approval completes the request. Nobody but an Admin can approve their own
  request.
- Each module registers what happens when its document is approved or rejected (`ApprovalsService.register`).
- New companies get a "Leave applications" rule approved by HR, plus Casual, Sick and Loss of pay leave types.
- Notifications are in-app only (the bell polls every minute): approvals needed and decided, task
  assignments and payments made.

### Files

Files are stored on local disk under `UPLOAD_DIR` behind `StorageService` (replaceable with S3 later) and served
through short-lived signed links. Photos and documents attached to records are uploaded first
(`/projects/:id/attachments`, or `/attachments` for company-level records) and then claimed by the record saved with
their ids.

### Charts, exports and PDFs

- Charts are a small in-house kit (`apps/web/src/components/charts`) rather than a library. It uses a fixed colour
  order checked for colour-blind separation, one value axis, legends for two or more series and hover/keyboard
  tooltips. Every chart has a Chart / Table switch; the table is the accessible version.
- Excel files are built on the server with ExcelJS: projects, transactions, the muster roll, the salary register and
  every report.
- PDFs (reports, payslips) come from the browser's print dialog on a print layout. Nothing is generated on the server.

### Audit

Changes to companies, members, roles, masters, projects, files, parties, transactions, tasks, workers,
attendance, drawings and approvals are written to `AuditLog`.

## Business rules

The rules both apps share live in `packages/shared/src`, so the form previews and the API always agree.

- **GST** (`site.ts`, `computeTransactionTotals`): GST is split into equal CGST and SGST (no IGST) and rounded to paise.
- **Party balance** on a project = sales invoices + payments out − payments in − purchase bills. Positive means the
  party owes you; negative means you owe them. Money a client paid before being invoiced therefore shows as payable
  ("advance received").
- **What counts:** only approved, undeleted transactions count in balances, totals, dashboards and reports.
  Members with Finance "view" see every transaction; members with only Finance "create" (site engineers) see just
  their own entries.
- **Project progress** is the duration-weighted average of its leaf tasks' progress, recalculated on every task or
  progress change. A task is delayed when its end date has passed before it reached 100%.
- **Material stock** (`materials.ts`): every stock change is a material entry. Received and transfer in add stock
  (defective quantity on a transfer in doesn't count); used, wastage, transfer out and return to vendor take it away.
  Taking out more than is in stock is refused. A material request always starts Pending; with a "Material requests"
  approval rule it follows the rule's levels, otherwise anyone with Project "approve" decides it.
- **Material bills** (`computeMaterialBill`): per line, taxable = qty × rate less the line discount %, plus that line's
  GST (CGST + SGST); total = taxable + GST + additional charges − discount − deduction ± round-off. A bill is a purchase
  transaction; a material return lowers what is owed to the vendor and the project's expense. A transfer out posts a
  "Material transfer out" entry for information only (no effect on balances).
- **Labour attendance:** a worker can be marked on only one project per day; the day's wage (full, half or none,
  plus overtime hours × rate) is stored with the entry.
- **Staff day status** (`team.ts`, `dayStatus`): an attendance entry wins; otherwise a holiday, then a weekly off day;
  otherwise the day is unmarked. Supervisors punch a crew in or out from Team Schedule › Today (no GPS or photo).
- **Leave:** there is no self-service: nobody applies for leave in the app. Leave types and balances stay, requests
  made before self-service was removed can still be decided, and approving one marks its working days as leave.
- **Pay** (`payroll.ts`):
  - Monthly staff earn salary × payable days ÷ days in the month. Payable days are present days, half days (counted
    as ½), paid leave, week-offs and holidays. Unmarked past working days and unpaid leave are unpaid.
  - Daily-wage staff earn rate × (present days + ½ per half day + paid leave days).
  - The salary template splits gross into earnings and works out deductions. The defaults are PF at 12% of basic
    (basic capped at ₹15,000), ESI at 0.75% when monthly gross is ≤ ₹21,000, and ₹200 professional tax.
  - Overtime, TDS, adjustments and advance recovery are applied per person.
  - Paying a run posts salary entries to Finance, split across projects by the days each person worked there.

## Project layout

```
apps/api/
  prisma/                schema.prisma, migrations, seed.ts (+ seed-site, seed-team, seed-finance, seed-payroll)
  src/common/            auth guard, request context, validation, errors, audit, money helpers
  src/core.module.ts     shared services: files, attachments, approvals, notifications, transaction posting
  src/<module>/          auth, companies, members, roles, masters, projects, files, parties, transactions,
                         tasks, attendance, drawings, approvals, finance, team, payroll, dashboard, reports
  test/                  end-to-end suites and helpers
apps/web/
  src/app/               routes: (auth)/login|signup, c/[companyId]/<section>, c/[companyId]/p/[projectId]/<tab>
  src/features/          data hooks and feature components, one folder per area
  src/components/ui/     UI kit (buttons, forms, drawers, dialogs, badges)
  src/components/charts/ chart kit
  src/components/layout/ app shell (sidebar, company switcher, bell)
  src/lib/               API client, auth, permissions, formatting helpers
  e2e/                   Playwright browser tests
packages/shared/src/     permissions, schemas and rules: schemas.ts (M1), site.ts (M2), approvals.ts, finance.ts,
                         team.ts, payroll.ts (M3), dashboard.ts, reports.ts (M4)
```

## Adding things

- **A new API area:** create a Nest module under `apps/api/src/<area>`, import it in `app.module.ts`, guard routes
  with `@RequirePermission(module, action)`, scope every query by `member.companyId` (and `projectAccessWhere` for
  project data), validate input with a Zod schema from `packages/shared`, and add an e2e suite in `apps/api/test`.
- **A new report:** write a `ReportDef` (key, group, filters, permission, and a run function returning columns,
  rows and totals; the type is in `apps/api/src/reports/registry.ts`) and add it to the list at the bottom of the
  matching file in `apps/api/src/reports/defs` (`MONEY_REPORTS`, `PROGRESS_REPORTS` or `TEAM_REPORTS`). The catalogue,
  report page, Excel export and print view pick it up automatically.
- **A new document that needs approval:** add its type to `APPROVAL_DOC_TYPES` (shared) and the Prisma
  `ApprovalDocType` enum, call `ApprovalsService.submit` when it's saved, and register an `onDecided` handler in your
  module's `onModuleInit`. Show progress with `ApprovalPanel` from `apps/web/src/features/approvals/components.tsx`.
- **A schema change:** edit `apps/api/prisma/schema.prisma`, then run `pnpm db:migrate` (it also regenerates the
  client). Rebuild the shared package (`pnpm --filter @offsite/shared build`) after changing it, or keep `pnpm dev`
  running.

## Not done yet

- **BOQ** (bill of quantities): the tab shows "Under construction". Per-cost-code budgets, RA bills against BOQ and
  the BOQ-based reports come with it.
- **Go-live preparation:** hosting, backups, monitoring, security hardening, email delivery, and moving file storage
  to S3. Not started, by decision.
- **Server-side PDFs:** PDFs currently come from the browser's print dialog.
