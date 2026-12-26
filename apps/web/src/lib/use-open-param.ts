"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

/**
 * Which record's drawer is open, kept in step with `?open=<id>` so links from notifications and the
 * approvals inbox open it directly. Closing removes the parameter and keeps the others.
 */
export function useOpenParam(): [string | null, (id: string | null) => void] {
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const linked = search.get("open");
  const [openId, setOpenId] = useState<string | null>(linked);
  const [lastLinked, setLastLinked] = useState(linked);
  if (linked !== lastLinked) {
    // A new link arrived while the page was already showing.
    setLastLinked(linked);
    setOpenId(linked);
  }
  const set = (id: string | null) => {
    setOpenId(id);
    if (id || !linked) return;
    const rest = new URLSearchParams(search);
    rest.delete("open");
    router.replace(rest.size ? `${pathname}?${rest}` : pathname, { scroll: false });
  };
  return [openId, set];
}
