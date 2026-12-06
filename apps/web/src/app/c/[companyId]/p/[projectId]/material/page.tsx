"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { Spinner } from "@/components/ui/misc";
import { MaterialTab } from "@/features/materials/material-tab";

export default function MaterialPage() {
  const { projectId } = useParams<{ projectId: string }>();
  return (
    <Suspense fallback={<Spinner />}>
      <MaterialTab projectId={projectId} />
    </Suspense>
  );
}
