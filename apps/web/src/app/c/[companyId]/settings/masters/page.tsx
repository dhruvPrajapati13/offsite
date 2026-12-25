"use client";

import { MasterList } from "@/features/settings/master-list";

export default function MastersPage() {
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <MasterList
        kind="cost-codes"
        title="Cost codes"
        singular="Cost code"
        description="Costs, BOQ items and budgets are tagged with one. A code can sit under another"
        fields={[
          { key: "code", label: "Code", required: true, placeholder: "CC-09", width: "w-24" },
          { key: "name", label: "Name", required: true, placeholder: "Waterproofing" },
          { key: "groupId", label: "Under", pick: true, width: "w-32" },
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
