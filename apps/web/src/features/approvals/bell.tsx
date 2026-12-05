"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, ClipboardList, IndianRupee, ListChecks, ThumbsDown, ThumbsUp, Wallet } from "lucide-react";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { cn } from "@/lib/utils";
import { useNotifications } from "./api";

const ICONS: Record<string, typeof Bell> = {
  approval_needed: ThumbsUp,
  approval_approved: ThumbsUp,
  approval_rejected: ThumbsDown,
  todo_assigned: ClipboardList,
  task_assigned: ListChecks,
  payslip_ready: IndianRupee,
  payment_paid: Wallet,
};

function timeAgo(iso: string) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

/** Top-bar bell: unread count, latest 50 notifications, mark read on open of an item or all at once. */
export function NotificationBell() {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const { data } = useNotifications();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["notifications", companyId] });
  const markRead = (id: string) => api(`/companies/${companyId}/notifications/${id}/read`, { method: "POST" }).then(refresh);
  const markAll = () => api(`/companies/${companyId}/notifications/read-all`, { method: "POST" }).then(refresh);
  const unread = data?.unread ?? 0;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="relative rounded-md p-2 text-muted hover:bg-surface hover:text-text"
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
      >
        <Bell className="h-[18px] w-[18px]" />
        {unread > 0 && (
          <span className="num absolute right-1 top-1 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-1 w-[min(24rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-line bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <p className="text-sm font-semibold">Notifications</p>
            {unread > 0 && (
              <button onClick={markAll} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
                <CheckCheck className="h-3.5 w-3.5" /> Mark all read
              </button>
            )}
          </div>
          <ul className="max-h-[26rem] overflow-y-auto">
            {!data?.items.length && <li className="px-4 py-10 text-center text-sm text-muted">You’re all caught up.</li>}
            {data?.items.map((n) => {
              const Icon = ICONS[n.type] ?? Bell;
              const body = (
                <div className={cn("flex gap-3 px-4 py-3 hover:bg-surface", !n.read && "bg-brand-50/40")}>
                  <span className={cn("mt-0.5 rounded-md p-1.5", n.read ? "bg-surface text-muted" : "bg-brand-50 text-brand-700")}>
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block text-sm", !n.read && "font-medium")}>{n.title}</span>
                    {n.body && <span className="block truncate text-xs text-muted">{n.body}</span>}
                    <span className="block text-[11px] text-muted">{timeAgo(n.createdAt)}</span>
                  </span>
                  {!n.read && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-brand-600" aria-label="Unread" />}
                </div>
              );
              return (
                <li key={n.id} className="border-b border-line last:border-0">
                  {n.link ? (
                    <Link
                      href={n.link}
                      onClick={() => {
                        setOpen(false);
                        if (!n.read) markRead(n.id);
                      }}
                    >
                      {body}
                    </Link>
                  ) : (
                    <button className="w-full text-left" onClick={() => !n.read && markRead(n.id)}>
                      {body}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
