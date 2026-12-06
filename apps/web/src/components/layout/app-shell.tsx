"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronsUpDown, KeyRound, LogOut, Menu, Plus, X } from "lucide-react";
import type { MeCompany } from "@offsite/shared";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/misc";
import { NotificationBell } from "@/features/approvals/bell";
import { useApprovalCount } from "@/features/approvals/api";
import { Logo } from "./logo";
import { CreateCompanyDialog } from "./create-company-dialog";
import { Breadcrumbs } from "./breadcrumbs";
import { NAV, allowed } from "./nav";
import { QuickJump } from "./quick-jump";

export function AppShell({ company, children }: { company: MeCompany; children: ReactNode }) {
  const pathname = usePathname();
  // The mobile menu stays open only on the page where it was opened, so navigating closes it.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const mobileOpen = openedOn === pathname;
  const approvals = useApprovalCount();
  const setMobileOpen = (open: boolean) => setOpenedOn(open ? pathname : null);

  return (
    <div className="min-h-screen lg:pl-60">
      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-60 flex-col bg-ink-950 text-ink-300 transition-transform lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex h-16 items-center justify-between px-5">
          <Logo inverted />
          <button className="lg:hidden text-ink-300" onClick={() => setMobileOpen(false)} aria-label="Close menu">
            <X className="h-5 w-5" />
          </button>
        </div>
        <CompanySwitcher company={company} />
        <nav className="flex-1 overflow-y-auto px-3 pt-2 pb-4" aria-label="Main">
          {NAV.map((section, i) => {
            const items = section.items.filter((it) => allowed(company, it.module, it.alsoFor));
            if (!items.length) return null;
            return (
              <div key={i} className={i ? "mt-6" : "mt-2"}>
                {section.group && <p className="mb-2 px-3 text-xs font-medium text-ink-400">{section.group}</p>}
                <div className="space-y-0.5">
                {items.map((it) => {
                  const href = `/c/${company.id}/${it.href}`;
                  const active =
                    pathname.startsWith(href) || (it.href === "projects" && pathname.startsWith(`/c/${company.id}/p/`));
                  return (
                    <Link
                      key={it.href}
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "group relative flex h-9 items-center gap-3 rounded-lg px-3 text-sm transition-colors",
                        active
                          ? "bg-white/[0.07] font-medium text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.05)]"
                          : "text-ink-300 hover:bg-white/[0.04] hover:text-white",
                      )}
                    >
                      {active && <span className="absolute inset-y-2 -left-3 w-[3px] rounded-r-full bg-brand-400" aria-hidden />}
                      <it.icon className={cn("h-4 w-4 shrink-0 transition-colors", active ? "text-brand-300" : "text-ink-400 group-hover:text-ink-200")} strokeWidth={1.75} aria-hidden />
                      <span className="flex-1">{it.label}</span>
                      {it.badge === "approvals" && !!approvals.data?.pending && (
                        <span className="num min-w-5 rounded-md bg-amber-accent/90 px-1.5 text-center text-[11px] font-semibold leading-5 text-ink-950" aria-label={`${approvals.data.pending} waiting`}>
                          {approvals.data.pending}
                        </span>
                      )}
                    </Link>
                  );
                })}
                </div>
              </div>
            );
          })}
        </nav>
        <UserBlock companyId={company.id} />
      </aside>
      {mobileOpen && <div className="fade-enter fixed inset-0 z-30 bg-ink-950/50 lg:hidden" onClick={() => setMobileOpen(false)} />}

      {/* Top bar */}
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-white/85 px-4 backdrop-blur-md lg:px-8">
        <button className="-ml-1 rounded-md p-1 text-muted hover:text-text lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu">
          <Menu className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1">
          <Breadcrumbs companyId={company.id} />
        </div>
        <div className="hidden w-64 sm:block">
          <QuickJump company={company} />
        </div>
        <NotificationBell />
      </header>

      <main key={pathname.split("/").slice(0, 4).join("/")} className="page-enter mx-auto max-w-[1600px] px-4 py-6 lg:px-8 lg:py-8">
        {children}
      </main>
    </div>
  );
}

function CompanySwitcher({ company }: { company: MeCompany }) {
  const { me } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div ref={ref} className="relative px-3">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.03] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.06]"
      >
        <Avatar name={company.name} src={company.logoUrl} size="sm" color="#1b263b" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-white">{company.name}</span>
          <span className="block truncate text-xs text-ink-400">{company.role.name}</span>
        </span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-ink-400" aria-hidden />
      </button>
      {open && (
        <div className="menu-enter absolute left-3 right-3 z-50 mt-1 rounded-xl border border-line bg-white p-1 text-text shadow-pop">
          <p className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted">Your companies</p>
          {me?.companies.map((c) => (
            <button
              key={c.id}
              onClick={() => {
                setOpen(false);
                router.push(`/c/${c.id}/projects`);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-ink-50"
            >
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              {c.id === company.id && <Check className="h-4 w-4 text-brand-600" />}
            </button>
          ))}
          <div className="my-1 border-t border-line" />
          <button
            onClick={() => {
              setOpen(false);
              setCreating(true);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-brand-700 hover:bg-ink-50"
          >
            <Plus className="h-4 w-4" /> New company
          </button>
        </div>
      )}
      <CreateCompanyDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

function UserBlock({ companyId }: { companyId: string }) {
  const { me, logout } = useAuth();
  const router = useRouter();
  if (!me) return null;
  return (
    <div className="border-t border-white/[0.06] p-3">
      <div className="flex items-center gap-2.5 px-1">
        <Avatar name={me.user.name} size="sm" color="#0f766e" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-white">{me.user.name}</p>
          <p className="truncate text-xs text-ink-400">{me.user.email}</p>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1">
        <Link
          href={`/c/${companyId}/account`}
          className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs text-ink-300 transition-colors hover:bg-white/[0.05] hover:text-white"
        >
          <KeyRound className="h-3.5 w-3.5" /> Password
        </Link>
        <button
          onClick={async () => {
            await logout();
            router.replace("/login");
          }}
          className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs text-ink-300 transition-colors hover:bg-white/[0.05] hover:text-white"
        >
          <LogOut className="h-3.5 w-3.5" /> Sign out
        </button>
      </div>
    </div>
  );
}
