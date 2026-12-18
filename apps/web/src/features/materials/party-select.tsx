"use client";

import { useState } from "react";
import { partyTypeLabel } from "@offsite/shared";
import { usePermission } from "@/lib/company";
import { SearchSelect } from "@/components/ui/search-select";
import { pickable, useParties } from "@/features/parties/api";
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
  const sorted = pickable(parties.data, value).sort((a, b) => (a.type === "vendor" ? 0 : 1) - (b.type === "vendor" ? 0 : 1) || a.name.localeCompare(b.name));
  return (
    <div className="space-y-1">
      <SearchSelect
        aria-label="Party"
        aria-invalid={!!error}
        value={value}
        placeholder={required ? placeholder : `${placeholder} (optional)`}
        searchPlaceholder="Search parties"
        options={[
          { value: "", label: required ? placeholder : `${placeholder} (optional)` },
          ...sorted.map((p) => ({ value: p.id, label: p.name, hint: p.type !== "vendor" ? partyTypeLabel(p) : undefined })),
          ...(canCreate ? [{ value: "__new", label: "+ Create party…" }] : []),
        ]}
        onChange={(v) => {
          if (v === "__new") setCreating(true);
          else onChange(v);
        }}
      />
      {error && <p className="text-xs text-red-600">{error}</p>}
      <PartyFormDrawer open={creating} onClose={() => setCreating(false)} defaultType="vendor" onSaved={(p) => onChange(p.id)} />
    </div>
  );
}
