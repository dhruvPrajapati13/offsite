<p align="center">
  <img src="apps/web/src/app/icon.svg" width="64" height="64" alt="">
</p>

<h1 align="center">Offsite</h1>

<p align="center">
  <strong>Construction management for site crews and office teams</strong><br>
  Track site progress, materials, attendance and cash flow across projects.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#demo-accounts">Demo accounts</a> ·
  <a href="#product-tour">Product tour</a> ·
  <a href="#development">Development</a> ·
  <a href="#testing">Testing</a> ·
  <a href="#roadmap">Roadmap</a>
</p>

![Offsite project grid showing site status, progress, schedules and cash flow](docs/readme/projects.jpg)

Offsite connects what happens on site with what the office needs to know. A supervisor can record a material delivery, an accountant can bill the received items, and a project manager can see the cost against budget. People who work for several companies can switch workspaces with separate roles and project access in each.

<details>
<summary><strong>See the company dashboard and mobile project overview</strong></summary>

<p>
  <img src="docs/readme/dashboard.jpg" width="75%" alt="Company dashboard with cash flow, staff attendance, budget overruns and delayed tasks">
  <img src="docs/readme/project-mobile.jpg" width="21.6%" alt="Mobile project overview with progress, budget, time left and financial totals">
</p>

The screenshots use sample data. The illustrations identify project categories. Figures and project details may differ from the local demo.

</details>

## Quick start

Use **Node.js 24** (recommended), **pnpm 10.15.0** and a running **PostgreSQL** server. The project has also been developed with Node.js 26 and PostgreSQL 18. Run commands from the repository root.

### 1. Install dependencies

```bash
pnpm install
cp -n apps/api/.env.example apps/api/.env
```

### 2. Configure the API

Edit `apps/api/.env`. Set `DATABASE_URL` to your local development database and replace the two JWT secret placeholders with **different random values**. Run `openssl rand -hex 32` twice to generate them. Keep the file local.

> [!WARNING]
> Use a separate, disposable database for `DATABASE_URL_TEST`. The API end-to-end tests empty its tables before running. Never point it at your development or production database.

<details>
<summary><strong>Environment variables and defaults</strong></summary>

| Variable | Local value or purpose |
| --- | --- |
| `DATABASE_URL` | `postgresql://USER:PASSWORD@localhost:5432/offsite_dev?schema=public` |
| `DATABASE_URL_TEST` | `postgresql://USER:PASSWORD@localhost:5432/offsite_test?schema=public` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Two independent secrets for signing tokens |
| `JWT_ACCESS_TTL`, `REFRESH_TTL_DAYS` | Access tokens last `15m` and refresh tokens last `30` days by default |
| `PORT` | API port, default `4000` |
| `WEB_ORIGIN` | Web origin, default `http://localhost:3000` |
| `UPLOAD_DIR` | Local file storage, default `./uploads` relative to the API process |

Hosting settings (S3 storage, SMTP mail, time zone, backups) are optional and explained in the [API environment template](apps/api/.env.example). If you change the API port, set `API_URL` for the **web** process to match, for example in `apps/web/.env.local`.

</details>

### 3. Prepare the database and start Offsite

```bash
pnpm --filter @offsite/shared run build
pnpm db:migrate
pnpm --filter api run db:generate
pnpm db:seed
pnpm dev
```

The seed script needs the compiled shared package and generated Prisma client. The seed is optional if you want to [create a new company](http://localhost:3000/signup). On subsequent starts, run **`pnpm dev`**. It rebuilds the shared package and regenerates the Prisma client before starting the development servers.

| Web app | API health | OpenAPI |
| --- | --- | --- |
| [Sign in](http://localhost:3000/login) | [Check API and database](http://localhost:4000/health) | [Browse endpoints](http://localhost:4000/docs) |

<details>
<summary><strong>Troubleshooting startup and sign-in</strong></summary>

- **Sign-in shows “Something went wrong”.** Check [API health](http://localhost:4000/health). A healthy API returns `{"status":"ok"}`. If it fails, check the API terminal, PostgreSQL connection and migrations. If it passes, check the web app's `API_URL` and confirm you seeded the same database the API uses.
- **TypeScript reports missing Prisma fields.** Stop the development process and run `pnpm dev` again to regenerate the client. If generation fails, check `apps/api/.env` and the first Prisma error.
- **The seed cannot find `@offsite/shared`.** Run `pnpm --filter @offsite/shared run build` and retry `pnpm db:seed`.

</details>

## Demo accounts

The seed creates **Sample Builders Pvt Ltd** with eight projects. All five local demo accounts use the password **`Admin@123`**.

| Role | Email | What to try |
| --- | --- | --- |
| **Admin** | `admin@offsite.test` | Explore all modules, invite members and configure approvals |
| Project Manager | `pm@offsite.test` | Review drawings, track delays and compare all eight sites |
| Supervisor | `site@offsite.test` | Update two assigned sites, mark attendance and submit expenses |
| Accountant | `accounts@offsite.test` | Review project ledgers, approve project entries and run payroll |
| HR | `hr@offsite.test` | Check rosters, leave balances, attendance and payroll |

**Start with Green Valley Residency.** Open **Projects → Green Valley Residency → Overview** and switch between Financial and Operational. Follow a task into its progress history, then open Material to inspect stock movements. Sign in as the Supervisor to see how the same workspace changes with project access.

## Product tour

| Workspace | What you can do |
| --- | --- |
| **Dashboard** | Filter by period, project or branch. Review cash flow, staffing and approvals. Open **Needs attention** to investigate delayed tasks and budget overruns. |
| **Projects** | Search, filter, pin and export sites. Switch between the illustrated grid and the detailed list. Offsite remembers the view in your browser. |
| **Approvals** | Review requests assigned to you, track your submissions and approve or reject with a comment. The notification bell shows updates. |
| **Library** | Maintain material categories, units, HSN codes and specifications across sites. |
| **Team Schedule** | Manage shifts, rosters, holidays, staff attendance and leave balances. Export the monthly muster roll. |
| **Finance** | Track project and office transactions, party ledgers, petty cash, bank transfers and payment requests through settlement. |
| **Payroll** | Calculate pay from attendance, recover advances, manage contractor bills and print payslips. Paying a run posts entries to Finance. |
| **Reports** | Search 31 reports across seven groups. View results, export Excel files or use the print layout to save a PDF. Access depends on role. |
| **Settings** | Manage company details, team access, permissions, cost codes, units and approval rules. |

<details>
<summary><strong>Inside a project</strong></summary>

- **Design and files** keep drawing versions, review decisions, pinned comments and project documents together.
- **Tasks** track groups, quantities, dependencies, progress photos and delays on a timeline.
- **Attendance** records named workers by contractor, including overtime and the wage for each day.
- **Material** follows an estimate through requests, approvals, goods receipts, usage, wastage, site transfers and returns. Usage can be tied to tasks.
- **Party and Transactions** cover payments, expenses, invoices, purchase bills and payment requests. Material bills can use unbilled receipts or direct entries.
- **Overview and Settings** show project progress, costs, team assignments and site information. The bill of quantities (BOQ) tab is still under development.

</details>

## Development

| Package | Stack | Where to start |
| --- | --- | --- |
| [Web](apps/web) | Next.js 16 App Router, React 19, Tailwind CSS 4, TanStack Query, React Hook Form | [Routes](apps/web/src/app) · [Features](apps/web/src/features) · [Components](apps/web/src/components) |
| [API](apps/api) | NestJS 12, Prisma 7, PostgreSQL, ExcelJS | [Modules](apps/api/src) · [Schema](apps/api/prisma/schema.prisma) · [Migrations](apps/api/prisma/migrations) |
| [Shared](packages/shared/src) | TypeScript, Zod | [Permissions](packages/shared/src/permissions.ts) · [Site rules](packages/shared/src/site.ts) · [Payroll](packages/shared/src/payroll.ts) |

The browser calls `/api/*` on the web origin. [Next.js rewrites](apps/web/next.config.ts) forward those requests to NestJS. The API checks company membership, permissions and project access before querying PostgreSQL through Prisma.

### Commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Prepare shared code and Prisma, then watch the shared package, API and web app |
| `pnpm --filter web run dev` | Start only the frontend against an existing API after building the shared package |
| `pnpm build` | Build the shared package, API and web app in order |
| `pnpm lint` | Run oxlint for the API and ESLint for the web app |
| `pnpm db:migrate` | Apply development migrations and create a migration for schema changes |
| `pnpm --filter api run db:generate` | Regenerate the Prisma client without running a migration |
| `pnpm db:seed` | Populate the local demo company, projects, team, materials, accounts and payroll |
| `pnpm typecheck` | Type-check every package |
| `pnpm db:check` | List records that don't add up: negative stock, repeated numbers, over-settled bills. Reads only |
| `pnpm db:backup` | Back up the development database to `apps/api/backups`. `pnpm --filter api run db:restore-check` proves the newest backup restores |
| `pnpm db:studio` | Open Prisma Studio on the development database |

<details>
<summary><strong>Sessions, permissions and company boundaries</strong></summary>

- The browser keeps the access token in memory. A rotating refresh token lives in an HTTP-only cookie and the server stores its hash. Reuse of a revoked refresh token ends the user's sessions.
- With mail set up (`MAIL_TRANSPORT`), new members and people who forget their password get a link that works once. Without it, new members get a temporary password that the administrator sees once and must change it on first sign-in.
- Each write request runs in one database transaction, so a save, its postings and its audit entry are kept or undone together. An `Idempotency-Key` header makes a repeated save return the first result, and `If-Match` refuses an edit made on an old version (409).
- For `/companies/:companyId/...`, [AuthGuard](apps/api/src/common/guards.ts) loads the caller's active membership and checks `@RequireAdmin` or `@RequirePermission`. Missing membership returns a 404.
- Only admins can open the company Dashboard, Approvals inbox and Finance section. Members can still act on individual documents within their permissions and view reports for projects they can access. Supervisors cannot open BOQ.
- Roles grant `view`, `create`, `edit`, `delete` and `approve` per module. Admins have full access. A member may see all projects or only assigned ones. `projectAccessWhere` scopes project data, dashboards and reports.
- The frontend uses `usePermission` to show available actions. The API enforces access and records changes, with old and new values, in `AuditLog`. Admins read them in Settings › Activity log and in the History panel of a document.

</details>

<details>
<summary><strong>Approvals, files and reporting</strong></summary>

- The [approval engine](apps/api/src/approvals) handles transactions, payment requests, leave, payroll runs and material requests. It matches an active rule by document type and amount, preferring the highest applicable minimum.
- A role or named person approves each level in sequence. Payment requests and office entries that require approval go to admins. A rule can allow a later level to skip ahead. An admin can complete the request at any level. Only admins can approve their own requests.
- Without a matching rule, most documents receive automatic approval. Material requests stay pending for someone with project approval permission. The notification bell polls for decisions, assignments and payments.
- `StorageService` stores uploads under `UPLOAD_DIR` or in an S3-compatible bucket (`STORAGE_DRIVER`; `pnpm --filter api run storage:copy` moves existing files) and serves them through short-lived signed links. Forms upload attachments first, then submit their IDs with the record.
- The [chart components](apps/web/src/components/charts) include keyboard tooltips and a table view. ExcelJS generates spreadsheets on the server. Reports and payslips use browser print layouts for PDFs.

</details>

<details>
<summary><strong>Business rules for costs, progress, stock and pay</strong></summary>

The [shared package](packages/shared/src) supplies calculations to form previews and the API.

**Transactions and balances**

- Only approved, undeleted transactions count towards balances, dashboards and reports. Finance viewers see all transactions within their scope. Members with create-only access see their own entries.
- `computeTransactionTotals` splits GST evenly into CGST and SGST and rounds to paise. IGST is unsupported.
- **Party balance** = sales invoices + payments out − payments in − purchase bills. Positive means the party owes the company. Negative means the company owes the party, including advances received before invoicing.

**Site progress and materials**

- Progress is the duration-weighted average of leaf tasks. An incomplete task becomes delayed after its end date.
- Receipts and inbound transfers increase stock, excluding defective inbound quantities. Usage, wastage, transfers out and vendor returns reduce stock. Outbound quantities cannot exceed available stock.
- `computeMaterialBill` applies each line's discount before GST, then adds charges and adjusts for discounts, deductions and rounding. A vendor return reduces both the amount owed and project expense. An outbound site transfer leaves balances unchanged.

**Attendance and payroll**

- A labourer can be marked on only one project per day. The entry stores a full, half or zero base wage plus overtime hours multiplied by the overtime rate.
- Staff attendance overrides a holiday, which takes precedence over a weekly day off. Otherwise the day is unmarked. Supervisors can punch crews in and out without GPS or photos.
- Leave balances and previous requests remain available. Approving a request marks its working days as leave. Employees cannot submit new leave requests themselves.
- Monthly pay equals salary multiplied by payable days and divided by calendar days in the month. Present days, half days, paid leave, weekly days off and holidays count. Unmarked past workdays and unpaid leave do not.
- Daily pay uses the daily rate multiplied by full days, half days at half rate and paid leave days.
- The default salary template uses PF at 12% of basic pay capped at ₹15,000 of basic, ESI at 0.75% for monthly gross up to ₹21,000 and ₹200 professional tax. Payroll applies overtime, TDS, adjustments and advance recovery per person. Payment splits salary entries by days worked on each project.

</details>

<details>
<summary><strong>Adding modules, reports, approval types and schema changes</strong></summary>

- **API module** — Register the Nest module in [app.module.ts](apps/api/src/app.module.ts). Use shared Zod schemas, guard routes with `@RequirePermission`, scope queries by `member.companyId` and apply `projectAccessWhere` to project data. Add an [API test](apps/api/test).
- **Report** — Implement a [ReportDef](apps/api/src/reports/registry.ts) and add it to the matching array in [reports/defs](apps/api/src/reports/defs). The catalogue, report page, Excel export and print view use the same definition.
- **Approval type** — Extend [APPROVAL_DOC_TYPES](packages/shared/src/approvals.ts) and the Prisma `ApprovalDocType` enum. Call `ApprovalsService.submit` when saving, register an `onDecided` handler during module initialisation and display [ApprovalPanel](apps/web/src/features/approvals/components.tsx).
- **Schema change** — Edit [schema.prisma](apps/api/prisma/schema.prisma), run `pnpm db:migrate` and restart `pnpm dev` or regenerate the client explicitly. Rebuild the shared package after changing it if the watcher is stopped.

</details>

## Testing

> [!CAUTION]
> **`pnpm test` empties the database named by `DATABASE_URL_TEST`.** Playwright creates companies and records through the running API, so check which database that API uses before starting browser tests.

| Command | Coverage |
| --- | --- |
| `pnpm --filter api run test` | API unit tests only |
| `pnpm test` | API unit tests followed by [end-to-end suites](apps/api/test) against PostgreSQL |
| `pnpm test:browser` | [Playwright scenarios](apps/web/e2e) in Chromium |

For browser tests, install Chromium once with `pnpm --filter web exec playwright install chromium`. [Playwright](apps/web/playwright.config.ts) reuses local servers on ports 3000 and 4000. If they are stopped, run `pnpm build` first so it can start the built apps.

<details>
<summary><strong>Test coverage and isolated API runs</strong></summary>

The API setup creates and migrates the test database if needed. Set `E2E_DB_SUFFIX` to give a suite its own database. With the example environment, this command uses `offsite_test_payroll`.

```bash
E2E_DB_SUFFIX=payroll pnpm --filter api exec vitest run --config ./vitest.config.e2e.ts test/payroll.e2e-spec.ts
```

| API suite | Main checks |
| --- | --- |
| `foundation` | sign-up and sign-in, refresh-token rotation and reuse, company isolation (another company's data is a 404), roles and permissions, project access, the last-admin rule, validation errors, Excel export, signed file links |
| `site` | GST maths, party balances and ledgers, who sees which transactions, task roll-up, delays and dependency loops, labour wages and the one-project-per-day rule, drawing review and pins |
| `approvals` | rule matching, level-by-level approval, rejection, admin override, "allow skip", notifications |
| `finance` | account balances and transfers, office entries, pending entries excluded from totals, payment request → approval → payment |
| `team` | holidays and week-offs, roster, bulk marking and crew punch, leave types and balances, no self-service routes |
| `payroll` | pay from attendance (monthly and daily staff), PF/ESI rules, TDS and adjustments, approval and payment split by project, advance recovery, payslip access, labour contractor bills |
| `dashboard` | KPIs, permission-gated blocks, project scoping, progress over time, cost by cost code |
| `reports` | catalogue by role, sales/GST, cost codes, ageing buckets, statements, attendance and salary registers, Excel export, isolation |
| `materials` | material library, requests and approvals, receipts, balances, stock movements and billing |

Each browser scenario signs up a fresh company.

| Browser suite | Workflow |
| --- | --- |
| `smoke` | sign up, create projects, upload a file, invite a Supervisor who must change their password and sees only their project |
| `site` | add a vendor, a purchase bill with 18% GST, a task with progress, a worker's attendance with overtime, then upload and approve a drawing |
| `company` | set an approval rule, approve a payment request and pay it from a bank account, check self-service leave is gone, run and pay payroll and open a payslip |
| `insights` | add an expense, check both dashboards, open a report and download it as Excel |
| `finance` | party ledgers, payments in and out, and transfers to project members |
| `material` | request, receive, use, transfer, bill and return material |

</details>

## Roadmap

Milestones 1–4 cover the foundation, project workflows, company operations, dashboards and reports. See the [development plan](Offsite_Development_Plan.docx) for the full scope.

| Area | Remaining work |
| --- | --- |
| Bill of quantities | BOQ entry, cost-code budgets, running account bills and BOQ reports |
| Production readiness | Hosting, backups, monitoring, security hardening and S3 storage |
| Delivery | Email notifications and server-generated PDFs. Today, notifications appear in the app and users can print to PDF. |

<p align="right"><a href="#offsite">Back to top ↑</a></p>
