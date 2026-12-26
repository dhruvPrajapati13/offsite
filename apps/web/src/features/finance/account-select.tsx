"use client";

import { useEffect, useRef } from "react";
import { ACCOUNT_TYPE_LABELS, BANK_MODES } from "@offsite/shared";
import { Select } from "@/components/ui/form";
import { useAccountOptions } from "./api";

/** The account money moved through. A bank transfer or cheque can only go through a bank account, so only those are offered. */
export function AccountSelect({ value, onChange, mode, required, ...rest }: {
  value: string;
  onChange: (id: string) => void;
  /** The payment method picked, if any. */
  mode?: string | null;
  required?: boolean;
  id?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const accounts = useAccountOptions();
  const bank = BANK_MODES.includes(mode ?? "");
  const fits = (a: { type: string }) => !bank || a.type === "bank";
  // An older entry keeps the account it was saved with, until its method is changed.
  const rows = (accounts.data ?? []).filter((a) => fits(a) || a.id === value);
  const lastMode = useRef(mode);
  useEffect(() => {
    if (lastMode.current === mode) return;
    lastMode.current = mode;
    if (value && rows.some((a) => a.id === value && !fits(a))) onChange("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  return (
    <Select {...rest} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{bank && accounts.data && !rows.length ? "Add a bank account in Finance › Accounts" : bank || required ? "Pick an account" : "Not specified"}</option>
      {rows.map((a) => (
        <option key={a.id} value={a.id}>
          {a.type === "cash" ? `${a.name} (${ACCOUNT_TYPE_LABELS.cash})` : a.name}
        </option>
      ))}
    </Select>
  );
}
