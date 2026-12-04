"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";

export default function SettingsIndex() {
  const { companyId } = useParams<{ companyId: string }>();
  const router = useRouter();
  useEffect(() => router.replace(`/c/${companyId}/settings/company`), [companyId, router]);
  return null;
}
