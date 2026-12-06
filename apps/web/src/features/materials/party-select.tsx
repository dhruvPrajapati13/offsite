"use client";

import { useState } from "react";
import { usePermission } from "@/lib/company";
import { Select } from "@/components/ui/form";
import { useParties } from "@/features/parties/api";
import { PartyFormDrawer } from "@/features/parties/party-form";

/** Vendor picker with "+ Create party". Vendors are listed first. */
export function PartySelect({
  value,
  onChange,
  error,
  required,
  placeholder = "Select party",
}: {
  value: string;
  onChange: (id: string) => void;
  error?: string;
  required?: boolean;
  placeholder?: string;
}) {
  const parties = useParties();
  // Creating a party needs Finance "create" (same as the Party tab).
  const canCreate = usePermission("finance", "create");
  const [creating, setCreating] = useState(false);
  const sorted = [...(parties.data ?? [])].sort((a, b) => (a.type === "vendor" ? 0 : 1) - (b.type === "vendor" ? 0 : 1) || a.name.localeCompare(b.name));
  return (
    <div className="space-y-1">
      <Select
        aria-label="Party"
        aria-invalid={!!error}
        value={value}
        onChange={(e) => {
          if (e.target.value === "__new") setCreating(true);
          else onChange(e.target.value);
        }}
      >
        <option value="">{required ? placeholder : `${placeholder} (optional)`}</option>
        {sorted.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.type !== "vendor" ? ` (${p.type.replace("_", " ")})` : ""}
          </option>
        ))}
        {canCreate && <option value="__new">+ Create party…</option>}
      </Select>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <PartyFormDrawer open={creating} onClose={() => setCreating(false)} defaultType="vendor" onSaved={(p) => onChange(p.id)} />
    </div>
  );
}
