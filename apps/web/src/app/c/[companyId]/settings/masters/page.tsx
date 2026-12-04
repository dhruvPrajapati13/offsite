"use client";

import { MasterList } from "@/features/settings/master-list";

export default function MastersPage() {
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <MasterList
        kind="cost-codes"
        title="Cost codes"
        singular="Cost code"
        description="Every expense is tagged with one, so budget vs actual works"
        fields={[
          { key: "code", label: "Code", required: true, placeholder: "CC-09", width: "w-24" },
          { key: "name", label: "Name", required: true, placeholder: "Waterproofing" },
        ]}
      />
      <MasterList
        kind="units"
        title="Units"
        singular="Unit"
        description="Units of measure for BOQ, tasks and materials"
        fields={[
          { key: "name", label: "Name", required: true, placeholder: "Cubic metre" },
          { key: "symbol", label: "Symbol", required: true, placeholder: "cum", width: "w-24" },
        ]}
      />
    </div>
  );
}
