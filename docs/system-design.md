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
  ProformaInvoice |o--o| Transaction : "converted into"
  PaymentRequest |o--o| Transaction : "paid by"
  Equipment ||--o{ EquipmentReading : records
```

- **`Transaction` is the only ledger.** Client bills, purchase bills, subcontract bills, payments, payments from one party to another, expenses, salaries, notes and write-offs are all transactions of different types. Balances, dashboards and reports read this one table, so they can't disagree.
- **`MaterialEntry` is the only stock record.** Stock is never stored. It is always added up from the entries.
- **`BillSettlement`** ties a payment to the bills it pays. What a bill still has due is worked out from these rows, never stored.
- **`ProformaInvoice` and `PaymentRequest`** are not in the ledger. They count nowhere until one is converted into an invoice and the other is paid.
- **`DocumentNumber`** holds every number used for requests, receipts, challans, returns, invoices, proformas, payment requests, BOQs and orders. A number is claimed once per company and series, even when two people save together.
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

## Finance

Money is entered from **+ Transaction**, on a project's Transactions page or in company Finance. Company Finance asks for the project first. An entry can also belong to the office and no project, except for what only a project can have: material, proformas and subcontract bills.

### What each entry does

| Entry | Saved as | Party balance | Company account | Income or cost |
| --- | --- | --- | --- | --- |
| Payment in | `payment_in` | they owe less | money in | |
| Payment out | `payment_out` | we owe less | money out | |
| Party to party | `party_payment` | the payer owes less, and we owe the receiver less | none | |
| Sales invoice | `sales_invoice` | they owe more | | income |
| Material sale | `sales_invoice` with materials, and a `sold` stock entry | they owe more | | income |
| Material purchase, subcontract bill, other expense, equipment expense | `purchase` | we owe more | | cost |
| Material return, debit note | `material_return`, `debit_note` | we owe less | | less cost |
| Credit note | `credit_note` | they owe less | | less income |
| Journal entry | `write_off_payable` or `write_off_receivable` | clears what is left | none | less cost or less income |
| I paid, for something bought | `expense` | lowers the petty cash of whoever paid | money out, unless paid from petty cash | cost |
| I paid, to a party | `payment_out` | we owe them less, and the payer holds less petty cash | none when paid from petty cash | |
| I received | `party_payment` to the person's own party | the payer owes less, and the person holds more petty cash | none | |

- **A bill counts as cost on the day it is booked, and as money out only when it is paid.** An expense of ₹100 with ₹40 paid is ₹100 of cost, ₹40 of money out and ₹60 due.
- **Paid now** on a bill saves a payment of its own that settles the bill, so the account and the bill always agree.
- A `purchase` is named on screen after what it is for: Material purchase, Subcontract bill, Equipment expense or Other expense.
- A bank transfer or cheque needs a bank account. Entries saved before this rule stay as they are until their amount, method or account changes.
- Someone with no staff or worker party of their own has no petty cash. For them, "I received" is a payment into a company account.

### Settling bills

```mermaid
flowchart LR
  A[Payment, note or write-off] -->|settles| B[Bill or invoice]
  B --> C{Anything left?}
  C -->|All| D[Unpaid]
  C -->|Some| E[Partly paid]
  C -->|None| F[Paid]
```

- A payment settles bills when it is entered. Later, **Settled amount → View** on a bill moves the party's payments and notes on or off it. No money moves: what is taken off goes back to being an advance.
- Due = total − settled − retention held. Payments waiting for approval hold their share, so two people can't settle the same amount.
- A payment never settles more than its own amount or more than the bill has due. A party to party payment counts in full on each side: once against the payer's invoices and once against the receiver's bills.
- A debit or credit note goes on one bill, in full. A write-off is undone by deleting it.

### Payment requests

```mermaid
stateDiagram-v2
  [*] --> Awaiting: raised
  Awaiting --> Approved: approved
  Awaiting --> Rejected: rejected
  Approved --> Paid: paid from an account
  Paid --> Approved: its payment is deleted or rejected
  Awaiting --> [*]: withdrawn
  Approved --> [*]: withdrawn
```

- Approval and payment are shown as two separate statuses, because they answer different questions.
- A request is for a bill, an advance on a purchase order, work order or BOQ, a labour advance, petty cash or something else. The document it is raised against must belong to that party and project, and an order must be open and approved.
- Unpaid requests on a bill can't add up to more than it has due.
- Paying one records the payment and settles its bill. If the bill has less due by then, the rest stays with the party as an advance.

### Proforma invoices

```mermaid
stateDiagram-v2
  [*] --> Open: from BOQ items or typed
  Open --> Converted: raise the invoice, once
  Open --> Cancelled: cancelled
  Converted --> Open: its invoice is deleted
  Open --> [*]: deleted
```

An open proforma can be changed. One made from a BOQ is changed there, where its quantities are checked again when it is converted.

### Filters and totals

One set of filters covers the project and company lists: type, party, category, who entered it, method, account, status and dates, plus project in company Finance. **The cards, the rows and the Excel export all follow the filters. The cards count approved entries only.** All three use the same query (`transactionWhere`), so they can't disagree.

### Accounts

An account's balance is its opening balance, plus money in, less money out, with transfers added or taken off. An account can have an overdraft limit; going past it shows a warning but doesn't block the payment.

## Status flows

| Record | Statuses | Notes |
| --- | --- | --- |
| BOQ | Draft → Agreed → (revising) Draft → Agreed | Its last agreed value stands while a revision is drafted |
| Purchase order, work order | Open → Closed, or Cancelled | Can't be cancelled once goods, work or bills exist |
| Material request | Pending → Approved or Rejected | |
| Transaction, order, payroll run | Pending → Approved or Rejected | Approved at once if no rule or control asks for approval |
| Payment request | Pending → Approved → Paid, or Rejected | Deleting or rejecting its payment returns it to Approved |
| Proforma invoice | Open → Converted, or Cancelled | Deleting the invoice it became opens it again |
| Task | Not started, Ongoing, On hold, Needs revision, Cancelled, Completed | "Late" is worked out from the dates, not chosen |
| To-do | Open → Done | |

**When something is rejected**, what it held is released:

| Rejected | Result |
| --- | --- |
| Purchase bill for received goods | The goods stay in stock and the receipt can be billed again |
| Vendor return, material sale | The goods go back into stock |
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
  - **Finance (assigned projects)** is the Supervisor version of this permission. It covers assigned projects with Transactions access, including their party ledgers, requests, account movements, reports and exports. It excludes office entries, company opening balances, bank details, transfers and account management. An explicit All projects assignment covers every project subject to section restrictions.
  - **Payment requests on a project** need only Project finance. The Payment Requests tab on its Transactions page lists all of them for `view`, or the person's own for `create`, with the approval steps. Someone can withdraw their own request until it is paid. Approving and paying still need Finance permissions for the request.
  - **Dashboard** shows company balances and office entries only to people who also have Finance (whole company).
  - **Approvals** lists what is waiting for the person and what they raised. Only an Admin sees every request. An approver without it opens the document from the notification bell and decides there.
- **Admin only:** workflow controls and the activity log.
- **Projects:** a member sees all projects or only those assigned to them. This applies to every list, dashboard and report. Admins can set a member’s visible project tabs in Roles & permissions. The API checks these choices on project routes, including requests made from outside the project page. Unconfigured projects inherit the role. BOQ and project settings share one estimated budget.
- **Nobody can raise their own access.** Only Admins can make someone an Admin or change one. Nobody can change their own role or project access. A role can't be given a permission that the person editing it lacks.
- **Joining:** with mail on, a person added in Settings stays a pending invite, which holds a seat, until they open the mailed link and give a password. If their address already has an account, only that account's password works, so nobody gets in by registering someone else's address first. A link works once, for 7 days, and sending it again stops the old one.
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
| Vehicle and challan required on receipts | On, Off | Off |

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
| Party to party | the payer owes less, we owe the receiver less | |
| Debit note, vendor return, write-off on a bill | we owe less | less cost |
| Expense, salary | | cost |

- A positive party balance means the party owes the company. Opening balances are included in company figures. They belong to no project, so project figures leave them out and say so.
- **GST** is split into CGST and SGST, or charged as IGST when the two GST numbers are from different states. This can be changed on the bill. The 12% and 28% rates are kept for older bills.
- **BOQ rate** = cost × (1 + markup). A cost of ₹10 with 20% markup gives ₹12.
- **Retention** is part of the bill but isn't due until released.
- **Margin** is income less cost, both before GST. Money received includes GST and is labelled so.
- A bill can't be settled for more than is due, or lowered below what is already settled. Notes and write-offs are limited to what is left on the bill. Bad debt applies only to client invoices.

## Stock rules

**Stock** = received + transferred in − used − wasted − transferred out − returned − sold. Defective goods on a transfer aren't counted.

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
| Mail | `MAIL_TRANSPORT=smtp`, checked with `mail:check`. Needed on a live site: without it, sign-up doesn't check addresses and new members get a temporary password. |
| Sign-in attempts | Limited per account in the database, and per address |
| Uploaded files | Images and PDFs are recognised by their content and open in the browser. Every other file is only downloaded, so an uploaded page or script can't run on the site's address. There is no virus scan. |
| API docs | `/docs` is off unless `API_DOCS=true`. Leave it off on a live site. |

## Not covered

Meetings, custom fields, alternate units, reading bills with AI, sending entries to Tally or Zoho, splitting a BOQ item into supply and installation, counting contractor labour without names, and checking that attendance is marked at the site.
