# OFFsite validation audit

22 December 2026 · main at 05949de · Windows, Chrome and PostgreSQL

**Highest priority** — Prevent malformed payment input from changing the amount sent for approval. The UI and the API independently accepted both examples below.

## Results

| Layer | Result | Evidence |
|---|---|---|
| Unit | 23 passed across 3 files | Salary, material bill calculations and request context |
| API integration | 128 passed across 9 suites | [Test names](api-passed.txt) |
| Existing Chrome workflows | 4 passed unchanged, 3 passed with temporary test adaptations | See browser coverage below |
| Focused examples | 543 matched expectations, 39 flagged for review across 40 schemas | [Field cases](fields.csv) |
| Generated constraint checks | 1,118 matched expectations, 4 flagged across 471 field paths in 88 exported schemas | [Constraints](constraints.csv) |
| Direct API probes | 20 requests, including positive and negative controls | [HTTP responses](api.json) |

The generated checks exercise individual validators. A field path can refer to a nested value or an array element. Examples and generated checks overlap. Review counts represent input cases and include suggested business rules. They should not be added together as distinct bugs.

## Reproduced findings

Priority reflects suggested triage order. The proposed rules below need product confirmation where the current code permits the input.

| ID | Priority | Steps and actual behavior | Suggested acceptance criterion |
|---|---|---|---|
| F01 | High | Finance → Payment requests → New request. Enter a purpose and type `1,,2` or `0x10`. Chrome sent 12 or 16 respectively. The server returned 201 for each and the requests appeared after reload. Raw API submissions produced the same conversions. [Saved requests](evidence/payments.png) | Reject malformed grouping and non-decimal input before numeric conversion on both layers. Preserve valid Indian and international grouping. |
| F02 | High | Sign up with eight spaces for the password. Registration succeeded in Chrome and through the API. API login succeeded with the same spaces. Change-password validation also accepts an all-space new password at schema level. | Reject newly created all-whitespace passwords. Preserve meaningful spaces in other passwords and avoid locking out existing users. |
| F03 | Medium | Settings → Company. Save phone `abc`, PAN `xyz` and GSTIN `abc` with a valid email. All three remained after reload. [Saved profile](evidence/company.png) | If supplied, validate phone and tax ID formats, with field-specific messages. |
| F04 | Medium | Create a party through the API with phone `+91 123` and GSTIN `XXXXXXXXXXXXXXX`. Both returned in a 201 response. A worker with phone `abc` was also created. | Validate country-specific phone format and GSTIN structure consistently. Verify optional fields remain optional. |
| F05 | Medium | Create a bank account with account number `!!!` and opening balance `1,,2`. API returned 201. Both values also passed separate schema probes. | Validate account characters and amount syntax. Keep leading zeroes in account numbers. |
| F06 | Medium | Create a project through the API with a budget consisting of spaces. The response contained zero. | Interpret whitespace as absent, consistent with an empty optional budget, or reject it. |
| F07 | Low | New project. Leave name blank, set start to 2 March 2026, end to 1 March and budget to -1. Only name and budget errors showed. After correcting those and resubmitting, the end date error appeared. Both submissions were blocked. Reproduced at 1440 and 390 px. [Before](evidence/combined-1440.png) · [After](evidence/project-1440.png) | Show independent errors together on first submit. |
| F08 | Low | Upload a zero-byte text file through the project files API. It returned 201 and size 0. A blocked extension returned 400, and a file over 25 MiB returned 413. | Decide whether empty attachments are useful. If disallowed, reject before saving. |

## Additional behavior to decide

- The payment API accepted `1e10` as 10,000,000,000 and rounded `100.9999` to 101. Decide whether to permit exponent notation and whether to reject excess precision or preview rounding.
- Finance query schemas accepted reversed dates. The reports schema rejected them. The weekly days-off schema accepted duplicate days. These are schema observations only.
- Invalid email blocked the company form. Required errors appeared on login and signup, focus moved to the first invalid signup field, invalid signup did not submit, and errors cleared on correction. [Desktop signup](evidence/signup-1440.png) · [Mobile signup](evidence/signup-390.png)
- The password visibility toggle worked. The project date problem also reproduced on [mobile before correction](evidence/combined-390.png) and [after correction](evidence/project-390.png).

## Coverage and test maintenance

API suites in run order were foundation (18), site (18), finance (33), materials (23), team (5), payroll (12), approvals (5), dashboard (6) and reports (8). Some suites combine multiple modules. The API tests used isolated local PostgreSQL databases. No application source files or checked-in test files were changed.

Four original browser scenarios passed unchanged, covering signup with project permissions and uploads, party ledger payments, approvals through payroll, and dashboard plus Excel downloads. Three original scenarios failed on outdated test assumptions. Temporary copies passed with the following adjustments.

- Finance member payments and materials waited for the project dashboard URL before extracting IDs. The project heading can appear while the URL still shows the projects list.
- Finance, materials and the site workflow selected parties through the visible listbox options. These controls are now searchable comboboxes. The site scenario then verified tax calculations, task progress, attendance and drawing approval.

An initial temporary proxy could not forward the Next.js development WebSocket. Its incomplete browser runs are excluded. The corrected proxy routed the browser to the isolated test API. The two original combined-error assertions failed on the missing date message. Follow-up checks verified the date message after correcting the budget. No validation fixes were applied.

Run `node validation-audit/fields.cjs` and `node validation-audit/constraints.cjs` from the repository root after building the shared package to regenerate the two CSV files. Use the matching built version. Generated checks depend on this version of Zod. The API and browser evidence is a snapshot of this run.

## Local environment and limits

The read-only migration check found three pending migrations in offsite_dev. They were not applied.

- 20261214100000_party_opening_petty_cash
- 20261217100000_others_and_party_roles
- 20261217110000_party_details_and_payment_numbers

The current development database can produce different results from the isolated tests. Full mobile coverage, every create/edit combination, duplicate clicks under slow connections, interrupted uploads, every country-specific phone rule and post-fix regression remain unverified. The passing workflow tests do not establish complete validation coverage.
