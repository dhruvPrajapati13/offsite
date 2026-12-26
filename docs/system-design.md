# Offsite system design

How Offsite is built and the rules it follows. For setup and commands, see the [README](../README.md).

Offsite is modelled on the Onsite construction app. Where Onsite's own behaviour isn't known, the rule below is Offsite's choice.

- [Architecture](#architecture)
- [How a request is handled](#how-a-request-is-handled)
- [Data model](#data-model)
- [The two main flows](#the-two-main-flows)
- [Status flows](#status-flows)
- [Permissions](#permissions)
- [Approvals and workflow controls](#approvals-and-workflow-controls)
- [Money rules](#money-rules)
- [Stock rules](#stock-rules)
- [Progress and planning rules](#progress-and-planning-rules)
- [Hosting](#hosting)
- [Not covered](#not-covered)

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|pages| W[Web app<br>Next.js]
  B -->|/api/*| W
  W -->|proxy| A[API<br>NestJS]
  A --> D[(PostgreSQL)]
  A --> F[(Files<br>disk or S3)]
  A --> M[Mail<br>SMTP]
```

One web app, one API and one database. There are no separate services or background workers.

| Package | Holds |
| --- | --- |
| [`packages/shared`](../packages/shared/src) | Validation schemas, permissions and every calculation used by both sides, such as bill totals, wages and task schedules. A form preview and the saved record come from the same code. |
| [`apps/api`](../apps/api/src) | One folder per module: access checks, locking, saving and reports |
| [`apps/web`](../apps/web/src) | Pages in `app`, module code in `features`, shared parts in `components` |

## How a request is handled

A request that changes something goes through these steps in order:

1. **Who is asking.** The token is checked, then the person's active membership of the company in the URL. Someone who isn't a member gets a 404, so company ids reveal nothing.
2. **May they do it.** The route's module and action are checked against their role, and the project against their project access.
3. **One database transaction** is opened for the whole request. The record, its postings, its approval, notifications and audit entry are all saved, or none are.
4. **Lock, then check.** Anything that depends on a running total takes a lock first, so two people saving at once can't both use the last of it.
5. **Save**, and commit.

Three guards protect against repeated and conflicting saves:

| Problem | Guard |
| --- | --- |
| A save is sent twice (double click, lost connection) | The form sends an `Idempotency-Key`. The repeat gets the first result. |
| Two people edit the same record | The form sends the version it loaded in `If-Match`. An edit of an old version is refused with a 409 and the message to reload. |
| Two people use the same stock, order or number | Locks. To avoid two requests waiting on each other, they are always taken in this order: labour attendance, stock, orders, document numbers, transaction rows. |

"Today" is always the date in `Asia/Kolkata` (or `TIME_ZONE`), wherever the server runs.

## Data model

Everything belongs to a company. The full schema is in [`schema.prisma`](../apps/api/prisma/schema.prisma).

```mermaid
erDiagram
  Company ||--o{ Project : has
  Company ||--o{ Party : "client, vendor, subcontractor"
  Project ||--o{ Boq : has
  Boq ||--o{ BoqItem : lists
  BoqItem }o--o{ Task : "allocated to"
  Project ||--o{ Task : plans
  Task }o--o{ Task : "waits for"
  Project ||--o{ MaterialRequest : raises
  MaterialRequest ||--o{ PurchaseOrder : "ordered on"
  PurchaseOrder ||--o{ MaterialEntry : "received as"
  Project ||--o{ WorkOrder : gives
  WorkOrder ||--o{ WorkMeasurement : measures
  Transaction }o--|| Party : with
  Boq ||--o{ Transaction : "billed by"
  WorkOrder ||--o{ Transaction : "billed by"
  MaterialEntry ||--o| Transaction : "billed by"
  Transaction ||--o{ BillSettlement : "settled by"
  Equipment ||--o{ EquipmentReading : records
```

- **`Transaction` is the only ledger.** Client bills, purchase bills, subcontract bills, payments, expenses, salaries, notes and write-offs are all transactions of different types. Balances, dashboards and reports read this one table, so they can't disagree.
- **`MaterialEntry` is the only stock record.** Stock is never stored. It is always added up from the entries.
- **`BillSettlement`** ties a payment to the bills it pays.
- **`DocumentNumber`** holds every number used for requests, receipts, challans, returns, invoices, proformas, BOQs and orders. A number is claimed once per company and series, even when two people save together.
- **Deleting** a transaction, task or material entry hides it. It stops counting but stays in the database.

## The two main flows

### From BOQ to money received

```mermaid
flowchart LR
  A[Draft BOQ] --> B[Agreed with client]
  B --> C[Tasks linked to items]
  C --> D[Work done<br>from task progress or measurement]
  D --> E[RA or milestone bill]
  E --> F[Client payment settles the bill]
```

- Items are typed in or imported from Excel, with a preview of errors before anything is saved.
- An agreed BOQ is locked. A change needs a revision, which keeps a copy of the version before it. A quantity can't go below what is already billed.
- Work done on an item comes from its linked tasks. An item with no task is measured directly. It can't have both.
- An RA (running account) bill shows the previous, current and cumulative quantity. By default it can't go beyond the work done.
- A proforma invoice affects no balance until it is converted.

### From request to payment

```mermaid
flowchart LR
  A[Material request] --> B[Approved]
  B --> C[Purchase order]
  C --> D[Goods received GRN]
  D --> E[Purchase bill]
  E --> F[Payment settles the bill]
```

- Orders can't add up to more than the quantity requested.
- Goods are received against an approved, open order of the same vendor. Extra goods are kept and shown as extra, because they are physically there.
- A bill is compared with the quantity and rate ordered and the quantity received.

Subcontracts work the same way: a work order, then measured work, then a bill with retention, then payment.

## Status flows

| Record | Statuses | Notes |
| --- | --- | --- |
| BOQ | Draft → Agreed → (revising) Draft → Agreed | Its last agreed value stands while a revision is drafted |
| Purchase order, work order | Open → Closed, or Cancelled | Can't be cancelled once goods, work or bills exist |
| Material request | Pending → Approved or Rejected | |
| Transaction, order, payroll run | Pending → Approved or Rejected | Approved at once if no rule or control asks for approval |
| Payment request | Pending → Approved → Paid, or Rejected | Deleting or rejecting its payment returns it to Approved |
| Task | Not started, Ongoing, On hold, Needs revision, Cancelled, Completed | "Late" is worked out from the dates, not chosen |
| To-do | Open → Done | |

**When something is rejected**, what it held is released:

| Rejected | Result |
| --- | --- |
| Purchase bill for received goods | The goods stay in stock and the receipt can be billed again |
| Vendor return | The goods go back into stock |
| Client or subcontract bill | The quantities can be billed again |
| Labour contractor bill | Its attendance days can be billed again |
| Payment | The bills it settled are due again |

## Permissions

A role gives `view`, `create`, `edit`, `delete` and `approve` per module. The defaults below can be changed in Settings, except for the Admin.

| Module | Project Manager | Supervisor | Accountant | HR |
| --- | --- | --- | --- | --- |
| Project (tasks, to-dos, material, drawings) | view, create, edit, approve | view, edit | view | none |
| Project finance | view, create | create (own entries) | view, create, edit, approve | none |
| BOQ and client billing | view, create, edit, approve | none | view | none |
| Purchase orders | view, create, edit | view, without rates | view, create, edit | none |
| Subcontracts | view, create, edit | view, without rates | view, create, edit | none |
| Equipment | view, create, edit | view, edit | view | none |
| Team schedule | view, create, edit | view, create | none | all |
| Payroll | none | none | view, create, edit | view, create, edit |
| Reports | view | none | view | view |

- **Closed until an Admin ticks them:** the company Dashboard, the Approvals inbox and Finance (whole company). No built-in role except Admin has them at first. Each is a module of its own in Settings › Roles & permissions, and Project finance alone opens none of them.
  - **Finance (whole company)** shows account balances, statements and party ledgers for the whole company. Its lists of transactions and payment requests cover office entries and the projects the person can open. Any tick here includes `view`, and the same action on Project finance. `approve` decides payment requests and office entries raised by others, and `edit` pays approved requests.
  - **Payment requests on a project** need only Project finance. The Payment Requests tab on its Transactions page lists all of them for `view`, or the person's own for `create`, with the approval steps. Someone can withdraw their own request until it is paid. Approving and paying still need Finance (whole company).
  - **Dashboard** shows company balances and office entries only to people who also have Finance (whole company).
  - **Approvals** lists what is waiting for the person and what they raised. Only an Admin sees every request. An approver without it opens the document from the notification bell and decides there.
- **Admin only:** workflow controls and the activity log.
- **Projects:** a member sees all projects or only those assigned to them. This applies to every list, dashboard and report.
- **Nobody can raise their own access.** Only Admins can make someone an Admin or change one. Nobody can change their own role or project access. A role can't be given a permission that the person editing it lacks.
- **Private to-dos** are seen only by their creator and assignee, not by Admins either. Their text stays out of the activity log.
- **Aadhaar, PAN, bank and password fields** are masked in the audit log.

## Approvals and workflow controls

An **approval rule** names a document type, an amount range and the levels that approve it. If several rules fit, the one with the highest minimum amount applies. With no matching rule the document is approved at once, except a material request, which waits for someone who may approve on projects. An Admin can complete any request. Others can't approve what they raised.

**Workflow controls** in Settings decide what happens when an entry goes past a limit:

| Control | Choices | Default |
| --- | --- | --- |
| Requests above the estimate | Allow, Needs approval, Block | Allow |
| Bills above the order or receipt | Allow, Needs approval, Block | Needs approval |
| Bills above the work done | Allow, Needs approval, Block | Block |
| Progress above the plan | Allow, Block | Allow |
| Days an entry may be backdated (Admins are exempt) | Number of days | No limit |
| Cost code required, vehicle and challan required on receipts | On, Off | Off |

If "Needs approval" applies and no rule matches, the request goes to an Admin with the reason shown. Payment requests and office entries always go to Admins and to roles that may approve in Finance (whole company).

## Money rules

Only approved entries that aren't deleted count.

| Type | Party balance | Income or cost |
| --- | --- | --- |
| Sales invoice | they owe more | income |
| Payment in | they owe less | |
| Credit note, write-off on an invoice | they owe less | less income |
| Purchase bill | we owe more | cost |
| Payment out | we owe less | |
| Debit note, vendor return, write-off on a bill | we owe less | less cost |
| Expense, salary | | cost |

- A positive party balance means the party owes the company. Opening balances are included in company figures. They belong to no project, so project figures leave them out and say so.
- **GST** is split into CGST and SGST, or charged as IGST when the two GST numbers are from different states. This can be changed on the bill. The 12% and 28% rates are kept for older bills.
- **BOQ rate** = cost × (1 + markup). A cost of ₹10 with 20% markup gives ₹12.
- **Retention** is part of the bill but isn't due until released.
- **Margin** is income less cost, both before GST. Money received includes GST and is labelled so.
- A bill can't be settled for more than is due, or lowered below what is already settled. Notes and write-offs are limited to what is left on the bill. Bad debt applies only to client invoices.

## Stock rules

**Stock** = received + transferred in − used − wasted − transferred out − returned. Defective goods on a transfer aren't counted.

- Goods count when they arrive, whether or not the bill is approved.
- Nothing can be taken out beyond what is in stock, to 3 decimals. An entry can't be deleted if the goods have been used since.
- Fuel is issued to a machine from stock, which gives its mileage and cost.
- Material issued to a subcontractor is recorded against the work order.

## Progress and planning rules

- **Project progress** is the average of the lowest-level tasks, weighted by duration. Cancelled tasks are left out.
- Tasks nest up to five levels. A parent's dates and progress come from its sub-tasks.
- **Links** are finish-to-start or start-to-start, with an offset in days. A link that would form a loop is refused.
- Reaching 100% offers to complete the task but doesn't do it. A task can't be completed while planned quantity is left.
- **Replanning** can save a baseline, use actual dates and move later tasks. It skips weekly days off and holidays, never moves work that has started, and shows the new dates before applying them. If the plan changed since the preview, it is refused.
- **Days behind the baseline** are measured against the primary baseline.
- **Repeating to-dos** are created when someone opens the list. After a gap, only the latest one is created.

## Hosting

Each setting is explained in [`.env.example`](../apps/api/.env.example).

| Need | How |
| --- | --- |
| Files | `STORAGE_DRIVER=s3` for any S3-compatible bucket. Needed with more than one server. `storage:copy` moves existing files. |
| Backups | `pnpm db:backup`, and `db:restore-check` to prove the newest one restores |
| Changes to the database | `db:migrate-check` tries new migrations on a copy first, then `db:deploy` |
| Data checks | `pnpm db:check` lists records that don't add up. It changes nothing. |
| Mail | `MAIL_TRANSPORT=smtp`. Without it, new members get a temporary password. |
| Sign-in attempts | Limited per account in the database, and per address |

## Not covered

Meetings, custom fields, alternate units, sale of material, payments from one party to another, reading bills with AI, splitting a BOQ item into supply and installation, counting contractor labour without names, and checking that attendance is marked at the site.
