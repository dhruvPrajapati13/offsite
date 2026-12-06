# Material section — design

Source: `demo videos/Onsite Purchase Orders & Materials – Complete Guide …mp4`, modules 1, 4, 5, 7 and 8
(Material request, Receive at site, Stock/transfer/return, Bill & payment, Reports). RFQ & compare, Purchase
order, Warehouse and Procurement are out of scope. Same features and workflow as the video, in Offsite's own
visual style.

## Decisions (user, 2026-12-05)

- Without purchase orders, goods are received against **approved material request lines** or freely.
  A request line is Approved → (optionally) **Ordered** (marked by a manager, with an optional vendor) → part
  received → fully received. "Pending to receive" has two tabs: **Transferred items** and **Request items**.
- **+ Create** menu: Request, Purchased, Received, Used, Material Transfer, Material Wastage, New Material Item.
  Not built: Subcon Issue, Production, Import BOM, Import From BOQ (BOQ is deferred), "Scan a bill with AI".
- Material request approval uses the existing approval rules (new doc type `material_request`). A request
  always starts **Pending**. With a matching rule it follows the rule's levels; with no rule, a member with
  Project → approve (or an Admin) approves or rejects it from the Pending tab.
- The company-wide material library lives on a new top-level **Library** sidebar page.

## Data

- Library: `MaterialCategory` (name) and `Material` (name, category, unit symbol, specs, HSN code).
- `ProjectMaterial`: a material on a project, with its estimated quantity. Created whenever a material is
  estimated, requested or moved on the project, or added with "New Material Item".
- `MaterialRequest` (number `MR-n`, date, notes, files, status pending/approved/rejected) with
  `MaterialRequestLine` (material, quantity, specs, ordered at/vendor).
- `MaterialEntry`: every stock movement document. Types and stock effect:
  received (+), transfer_in (+, minus defective), used (−), wastage (−), transfer_out (−), returned (−).
  Numbers: received `GRN-n`, transfer `DC-n`, return `MRET-n`. Lines carry quantity, defective quantity, rate,
  GST %, discount %, specs, and links to a request line and to the bill that billed them.
- Current stock per project and material = sum(in) − sum(out). Used, wastage, transfer out and return can't
  exceed current stock.
- Money (Transactions tab):
  - **Material purchase** = a `purchase` transaction whose items carry `materialId` (and per-line GST and
    discount). Lines picked from received items mark those lines billed; lines added directly also create a
    `received` entry (the "Purchased" entry adds stock). Total = Σ(qty × rate − line discount) + line GST
    + additional charges − bill discount − deduction ± round-off. Optional paid amount posts a payment out.
  - **Material return** = new transaction type `material_return` (lowers the amount owed to the vendor and the
    project's expense) linked to a `returned` entry.
  - **Material transfer** = new transaction type `material_transfer` on the source project, informational
    (no effect on balances), showing the target project and value.
  - Bills and returns go through the existing transaction approval rules. Transfers don't need approval.
- Payment request can reference a purchase bill (`billId`); raised from the bill's detail.

## Screens

- Library page: categories and materials (create, edit, delete).
- Project → Material tab: search, category filter, "Pending to receive" and "Material requests" icons with
  counts, Excel export, + Create menu; sub-tabs Material List (grouped by category: Unit, Estimated with
  "+ Add"/edit, Received, Current Stock, quick + Received / − Used) and Recent Entries; material detail drawer
  (Remaining on site, Estimated / Stock in / Stock out, All / In / Out entry list).
- Drawers: Request (library picker with "+ New Material"), Material requests (Pending / Approved / Ordered /
  Rejected with MR number, material and category filters; Approve/Reject dialog with comment), Pending to
  receive, Received (GRN), Used (tag task, tag equipment), Wastage, Transfer (to another project; rates, GST,
  charges, reference, E-way bill, vehicle, cost code), Transfer In (defective quantity, cost code), Purchased
  (material purchase bill), New Material Item.
- Transactions tab: "Material purchase" and "Material return" in the add menu; "Unbilled material items" icon
  with count → vendors → received items → purchase bill.
- Reports, new group "Materials & inventory": Material request items, Received & used, Material stock,
  Unbilled items, Material purchase items, Stock movement, Material order planner.

## Permissions

View: Project → view. Entries and requests: Project → edit. Approve requests: Project → approve (or the rule's
approvers). Library: Project → edit. Bills and returns: Finance → create (same as other bills).
