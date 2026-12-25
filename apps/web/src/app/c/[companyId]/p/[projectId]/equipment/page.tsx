"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { RequirePermission } from "@/components/common/guard";
import { Spinner } from "@/components/ui/misc";
import { EquipmentList } from "@/features/equipment/equipment-list";

export default function ProjectEquipmentPage() {
  const { projectId } = useParams<{ projectId: string }>();
  return <RequirePermission module="equipment"><Suspense fallback={<Spinner />}><EquipmentList projectId={projectId} /></Suspense></RequirePermission>;
}
