"use client";

import { Suspense, useState } from "react";
import { Plus } from "lucide-react";
import { usePermission } from "@/lib/company";
import { RequirePermission } from "@/components/common/guard";
import { Button } from "@/components/ui/button";
import { PageHeader, Spinner } from "@/components/ui/misc";
import { EquipmentFormDrawer } from "@/features/equipment/equipment-form";
import { EquipmentList } from "@/features/equipment/equipment-list";

export default function EquipmentPage() {
  const canCreate = usePermission("equipment", "create");
  const [adding, setAdding] = useState(false);
  return (
    <RequirePermission module="equipment">
      <PageHeader title="Equipment" description="Owned and rented machines, where they are, and what they need" actions={canCreate && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New equipment</Button>} />
      <Suspense fallback={<Spinner />}><EquipmentList /></Suspense>
      {adding && <EquipmentFormDrawer onClose={() => setAdding(false)} />}
    </RequirePermission>
  );
}
