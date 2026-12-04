"use client";

import { notFound, useParams } from "next/navigation";
import { ComingSoon } from "@/components/common/coming-soon";
import { PROJECT_TABS, UPCOMING_TABS } from "@/features/projects/tabs";

export default function UpcomingProjectTab() {
  const { tab } = useParams<{ tab: string }>();
  const info = UPCOMING_TABS[tab];
  if (!info) notFound();
  const label = PROJECT_TABS.find((t) => t.slug === tab)?.label ?? tab;
  return <ComingSoon embedded title={label} milestone={info.milestone} features={info.features} />;
}
