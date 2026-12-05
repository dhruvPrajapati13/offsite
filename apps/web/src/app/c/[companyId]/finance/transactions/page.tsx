"use client";

import { TransactionsView } from "@/features/transactions/transactions-view";

/** Every transaction in the company: all projects the member can open, plus office entries. */
export default function FinanceTransactionsPage() {
  return <TransactionsView scope={{ company: true }} />;
}
