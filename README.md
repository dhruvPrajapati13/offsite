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

Offsite connects what happens on site with what the office needs to know. A supervisor records progress and deliveries, the office bills the client for work done and pays vendors for what was ordered and received, and a project manager sees the margin. People who work for several companies can switch workspaces with separate roles and project access in each.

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
| `API_DOCS` | `true` shows the endpoints at `/docs`. Off by default; leave it off when hosting |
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

The seed script needs the compiled shared package and generated Prisma client. It compiles the API and briefly runs it on a spare port, because the BOQ, order, equipment and to-do samples are entered through the API. Running it again adds only the parts that are missing. The seed is optional if you want to [create a new company](http://localhost:3000/signup). On subsequent starts, run **`pnpm dev`**. It rebuilds the shared package and regenerates the Prisma client before starting the development servers.

| Web app | API health | OpenAPI |
| --- | --- | --- |
| [Sign in](http://localhost:3000/login) | [Check API and database](http://localhost:4000/health) | [Browse endpoints](http://localhost:4000/docs) (needs `API_DOCS="true"`) |

<details>
<summary><strong>Sending mail (sign-up codes, invitations, password links)</strong></summary>

Mail is off until you set it up. While it is off, sign-up doesn't check the address, and new members get a temporary password that the administrator passes on. **Turn it on before real people use the app.**

To send from a Gmail account, turn on 2-Step Verification, create an [app password](https://myaccount.google.com/apppasswords) and add these to `apps/api/.env`. Write the `@` in the user name as `%40` and leave the spaces out of the app password.

```bash
MAIL_TRANSPORT="smtp"
SMTP_URL="smtp://you%40gmail.com:APP_PASSWORD@smtp.gmail.com:587"
MAIL_FROM="Offsite <you@gmail.com>"
```

Check it with `pnpm --filter api run mail:check you@gmail.com`, then restart the API. Links in mails point to `WEB_ORIGIN`, so other people can open them only when that is an address they can reach. Mail to addresses that can't receive any, such as the demo accounts, isn't sent.

To try the mails without an account, set `MAIL_TRANSPORT="file"`. Each mail is written to `apps/api/var/mail`.

</details>

<details>
<summary><strong>Continue with Google (for administrators)</strong></summary>

The button appears on the sign-in and sign-up pages once the API has a Google client. It is free:

1. Open the [Google Cloud console](https://console.cloud.google.com), create a project, then open **Google Auth Platform** and set it up with the **External** audience.
2. Under **Clients**, create a client of type **Web application**. Add `http://localhost:3000/api/auth/google/callback` to **Authorized redirect URIs**. For a hosted app, add the same path on its `WEB_ORIGIN`.
3. Put the client's ID and secret in `apps/api/.env`, then restart the API:

```bash
GOOGLE_CLIENT_ID="..."
GOOGLE_CLIENT_SECRET="..."
```

If Google shows `redirect_uri_mismatch`, the address in step 2 differs from `WEB_ORIGIN`. Before going live, switch the app to **In production** under **Audience**.

</details>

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

**Start with Green Valley Residency.** Open **Projects → Green Valley Residency → Overview** and switch between Financial and Operational. Open **BOQ** to follow an item from its tasks to a client bill, **Purchase orders** to follow a request to its receipt and bill, and **Tasks → Timeline** for the plan against its baseline. Sign in as the Supervisor to see how the same workspace changes with project access.

## Product tour

| Workspace | What you can do |
| --- | --- |
| **Dashboard** | Filter by period, project or branch. Review cash flow, staffing and approvals. Open **Needs attention** to investigate delayed tasks and budget overruns. |
| **Projects** | Search, filter, pin and export sites. Switch between the illustrated grid and the detailed list. Offsite remembers the view in your browser. |
| **Approvals** | Review requests assigned to you, track your submissions and approve or reject with a comment. The notification bell shows updates. |
| **Library** | Maintain material categories, units, HSN codes and specifications across sites. |
| **Equipment** | Keep a register of owned and rented machines with meter readings, fuel, service dates, expiring papers and cost. |
| **Team Schedule** | Manage shifts, rosters, holidays, staff attendance and leave balances. Export the monthly muster roll. |
| **Finance** | Track project and office transactions, party ledgers, petty cash, bank transfers and payment requests through settlement. |
| **Payroll** | Calculate pay from attendance, recover advances, manage contractor bills and print payslips. Paying a run posts entries to Finance. |
| **Reports** | Search 39 reports across eight groups. View results, export Excel files or use the print layout to save a PDF. Access depends on role. |
| **Settings** | Manage company details, team access, permissions, units, approval rules and workflow controls. Admins can read the activity log. |

<details>
<summary><strong>Inside a project</strong></summary>

- **Design and files** keep drawing versions, review decisions, pinned comments and project documents together.
- **BOQ** holds priced items, agreed versions, milestones and the project budget. Client bills follow the work done, with retention and GST.
- **Tasks** track groups, quantities, links, planned resources, progress photos and reasons for delay. The timeline shows the plan against its baseline, and replanning previews new dates before applying them.
- **To do** lists jobs with an assignee, due time, repeats and an optional task. Private ones are seen only by their creator and assignee.
- **Attendance** records named workers by contractor, including overtime and the wage for each day.
- **Material** follows an estimate through requests, approvals, goods receipts, usage, wastage, site transfers and returns. Usage can be tied to tasks, machines or subcontractors.
- **Purchase orders** turn approved requests into orders, and compare each bill with what was ordered and received.
- **Subcontracts** hold work orders, measured work, bills and retention.
- **Party and Transactions** cover payments, expenses paid now or later, invoices, purchase bills, material sales and payments from one party to another. **Settled amount → View** on a bill moves payments on or off it. Material bills can use unbilled receipts or direct entries. Debit notes, credit notes and journal entries correct a bill.
- **Proforma invoices and Payment requests** have their own tabs on the Transactions page. People with project finance `view` see them all, others the ones they made. The [system design](docs/system-design.md#finance) lists what every entry does to balances, accounts and cost.
- **Overview and Settings** show project progress, costs, team assignments and site information.

</details>

## Development

| Package | Stack | Where to start |
| --- | --- | --- |
| [Web](apps/web) | Next.js 16 App Router, React 19, Tailwind CSS 4, TanStack Query, React Hook Form | [Routes](apps/web/src/app) · [Features](apps/web/src/features) · [Components](apps/web/src/components) |
| [API](apps/api) | NestJS 12, Prisma 7, PostgreSQL, ExcelJS | [Modules](apps/api/src) · [Schema](apps/api/prisma/schema.prisma) · [Migrations](apps/api/prisma/migrations) |
| [Shared](packages/shared/src) | TypeScript, Zod | [Permissions](packages/shared/src/permissions.ts) · [Site rules](packages/shared/src/site.ts) · [Payroll](packages/shared/src/payroll.ts) |

The browser calls `/api/*` on the web origin. [Next.js rewrites](apps/web/next.config.ts) forward those requests to NestJS. The API checks company membership, permissions and project access before querying PostgreSQL through Prisma. The [system design](docs/system-design.md) explains the data model, status flows, permissions, and money and stock rules.

### Commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Prepare shared code and Prisma, then watch the shared package, API and web app. Also opens the main pages once in the background, so they are built before you click |
| `pnpm preview` | Build the finished version and run it on the same ports: no page has to be built when opened. Stop `pnpm dev` first |
| `pnpm --filter web run dev` | Start only the frontend against an existing API after building the shared package |
| `pnpm build` | Build the shared package, API and web app in order |
| `pnpm lint` | Run oxlint for the API and ESLint for the web app |
| `pnpm db:migrate` | Apply development migrations and create a migration for schema changes |
| `pnpm --filter api run db:generate` | Regenerate the Prisma client without running a migration |
| `pnpm db:seed` | Populate the local demo company with sample records for every module |
| `pnpm typecheck` | Type-check every package |
| `pnpm db:check` | List records that don't add up: negative stock, repeated numbers, over-settled bills. Reads only |
| `pnpm db:backup` | Back up the development database to `apps/api/backups`. `pnpm --filter api run db:restore-check` proves the newest backup restores |
| `pnpm db:studio` | Open Prisma Studio on the development database |

<details>
<summary><strong>Sessions, permissions and company boundaries</strong></summary>

- The browser keeps the access token in memory. A rotating refresh token lives in an HTTP-only cookie and the server stores its hash. Reuse of a revoked refresh token ends the user's sessions.
- With mail set up (`MAIL_TRANSPORT`), a new company is created only after the 6-digit code mailed to its owner is entered. New members are mailed their login ID and a temporary password, which works for 7 days. They join when they first sign in with it and must then choose their own. Someone who already has an account is mailed no password and joins with their own. People who forget their password get a link that works once.
- Administrators can sign in with Google when it is set up. A new owner then needs only a company name; an existing administrator gives their password once to connect Google. Other roles use email and password.
- Without mail, sign-up doesn't check the address. New members join at once with a temporary password that the administrator sees once, and must change it on first sign-in.
- Each write request runs in one database transaction, so a save, its postings and its audit entry are kept or undone together. An `Idempotency-Key` header makes a repeated save return the first result, and `If-Match` refuses an edit made on an old version (409).
- For `/companies/:companyId/...`, [AuthGuard](apps/api/src/common/guards.ts) loads the caller's active membership and checks `@RequireAdmin` or `@RequirePermission`. Missing membership returns a 404.
- The company Dashboard, Approvals inbox and Finance section open only for admins until an admin ticks them for a role in Settings › Roles & permissions (`dashboard`, `approvalInbox`, `companyFinance`). Members can still act on individual documents within their permissions and view reports for projects they can access. Supervisors cannot open BOQ unless it is ticked for them.
- In **Settings › Roles & permissions › Project access**, admins can select a team member and a project, assign the project, and choose which tabs they can open. Each project inherits the role until the admin saves a custom selection. Actions still follow the role. Members who can only create transactions continue to see their own entries. Company-wide permissions are separate.
- Roles grant `view`, `create`, `edit`, `delete` and `approve` per module. Admins have full access. A member may see all projects or only assigned ones. `projectAccessWhere` scopes project data, dashboards and reports.
- The frontend uses `usePermission` to show available actions. The API enforces access and records changes, with old and new values, in `AuditLog`. Admins read them in Settings › Activity log and in the History panel of a document.

</details>

<details>
<summary><strong>Approvals, files and reporting</strong></summary>

- The [approval engine](apps/api/src/approvals) handles transactions, payment requests, leave, payroll runs, material requests, purchase orders and work orders. It matches an active rule by document type and amount, preferring the highest applicable minimum.
- A role or named person approves each level in sequence. Payment requests and office entries that require approval go to admins and to roles with `companyFinance` approve. A rule can allow a later level to skip ahead. An admin can complete the request at any level. Only admins can approve their own requests.
- Without a matching rule, most documents receive automatic approval. Material requests stay pending for someone with project approval permission. The notification bell polls for decisions, assignments and payments.
- `StorageService` stores uploads under `UPLOAD_DIR` or in an S3-compatible bucket (`STORAGE_DRIVER`; `pnpm --filter api run storage:copy` moves existing files) and serves them through short-lived signed links. Forms upload attachments first, then submit their IDs with the record.
- The [chart components](apps/web/src/components/charts) include keyboard tooltips and a table view. ExcelJS generates spreadsheets on the server. Reports and payslips use browser print layouts for PDFs.

</details>

<details>
<summary><strong>Business rules for costs, progress, stock and pay</strong></summary>

The [shared package](packages/shared/src) supplies calculations to form previews and the API.

**Transactions and balances**

- Only approved, undeleted transactions count towards balances, dashboards and reports. Finance viewers see all transactions within their scope. Members with create-only access see their own entries.
- The cards, the rows and the Excel export of a transactions list follow the same filters. A bill is cost when it is booked and money out only when it is paid.
- `computeTransactionTotals` splits GST evenly into CGST and SGST and rounds to paise. Between two states it charges IGST, worked out from the two GST numbers unless the bill says otherwise.
- **Party balance** = sales invoices + payments out − payments in − purchase bills, adjusted by returns, notes and write-offs. A party to party payment lowers what the payer owes and what the receiver is owed. Positive means the party owes the company. Negative means the company owes the party, including advances received before invoicing.

**Site progress and materials**

- Progress is the duration-weighted average of leaf tasks, leaving out cancelled ones. A task that isn't completed is late after its end date. Reaching 100% offers to complete a task but doesn't do it.
- Receipts and inbound transfers increase stock, excluding defective inbound quantities. Usage, wastage, transfers out, vendor returns and sales reduce stock. Outbound quantities cannot exceed available stock.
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
> **`pnpm test` empties the database named by `DATABASE_URL_TEST`.** Never point it at a database you want to keep.

| Command | Coverage |
| --- | --- |
| `pnpm --filter api run test` | API unit tests only |
| `pnpm test` | API unit tests followed by [end-to-end suites](apps/api/test) against PostgreSQL |
| `pnpm test:browser` | [Playwright scenarios](apps/web/e2e) in Chromium |

For browser tests, install Chromium once with `pnpm --filter web exec playwright install chromium`. The command builds both apps into their own folders and serves them on ports 3100 and 4100 with an empty test database, so running development servers and their data are left alone.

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
| `access` | Dashboard, Approvals and Finance stay closed until ticked for a role, each action on its own, project limits, and who can hand them out |
| `finance` | account balances and transfers, office entries, pending entries excluded from totals, payment request → approval → payment |
| `finance-rules` | one filter set for list, cards and export, retention held back, bank accounts for transfers and cheques, requests within what a bill has due |
| `finance-workflows` | expenses paid later, party to party, settling a bill afterwards, material sales and stock, proformas, request kinds, account details |
| `team` | holidays and week-offs, roster, bulk marking and crew punch, leave types and balances, no self-service routes |
| `payroll` | pay from attendance (monthly and daily staff), PF/ESI rules, TDS and adjustments, approval and payment split by project, advance recovery, payslip access, labour contractor bills |
| `dashboard` | KPIs, permission-gated blocks, project scoping, progress over time, project costs |
| `reports` | catalogue by role, sales/GST, expenses by project, ageing buckets, statements, attendance and salary registers, Excel export, isolation |
| `materials` | material library, requests and approvals, receipts, balances, stock movements and billing |
| `integrity`, `auth-security`, `audit` | saves at the same time, rejected documents, privilege limits, sign-in limits, old and new values in the audit log, stale and repeated saves |
| `invitations` | sign-up codes, their expiry and limits, invitations accepted by new and existing accounts, links used once, seats, and who may manage them |
| `boq`, `billing` | BOQ versions and import, work done, RA and milestone bills, IGST, retention, and dashboard figures against the ledger |
| `purchasing`, `subcontracts`, `controls`, `equipment` | orders to payment, limits and their approval, corrections, readings, fuel and machine cost |
| `planning`, `todo` | statuses, links and loops, baselines, replanning, delays, private and repeating to-dos |

Each browser scenario signs up a fresh company.

| Browser suite | Workflow |
| --- | --- |
| `smoke` | sign up, create projects, upload a file, invite a Supervisor who must change their password and sees only their project |
| `access` | tick sections for Supervisors in Settings, then open each one as a Supervisor |
| `site` | add a vendor, a purchase bill with 18% GST, a task with progress, a worker's attendance with overtime, then upload and approve a drawing |
| `payment-requests` | a Supervisor raises and withdraws requests on the project, the admin approves and pays there, and the bell opens the paid one |
| `company` | set an approval rule, approve a payment request and pay it from a bank account, check self-service leave is gone, run and pay payroll and open a payslip |
| `insights` | add an expense, check both dashboards, open a report and download it as Excel |
| `finance` | party ledgers, payments in and out, and transfers to project members |
| `finance-workflows` | the + Transaction menu: expenses, party to party, material sale, proforma, subcontract bill and journal entry, then settlements, filters, requests against a bill or order, and account limits |
| `material` | request, receive, use, transfer, bill and return material |
| `boq` | price and agree a BOQ, record work, bill the client and receive the payment |
| `orders` | request to order, receipt, bill and payment, and a subcontract from work order to bill |
| `planning` | statuses, baseline, replanning, timeline and to-dos |
| `safety` | stale edits, history and the activity log |

</details>

## Roadmap

| Area | Remaining work |
| --- | --- |
| Going live | Choose a host, then set up its file bucket, SMTP account and error monitoring. The code for files, mail and backups is ready. |
| Delivery | PDFs made on the server. Today, people print or save a PDF from the browser. |
| Later modules | Meetings, custom fields, alternate units and sale of material |

<p align="right"><a href="#offsite">Back to top ↑</a></p>
