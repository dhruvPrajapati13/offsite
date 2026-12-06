# Material Section Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Material section (library, requests with approval, receiving, stock, used/wastage, transfers,
purchase bills, returns, payment requests, reports) to match the Onsite demo video.

**Architecture:** A new Nest area `apps/api/src/materials` over new Prisma models; every stock change is a
`MaterialEntry` with lines, and stock is computed from entries. Money reuses `Transaction` (`purchase` with
material items, plus new `material_return` and `material_transfer` types) and the existing approval engine.
The web gets a Library page, a project Material tab and additions to the Transactions tab, under
`apps/web/src/features/materials`.

**Tech Stack:** NestJS 12 (ESM, Vitest), Prisma 7, Zod 4 in `@offsite/shared`, Next 16 + TanStack Query +
react-hook-form, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-05-material-section-design.md`

## Global Constraints

- Every query is scoped by `member.companyId` and `deletedAt: null`; project routes call `getAccessibleProject`.
- Validation uses Zod schemas exported from `packages/shared/src/materials.ts` via `@Body({ schema })`.
- Quantities `Decimal(14,3)`, money `Decimal(16,2)`, rounding with `round2`.
- GST is CGST + SGST only (half each). No IGST.
- Permissions: view = project.view; requests/entries/library = project.edit; approve = project.approve;
  bills/returns = finance.create (edit/delete = finance.edit/delete).
- Document numbers: `MR-n`, `GRN-n`, `DC-n`, `MRET-n`, next n = highest existing n for that prefix in the
  company + 1; the user may edit the number.
- Don't commit unless the user asks (project rule); the plan's commit steps are checkpoints only.
- Offsite's own look (existing UI kit), Onsite's layout and workflow.

## Review Focus

- Taking more than current stock (used/wastage/transfer/return, including two lines of the same material in one
  entry) is rejected with a field error naming the material and the stock left.
- Receiving more than a request line's remaining quantity is allowed (over-delivery) but a line is "fully
  received" once received ≥ requested; it leaves Pending to receive.
- Billing the same received line twice is impossible (already-billed lines are refused; deleting a bill frees them).
- Deleting a received entry that later movements depend on (stock would go negative) is refused.
- A transfer can be received once only; deleting a transfer out that was already received is refused.

Each of these has a test in the owning task below.

---

### Task 1: Shared schemas and bill maths

**Files:**
- Create: `packages/shared/src/materials.ts` (export from `index.ts`)
- Modify: `packages/shared/src/site.ts` (transaction kinds), `packages/shared/src/approvals.ts`,
  `packages/shared/src/finance.ts` (`billId`), `packages/shared/src/reports.ts` (group `materials`)
- Test: `apps/api/src/materials/bill-math.spec.ts`

**Interfaces (Produces):**
- `MATERIAL_ENTRY_TYPES = ['received','transfer_in','used','wastage','transfer_out','returned']`,
  `STOCK_IN_TYPES`, `STOCK_OUT_TYPES`, `MATERIAL_ENTRY_LABELS`.
- `MATERIAL_REQUEST_STATUSES = ['pending','approved','rejected']`; request tab keys
  `REQUEST_TABS = ['pending','approved','ordered','rejected']`.
- Schemas: `materialCategorySchema {name}`, `materialSchema {name, categoryId?, unit, specs?, hsnCode?}`,
  `estimateSchema {estimatedQty}`, `addProjectMaterialsSchema {materialIds[]}`,
  `materialRequestSchema {number?, date, notes?, lines:[{materialId, quantity, specs?}], attachmentIds}`,
  `requestDecisionSchema {decision:'approve'|'reject', comment?}`, `markOrderedSchema {lineIds[], partyId?}`,
  `receivedSchema {number?, date, partyId?, deliveryChallan?, vehicleNo?, notes?, lines:[{materialId, quantity, specs?, requestLineId?}], attachmentIds}`,
  `usageSchema {type:'used'|'wastage', date, taskId?, equipment?, notes?, lines:[{materialId, quantity}], attachmentIds}`,
  `transferOutSchema {number?, date, toProjectId, requestId?, lines:[{materialId, quantity, rate, gstRate, discount}], charges, reference?, eWayBillNo?, vehicleNo?, costCodeId?, notes?, attachmentIds}`,
  `transferInSchema {date, lines:[{materialId, defectQty}], costCodeId?, notes?, attachmentIds}`,
  `materialBillSchema {date, partyId, reference?(invoice no), receivedLineIds[], lines:[{materialId, quantity, rate, gstRate, discount, specs?, receivedLineId?}], charges, discount, deduction, roundOff, paidAmount, accountId?, paymentMode?, costCodeId?, notes?, attachmentIds}`,
  `materialReturnSchema {number?, date, partyId, lines:[{materialId, quantity, rate}], gstRate, discount, charges, reference?, notes?, attachmentIds}`.
- `computeMaterialBill(b: {lines:{quantity,rate,gstRate?,discount?}[]; gstRate?; charges?; discount?; deduction?; roundOff?}) → {lines:{taxable,tax,amount}[]; subtotal; cgst; sgst; charges; discount; deduction; roundOff; total}`
  — line taxable = round2(q×r×(1−discount%/100)); line tax = round2(taxable×(line gstRate ?? bill gstRate)/100);
  cgst = sgst = round2(Σtax/2); total = round2(subtotal + cgst + sgst + charges − discount − deduction + roundOff).
- `nextDocNumber(prefix: string, existing: string[]): string`.
- `site.ts`: `MATERIAL_TRANSACTION_TYPES = ['material_return','material_transfer']`, included in
  `TransactionKind`, `ALL_TRANSACTION_TYPES`, labels "Material return", "Material transfer out", list query
  enum; `partyBalanceEffect('material_return', t) = +t`; `EXPENSE_CREDIT_TYPES = ['material_return']`.
- `APPROVAL_DOC_TYPES` adds `material_request` (label "Material requests"); not in `AMOUNT_DOC_TYPES`.
- `paymentRequestSchema` adds `billId: optionalId`.
- `REPORT_GROUPS` adds `materials` ("Materials & inventory").

- [ ] **Step 1: Write `bill-math.spec.ts`** asserting the video's numbers:
  400 × 335 at 18 % → subtotal 134000, cgst 12060, sgst 12060, total 158120;
  50 × 335 at 18 % → total 19765; return 10 × 335 no GST → 3350;
  discount 10 % on 100 × 10 → taxable 900; deduction 100 and roundOff −0.4 applied to total;
  `nextDocNumber('MR', ['MR-3','MR-12','X-99'])` = `'MR-13'`, `nextDocNumber('GRN', [])` = `'GRN-1'`.
- [ ] **Step 2: Run** `pnpm --filter api exec vitest run src/materials/bill-math.spec.ts` → FAIL (missing export).
- [ ] **Step 3: Implement** the shared module and edits above; `pnpm --filter @offsite/shared build`.
- [ ] **Step 4: Run** the spec → PASS; `pnpm --filter api exec tsc --noEmit` clean except Task 2 enum gaps.
- [ ] **Step 5: Checkpoint.**

### Task 2: Prisma models and migration

**Files:** Modify `apps/api/prisma/schema.prisma`; migration `material_section` via `pnpm db:migrate`.

**Produces:**
- enums `MaterialEntryType` (as above), `MaterialRequestStatus`; `TransactionType` += `material_return`,
  `material_transfer`; `ApprovalDocType` += `material_request`.
- `MaterialCategory {id, companyId, name, timestamps, deletedAt}`.
- `Material {id, companyId, categoryId?, name, unit, specs?, hsnCode?, createdById?, timestamps, deletedAt}`.
- `ProjectMaterial {projectId, materialId, estimatedQty Decimal(14,3) @default(0), createdAt; @@id([projectId, materialId])}`.
- `MaterialRequest {id, companyId, projectId, number, date @db.Date, notes?, status @default(pending), createdById, decidedById?, decidedAt?, decisionComment?, timestamps, deletedAt, lines}`.
- `MaterialRequestLine {id, requestId, materialId, quantity, specs?, orderedAt?, orderedPartyId?, sort}`.
- `MaterialEntry {id, companyId, projectId, type, number?, date @db.Date, partyId?, taskId?, equipment?, deliveryChallan?, vehicleNo?, eWayBillNo?, reference?, costCodeId?, notes?, toProjectId?, sourceEntryId? (transfer_in → its transfer_out), billId? (bill that created a "Purchased" receipt), transactionId? (transfer/return money entry), charges Decimal @default(0), createdById, timestamps, deletedAt, lines}`.
- `MaterialEntryLine {id, entryId, materialId, quantity, defectQty @default(0), rate?, gstRate @default(0), discount @default(0), amount?, specs?, requestLineId?, billedById? (purchase transaction id), sort}`.
- `TransactionItem` += `materialId uuid?`, `gstRate Decimal(5,2) @default(0)`, `discount Decimal(5,2) @default(0)`,
  `receivedLineId uuid?`; `Transaction` += `extras Json?` ({charges, discount, deduction, roundOff, paidAmount});
  `PaymentRequest` += `billId uuid?`.
- Indexes: `(companyId, projectId, date)` on entries and requests, `(materialId)` on lines,
  `(billedById)` on entry lines.

- [ ] **Step 1:** Edit schema; run `pnpm db:migrate --name material_section` → migration created, client regenerated.
- [ ] **Step 2:** Run `pnpm --filter api exec tsc --noEmit` → no errors; existing `pnpm test` (api unit) passes.
- [ ] **Step 3: Checkpoint.**

### Task 3: Library API

**Files:** Create `apps/api/src/materials/{materials.module.ts, library.controller.ts}`; register in
`app.module.ts`. Test: `apps/api/test/materials.e2e-spec.ts` (one suite for the whole area, `describe` per task).

**Produces routes** (base `companies/:companyId`):
- `GET material-categories`, `POST`, `PATCH :id`, `DELETE :id` (refuse delete when materials use it → 400).
- `GET materials?search&categoryId` → `{id,name,unit,specs,hsnCode,category:{id,name}|null}[]` sorted by
  category then name; `POST`, `PATCH :id`, `DELETE :id` (soft).
- view: project.view; write: project.edit.

- [ ] **Step 1: Tests:** owner creates category "Cement & Concrete", material "PPC Cement" unit "bags" →
  201 and appears in list filtered by search "ppc"; duplicate name in same company → 400 "already in the
  library"; site engineer (project view+edit) can create; a member of another company gets 404.
- [ ] **Step 2: Run** `pnpm --filter api run test:e2e -- materials` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Checkpoint.**

### Task 4: Stock service, project material list and detail

**Files:** Create `apps/api/src/materials/{stock.service.ts, project-materials.controller.ts}`.

**Produces:**
- `StockService.levels(projectId, materialIds?: string[], tx?) → Map<materialId, {received, used, wastage, transferIn, transferOut, returned, stockIn, stockOut, stock}>`
  (received column = received + transferIn net of defect).
- `StockService.assertAvailable(tx, projectId, lines:{materialId, quantity}[], ignoreEntryId?)` → throws 400
  `{errors:[{path:'lines.i.quantity', message:'Only 100 bags in stock'}]}`, summing duplicate materials.
- `StockService.ensureOnProject(tx, projectId, materialIds)` upserts `ProjectMaterial`.
- Routes (base `companies/:companyId/projects/:projectId`):
  - `GET materials?search&categoryId` → `{groups:[{category, items:[{material, estimated, received, stock}]}], counts:{pendingReceive, pendingRequests}}`
  - `POST materials` (`addProjectMaterialsSchema`), `PUT materials/:materialId/estimate`.
  - `GET materials/:materialId` → `{material, estimated, stockIn, stockOut, stock, entries:[{id,type,date,number,party|project|task label, quantity signed}]}`
  - `GET materials/export` → xlsx (exceljs like `transactions/export.ts`).

- [ ] **Step 1: Tests:** add material to project → list shows group with estimated 0/received 0/stock 0; set
  estimate 600 → detail estimated 600; counts start at 0.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5: Checkpoint.**

### Task 5: Material requests and approval

**Files:** Create `apps/api/src/materials/{requests.service.ts, requests.controller.ts}`.

**Produces** (base `…/projects/:projectId/material-requests`):
- `POST` → creates `MR-n`, status pending, ensures materials on project, claims attachments
  (`AttachmentOwner` += `'material_request'`), calls `approvals.submit({docType:'material_request', title:'Material request MR-n', link:…/material?requests=pending})`; status stays pending whatever submit returns.
- `GET ?tab=pending|approved|ordered|rejected&number&materialId&categoryId` → line rows
  `{lineId, requestId, number, date, material{id,name,unit,category}, quantity, received, inStock, status, orderedAt, orderedParty, approvalRequestId|null, canDecide}`.
  approved = approved & not ordered & received = 0; ordered = approved & (ordered or received > 0), with
  `fullyReceived` flag; pending/rejected by request status.
- `GET :requestId` detail with lines, files, approval view (`approvals.latestFor`).
- `POST :requestId/decision` (`requestDecisionSchema`): if an `ApprovalRequest` is pending → delegate to
  `approvals.decide`; else require project.approve or admin, set status and decided fields. Registered
  `onDecided` handler sets status from the engine.
- `POST material-requests/mark-ordered` (`markOrderedSchema`), project.approve.
- `DELETE :requestId` only while pending (creator or project.delete) → cancels approval.

- [ ] **Step 1: Tests:** engineer creates MR with PPC 500 → number `MR-1`, pending tab lists it with inStock 0;
  engineer can't decide (403); owner approves with comment → approved tab; with an approval rule for
  `material_request` (level = Project Manager role) the decision goes through the rule and the rule's approver can
  approve; reject → rejected tab; mark ordered → ordered tab.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5: Checkpoint.**

### Task 6: Entries — received, used, wastage, transfers, recent entries

**Files:** Create `apps/api/src/materials/{entries.service.ts, entries.controller.ts}`.

**Produces** (base `…/projects/:projectId/material-entries`):
- `POST received` (`GRN-n`), `POST usage` (used/wastage; `taskId` must be a task of the project),
  `POST transfer-out` (`DC-n`; target project in company and accessible; creates `material_transfer`
  transaction with total from `computeMaterialBill`, party null, reference DC-n, notes "To <project>"),
  `POST :entryId/transfer-in` (on the target project; once only).
- `GET pending-receive` → `{transfers:[{entryId, number, fromProject, date, lines}], requestItems:[{vendor|null, lines:[{lineId, number, material, remaining}]}]}`.
- `GET ?type&materialId&from&to` recent entries (newest first, 200) with lines and party/task/project labels.
- `GET :entryId`, `DELETE :entryId` (stock check: deleting an in-entry may not make stock negative; billed
  lines or received transfers refuse; deletes linked money transaction).
- All writes check `StockService.assertAvailable` for out types inside the DB transaction.

- [ ] **Step 1: Tests (video flow):** approved MR-1 PPC 500 → pending-receive requestItems remaining 500;
  receive 400 against it (challan DC-7781, vehicle UP16 BT 4412) → list received 400 stock 400, request line in
  ordered tab with received 400, remaining 100; use 300 tagged to a task → stock 100; using 101 → 400 with
  "Only 100 bags in stock"; transfer 50 at 335 + 18 % to second project → stock 50, transaction
  `material_transfer` total 19765; target pending-receive shows it; transfer in with defect 0 → target stock 50;
  second transfer-in → 400; deleting the transfer out → 400; wastage 5 → stock 45.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5: Checkpoint.**

### Task 7: Bills, returns, transaction plumbing, payment request against bill

**Files:** Create `apps/api/src/materials/{bills.service.ts, bills.controller.ts}`. Modify
`transactions/transactions.service.ts` (expose `submitForApproval(tx, member, id, projectId, title, total)`,
`toDto` adds items' materialId/gstRate/discount, `extras`, `isMaterial`), `transactions.controller.ts` and
`finance/company-transactions` (generic PATCH/DELETE refuse material bills and material types: "Manage this
from the Material tab"), `transactions.controller.ts#transactionSummary` (purchases net of returns),
`dashboard/dashboard.service.ts` and `reports/defs/money.ts` expense sums (subtract `EXPENSE_CREDIT_TYPES`),
`finance/payment-requests.controller.ts` (`billId` must be a purchase on the same party).

**Produces** (base `…/projects/:projectId/material-bills`):
- `GET unbilled` → `[{party, count}]`; `GET unbilled/:partyId` → received lines not billed
  `{lineId, date, grn, material, quantity, requestNumber}`.
- `POST` (`materialBillSchema`) → `purchase` transaction with material items and `extras`; marks picked lines
  `billedById`; direct lines create a `received` entry with `billId`; paid amount > 0 creates a `payment_out`
  (preApproved: false) to the same party; submits for approval.
- `POST returns` (`materialReturnSchema`, `MRET-n`) → `returned` entry (stock check) + `material_return`
  transaction.
- `DELETE :transactionId` (bill or return) → frees billed lines, removes the auto received entry if its stock
  allows, soft-deletes the transaction.

- [ ] **Step 1: Tests:** unbilled shows vendor with 1 item after Task 6's receipt; bill it at 335 + 18 % →
  total 158120, party balance −158120, unbilled now empty; billing the same line again → 400; return 10 bags at 335
  → transaction 3350, party balance −154770, project expense lowered by 3350, stock −10; generic PATCH of the
  bill → 400; payment request with billId of that bill → 201; delete bill → line unbilled again.
- [ ] **Step 2–4:** fail → implement → pass; full `pnpm test` (all e2e suites) still passes.
- [ ] **Step 5: Checkpoint.**

### Task 8: Materials & inventory reports

**Files:** Create `apps/api/src/reports/defs/materials.ts` (`MATERIAL_REPORTS`), add to `reports.service.ts`.

**Produces** report keys (group `materials`, needs project.view; filters `dateRange`, `project`, plus `party`
where noted): `material-request-items`, `material-received-used`, `material-stock` (filters `asOf`, project),
`material-unbilled` (party), `material-purchase-items` (party), `material-stock-movement`,
`material-order-planner` (estimated, requested, approved, received, used, stock, to order = max(0, estimated −
received)).

- [ ] **Step 1: Tests:** each key returns 200 with expected columns, and the stock report's PPC row matches the
  Task 6/7 stock.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5: Checkpoint.**

### Task 9: Web — Library page and navigation

**Files:** Create `apps/web/src/features/materials/{api.ts, library.tsx, material-form.tsx}`,
`apps/web/src/app/c/[companyId]/library/page.tsx`. Modify `components/layout/app-shell.tsx` (Operations →
"Library", icon `Library`, module project).

- [ ] Steps: build page (category list with counts + materials table grouped by category, search, add/edit/delete
  drawer); `pnpm --filter web exec tsc --noEmit` and `pnpm --filter web run lint` clean; check in browser.

### Task 10: Web — Material tab, detail, requests

**Files:** Create `features/materials/{material-tab.tsx, create-menu.tsx, material-picker.tsx,
material-detail.tsx, request-form.tsx, requests-drawer.tsx, approve-dialog.tsx}`,
`app/c/[companyId]/p/[projectId]/material/page.tsx`. Modify `features/projects/tabs.ts` (add
`{slug:"material", label:"Material"}` after attendance).

- [ ] Steps: toolbar (search, category, two count icons, export, + Create); Material List / Recent Entries;
  estimated "+ Add"/edit inline; quick + / −; detail drawer; request form with picker (category filter, search,
  "+ New Material"); requests drawer with four tabs, filters, Approve/Reject dialog (uses approval panel when
  rule-driven) and "Mark ordered"; typecheck + lint; browser check.

### Task 11: Web — Receive, usage, wastage, transfers, recent entries

**Files:** Create `features/materials/{pending-receive-drawer.tsx, received-form.tsx, usage-form.tsx,
transfer-form.tsx, transfer-in-form.tsx, recent-entries.tsx, entry-detail.tsx}`.

- [ ] Steps: forms as in the video (stock hint per line, Tag task picker, Tag equipment text, defective qty,
  additional charges, cost code); entry detail with delete; typecheck + lint; browser check.

### Task 12: Web — Transactions tab integration

**Files:** Create `features/materials/{bill-form.tsx, return-form.tsx, unbilled-drawer.tsx}`. Modify
`features/transactions/{add-menu.tsx, transactions-view.tsx, transaction-detail.tsx, api.ts}` and
`features/finance/payment-requests.tsx` (prefill from a bill).

- [ ] Steps: add menu items "Material purchase" / "Material return" (opening the material forms); unbilled icon
  with count; material rows labelled and opened in material-aware detail (edit/delete through material routes);
  "Create payment request" on a bill; typecheck + lint; browser check.

### Task 13: Seed data and Playwright walkthrough

**Files:** Create `apps/api/prisma/seed-materials.ts` (wired into `seed.ts`: categories Blocks & Masonry,
Cement & Concrete, Steel; ~10 materials; estimates and some entries on the seeded project);
`apps/web/e2e/material.spec.ts`.

- [ ] Steps: Playwright follows the video: request → approve → receive 400 → use 300 with task → transfer 50 →
  receive transfer on other project → bill from unbilled → return 10; run `pnpm test:browser -- material` → PASS;
  full `pnpm test` → PASS; update README ("What's in the app", "Adding things" unchanged).
