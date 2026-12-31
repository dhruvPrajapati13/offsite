"use client";

import { useState } from "react";
import { partyTypeLabel, type PartyType } from "@offsite/shared";
import { usePermission } from "@/lib/company";
import { SearchSelect } from "@/components/ui/search-select";
import { pickable, useParties } from "@/features/parties/api";
import { PartyFormDrawer } from "@/features/parties/party-form";

/** Party picker with "+ Create party". Vendors (or `first`) are listed first; with a type, only that type is offered. */
export function PartySelect({
  value,
  onChange,
  error,
  required,
  placeholder = "Select party",
  type,
  first = type ?? "vendor",
  exclude,
  without,
  label = type === "client" ? "Client" : "Party",
}: {
  value: string;
  onChange: (id: string) => void;
  error?: string;
  required?: boolean;
  placeholder?: string;
  type?: PartyType;
  first?: PartyType;
  /** Left out, e.g. the party on the other end. */
  exclude?: string;
  /** Types not offered. */
  without?: readonly PartyType[];
  label?: string;
}) {
  const parties = useParties(type);
  // Creating a party needs Finance "create" (same as the Party tab).
  const canCreate = usePermission("finance", "create");
  const [creating, setCreating] = useState(false);
  const sorted = pickable(parties.data, value).filter((p) => p.id !== exclude && !without?.includes(p.type)).sort((a, b) => (a.type === first ? 0 : 1) - (b.type === first ? 0 : 1) || a.name.localeCompare(b.name));
  return (
    <div className="space-y-1">
      <SearchSelect
        aria-label={label}
        aria-invalid={!!error}
        value={value}
        placeholder={required ? placeholder : `${placeholder} (optional)`}
        searchPlaceholder="Search parties"
        options={[
          { value: "", label: required ? placeholder : `${placeholder} (optional)` },
          ...sorted.map((p) => ({ value: p.id, label: p.name, hint: p.type !== first ? partyTypeLabel(p) : undefined })),
          ...(canCreate ? [{ value: "__new", label: "+ Create party…" }] : []),
        ]}
        onChange={(v) => {
          if (v === "__new") setCreating(true);
          else onChange(v);
        }}
      />
      {error && <p className="text-xs text-red-600">{error}</p>}
      <PartyFormDrawer open={creating} onClose={() => setCreating(false)} defaultType={first} onSaved={(p) => onChange(p.id)} />
    </div>
  );
}
