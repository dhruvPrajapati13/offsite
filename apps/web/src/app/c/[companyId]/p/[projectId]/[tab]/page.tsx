"use client";

import { notFound, useParams } from "next/navigation";
import { ComingSoon } from "@/components/common/coming-soon";
import { useCompany } from "@/lib/company";
import { projectTabs, UPCOMING_TABS } from "@/features/projects/tabs";

export default function UpcomingProjectTab() {
  const { tab } = useParams<{ tab: string }>();
  const info = UPCOMING_TABS[tab];
  const label = projectTabs(useCompany()?.role.key).find((t) => t.slug === tab)?.label;
  if (!info || !label) notFound();
  return <ComingSoon embedded title={label} milestone={info.milestone} features={info.features} />;
}
