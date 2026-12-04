"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useCompany } from "@/lib/company";
import { AppShell } from "@/components/layout/app-shell";
import { Spinner } from "@/components/ui/misc";

export default function CompanyLayout({ children }: { children: React.ReactNode }) {
  const { status, me } = useAuth();
  const company = useCompany();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === "anonymous") router.replace("/login");
    else if (status === "authenticated" && !company) router.replace("/");
    else if (company && me?.mustChangePassword && !pathname.endsWith("/account")) {
      router.replace(`/c/${company.id}/account`);
    }
  }, [status, company, me, pathname, router]);

  if (status !== "authenticated" || !company) return <Spinner />;
  return <AppShell company={company}>{children}</AppShell>;
}
