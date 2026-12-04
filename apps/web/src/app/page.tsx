"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { Spinner } from "@/components/ui/misc";

/** Sends people to their first company, or to sign-in. */
export default function Home() {
  const { status, me } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (status === "anonymous") router.replace("/login");
    if (status === "authenticated") {
      const first = me?.companies[0];
      router.replace(first ? `/c/${first.id}/projects` : "/login");
    }
  }, [status, me, router]);
  return <Spinner label="Opening Offsite" />;
}
