/**
 * Read-only check of the records in a database: pnpm db:check
 * Lists stock below zero, repeated document numbers, receipts billed twice, bills and payments settled above their total or
 * for the wrong party, sales that don't match the stock, proformas and payment requests that lost their invoice or payment,
 * and rejected bills or returns that still hold goods. Changes nothing.
 * Exits 1 when it finds something. Checks DATABASE_URL.
 */
import 'dotenv/config';
import pg from 'pg';

const CHECKS: { title: string; help: string; sql: string }[] = [
  {
    title: 'Stock below zero',
    help: 'More was used, returned, sold or transferred than was received. Correct the entries, or receive the missing material.',
    sql: `SELECT c."name" AS company, p."name" AS project, m."name" AS material,
            SUM(CASE WHEN e."type"::text IN ('received','transfer_in') THEN l."quantity" - l."defectQty" ELSE -l."quantity" END)::float8 AS stock
          FROM "MaterialEntryLine" l
          JOIN "MaterialEntry" e ON e."id" = l."entryId" AND e."deletedAt" IS NULL
          JOIN "Project" p ON p."id" = e."projectId" AND p."deletedAt" IS NULL
          JOIN "Company" c ON c."id" = e."companyId"
          JOIN "Material" m ON m."id" = l."materialId"
          GROUP BY 1, 2, 3, p."id", m."id"
          HAVING SUM(CASE WHEN e."type"::text IN ('received','transfer_in') THEN l."quantity" - l."defectQty" ELSE -l."quantity" END) < 0`,
  },
  {
    title: 'Repeated document numbers',
    help: 'Older documents that share a number. New ones can’t; these keep theirs.',
    sql: `SELECT c."name" AS company, d.series, LOWER(d.number) AS number, COUNT(*)::int AS documents FROM (
            SELECT "companyId", 'MR' AS series, "number" FROM "MaterialRequest" WHERE "deletedAt" IS NULL
            UNION ALL
            SELECT "companyId", CASE "type"::text WHEN 'received' THEN 'GRN' WHEN 'transfer_out' THEN 'DC' ELSE 'MRET' END, "number"
            FROM "MaterialEntry" WHERE "deletedAt" IS NULL AND "number" IS NOT NULL AND "type"::text IN ('received','transfer_out','returned')
          ) d JOIN "Company" c ON c."id" = d."companyId"
          GROUP BY 1, 2, 3, d."companyId" HAVING COUNT(*) > 1`,
  },
  {
    title: 'Receipts billed more than once',
    help: 'The same received item is on more than one live bill. Delete the extra bill.',
    sql: `SELECT c."name" AS company, e."number" AS grn, m."name" AS material, COUNT(DISTINCT t."id")::int AS bills, SUM(t."total")::float8 AS billed
          FROM "TransactionItem" i
          JOIN "Transaction" t ON t."id" = i."transactionId" AND t."deletedAt" IS NULL AND t."approvalStatus"::text <> 'rejected'
          JOIN "MaterialEntryLine" l ON l."id" = i."receivedLineId"
          JOIN "MaterialEntry" e ON e."id" = l."entryId"
          JOIN "Material" m ON m."id" = l."materialId"
          JOIN "Company" c ON c."id" = t."companyId"
          GROUP BY 1, 2, 3, l."id" HAVING COUNT(DISTINCT t."id") > 1`,
  },
  {
    title: 'Bills settled above their total',
    help: 'Payments set against a bill add up to more than the bill. Edit a payment so the rest is an advance.',
    sql: `SELECT c."name" AS company, b."date"::date::text AS date, b."reference", b."total"::float8 AS total, SUM(s."amount")::float8 AS settled
          FROM "BillSettlement" s
          JOIN "Transaction" b ON b."id" = s."billId" AND b."deletedAt" IS NULL
          JOIN "Transaction" p ON p."id" = s."paymentId" AND p."deletedAt" IS NULL AND p."approvalStatus"::text <> 'rejected'
          JOIN "Company" c ON c."id" = b."companyId"
          GROUP BY 1, 2, 3, 4, b."id" HAVING SUM(s."amount") > b."total"`,
  },
  {
    title: 'Payments settling more than their amount',
    help: 'The bills set against a payment add up to more than it. Edit the payment, or the bill’s settled amount.',
    sql: `SELECT c."name" AS company, p."number", p."type"::text AS type, b."type"::text AS bills, p."total"::float8 AS total, SUM(s."amount")::float8 AS settles
          FROM "BillSettlement" s
          JOIN "Transaction" p ON p."id" = s."paymentId" AND p."deletedAt" IS NULL
          JOIN "Transaction" b ON b."id" = s."billId" AND b."deletedAt" IS NULL
          JOIN "Company" c ON c."id" = p."companyId"
          GROUP BY 1, 2, 3, 4, 5, p."id" HAVING SUM(s."amount") > p."total"`,
  },
  {
    title: 'Bills settled for the wrong party',
    help: 'A payment settles a bill of someone else. Edit the payment and pick its own bills.',
    sql: `SELECT c."name" AS company, p."number", p."type"::text AS type, b."reference" AS bill, s."amount"::float8 AS amount
          FROM "BillSettlement" s
          JOIN "Transaction" p ON p."id" = s."paymentId" AND p."deletedAt" IS NULL
          JOIN "Transaction" b ON b."id" = s."billId" AND b."deletedAt" IS NULL
          JOIN "Company" c ON c."id" = p."companyId"
          WHERE b."partyId" IS DISTINCT FROM CASE WHEN p."type"::text = 'party_payment' AND b."type"::text = 'sales_invoice' THEN p."chargedToPartyId" ELSE p."partyId" END`,
  },
  {
    title: 'Material sales that don’t match the stock',
    help: 'A sale took a different quantity out of stock than it billed, or none. Delete the sale and enter it again.',
    sql: `SELECT c."name" AS company, t."reference" AS invoice, m."name" AS material, i.qty::float8 AS billed, COALESCE(l.qty, 0)::float8 AS out_of_stock
          FROM (SELECT "transactionId", "materialId", SUM("quantity") AS qty FROM "TransactionItem" WHERE "materialId" IS NOT NULL GROUP BY 1, 2) i
          JOIN "Transaction" t ON t."id" = i."transactionId" AND t."type"::text = 'sales_invoice' AND t."deletedAt" IS NULL AND t."approvalStatus"::text <> 'rejected'
          JOIN "Material" m ON m."id" = i."materialId"
          JOIN "Company" c ON c."id" = t."companyId"
          LEFT JOIN (SELECT e."transactionId", x."materialId", SUM(x."quantity") AS qty FROM "MaterialEntryLine" x JOIN "MaterialEntry" e ON e."id" = x."entryId" AND e."deletedAt" IS NULL AND e."type"::text = 'sold' GROUP BY 1, 2) l
            ON l."transactionId" = i."transactionId" AND l."materialId" = i."materialId"
          WHERE i.qty IS DISTINCT FROM l.qty`,
  },
  {
    title: 'Converted proformas without their invoice',
    help: 'The invoice was deleted. The proforma should be open again.',
    sql: `SELECT c."name" AS company, p."number" FROM "ProformaInvoice" p JOIN "Company" c ON c."id" = p."companyId"
          LEFT JOIN "Transaction" t ON t."id" = p."invoiceId" AND t."deletedAt" IS NULL
          WHERE p."deletedAt" IS NULL AND p."status" = 'converted' AND t."id" IS NULL`,
  },
  {
    title: 'Payment requests marked paid without a payment',
    help: 'The payment was deleted or rejected. The request should go back to approved.',
    sql: `SELECT c."name" AS company, r."purpose", r."amount"::float8 AS amount
          FROM "PaymentRequest" r JOIN "Company" c ON c."id" = r."companyId"
          LEFT JOIN "Transaction" t ON t."id" = r."transactionId" AND t."deletedAt" IS NULL AND t."approvalStatus"::text <> 'rejected'
          WHERE r."deletedAt" IS NULL AND r."status"::text = 'paid' AND t."id" IS NULL`,
  },
  {
    title: 'Rejected bills and returns still holding goods or labour days',
    help: 'Rejected before this was handled. Delete the rejected entry to let go of them.',
    sql: `SELECT c."name" AS company, t."type"::text AS type, t."date"::date::text AS date, t."total"::float8 AS total
          FROM "Transaction" t JOIN "Company" c ON c."id" = t."companyId"
          WHERE t."deletedAt" IS NULL AND t."approvalStatus"::text = 'rejected' AND (
            EXISTS (SELECT 1 FROM "MaterialEntryLine" l WHERE l."billedById" = t."id")
            OR EXISTS (SELECT 1 FROM "MaterialEntry" e WHERE e."transactionId" = t."id" AND e."deletedAt" IS NULL)
            OR EXISTS (SELECT 1 FROM "LabourSettlement" s JOIN "Attendance" a ON a."settlementId" = s."id" WHERE s."transactionId" = t."id"))`,
  },
];

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
let found = 0;
try {
  await client.query('BEGIN READ ONLY');
  for (const c of CHECKS) {
    const { rows } = await client.query(c.sql);
    found += rows.length;
    console.log(`${rows.length ? '✗' : '✓'} ${c.title}: ${rows.length || 'none'}`);
    if (rows.length) {
      console.log(`  ${c.help}`);
      console.table(rows.slice(0, 50));
      if (rows.length > 50) console.log(`  …and ${rows.length - 50} more`);
    }
  }
} finally {
  await client.query('ROLLBACK').catch(() => undefined);
  await client.end();
}
process.exitCode = found ? 1 : 0;
