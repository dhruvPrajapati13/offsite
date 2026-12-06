"use client";

import { RequirePermission } from "@/components/common/guard";
import { MaterialLibrary } from "@/features/materials/library";

export default function LibraryPage() {
  return (
    <RequirePermission module="project">
      <MaterialLibrary />
    </RequirePermission>
  );
}
