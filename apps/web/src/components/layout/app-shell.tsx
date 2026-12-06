"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Building2,
  CalendarDays,
  Check,
  ChevronsUpDown,
  FileBarChart2,
  IndianRupee,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Settings,
  Stamp,
  UserRound,
  Wallet,
  X,
  Library,
} from "lucide-react";
import { can, type MeCompany, type ModuleKey } from "@offsite/shared";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/misc";
import { NotificationBell } from "@/features/approvals/bell";
import { useApprovalCount } from "@/features/approvals/api";
import { Logo } from "./logo";
import { CreateCompanyDialog } from "./create-company-dialog";

/** module null: everyone sees it (own work and approvals). */
const NAV: { group?: string; items: { label: string; href: string; icon: typeof Building2; module: ModuleKey | null; badge?: "approvals"; alsoFor?: "create" }[] }[] = [
  {
    items: [
      { label: "Dashboard", href: "dashboard", icon: LayoutDashboard, module: "dashboard" },
      { label: "My work", href: "me", icon: UserRound, module: null },
      { label: "Approvals", href: "approvals", icon: Stamp, module: null, badge: "approvals" },
      { label: "Reports", href: "reports", icon: FileBarChart2, module: "reports" },
    ],
  },
  {
    group: "Operations",
    items: [
      { label: "Projects", href: "projects", icon: Building2, module: "project" },
      { label: "Team Schedule", href: "team-schedule", icon: CalendarDays, module: "teamSchedule" },
      { label: "Library", href: "library", icon: Library, module: "project" },
    ],
  },
  {
    group: "Money",
    items: [
      // Site engineers can only add entries and payment requests, which also live under Finance.
      { label: "Finance", href: "finance", icon: Wallet, module: "finance", alsoFor: "create" },
      { label: "Payroll", href: "payroll", icon: IndianRupee, module: "payroll" },
    ],
  },
  { group: "Admin", items: [{ label: "Settings", href: "settings", icon: Settings, module: "settings" }] },
];

const allowed = (c: MeCompany, m: ModuleKey | null, alsoFor?: "create") =>
  m === null || c.role.isAdmin || can(c.role.permissions, m, "view") || (!!alsoFor && can(c.role.permissions, m, alsoFor));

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
        <div className="flex h-14 items-center justify-between px-4">
          <Logo inverted />
          <button className="lg:hidden text-ink-300" onClick={() => setMobileOpen(false)} aria-label="Close menu">
            <X className="h-5 w-5" />
          </button>
        </div>
        <CompanySwitcher company={company} />
        <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Main">
          {NAV.map((section, i) => {
            const items = section.items.filter((it) => allowed(company, it.module, it.alsoFor));
            if (!items.length) return null;
            return (
              <div key={i} className="mt-4">
                {section.group && <p className="mb-1 px-3 text-[11px] font-medium text-ink-300/60">{section.group}</p>}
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
                        "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                        active ? "bg-ink-800 text-white" : "hover:bg-ink-900 hover:text-white",
                      )}
                    >
                      <it.icon className={cn("h-4 w-4", active && "text-brand-200")} aria-hidden />
                      <span className="flex-1">{it.label}</span>
                      {it.badge === "approvals" && !!approvals.data?.pending && (
                        <span className="num rounded-full bg-amber-accent px-1.5 text-[11px] font-semibold leading-5 text-ink-950" aria-label={`${approvals.data.pending} waiting`}>
                          {approvals.data.pending}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>
        <UserBlock companyId={company.id} />
      </aside>
      {mobileOpen && <div className="fixed inset-0 z-30 bg-ink-950/50 lg:hidden" onClick={() => setMobileOpen(false)} />}

      {/* Top bar */}
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-white/90 px-4 backdrop-blur lg:px-8">
        <button className="lg:hidden text-muted" onClick={() => setMobileOpen(true)} aria-label="Open menu">
          <Menu className="h-5 w-5" />
        </button>
        <div className="flex-1" />
        <NotificationBell />
      </header>

      <main className="px-4 py-6 lg:px-8">{children}</main>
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
        className="flex w-full items-center gap-2.5 rounded-lg border border-ink-800 bg-ink-900 px-2.5 py-2 text-left hover:border-ink-700"
      >
        <Avatar name={company.name} src={company.logoUrl} size="sm" color="#1b263b" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-white">{company.name}</span>
          <span className="block truncate text-[11px] text-ink-300">{company.role.name}</span>
        </span>
        <ChevronsUpDown className="h-4 w-4 shrink-0" aria-hidden />
      </button>
      {open && (
        <div className="absolute left-3 right-3 z-50 mt-1 rounded-lg border border-line bg-white py-1 text-text shadow-xl">
          <p className="px-3 pt-1.5 pb-1 text-[11px] font-medium text-muted">Your companies</p>
          {me?.companies.map((c) => (
            <button
              key={c.id}
              onClick={() => {
                setOpen(false);
                router.push(`/c/${c.id}/projects`);
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface"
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
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-brand-700 hover:bg-surface"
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
    <div className="border-t border-ink-800 p-3">
      <div className="flex items-center gap-2.5 px-1">
        <Avatar name={me.user.name} size="sm" color="#0f766e" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-white">{me.user.name}</p>
          <p className="truncate text-[11px]">{me.user.email}</p>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1">
        <Link
          href={`/c/${companyId}/account`}
          className="flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs hover:bg-ink-900 hover:text-white"
        >
          <KeyRound className="h-3.5 w-3.5" /> Password
        </Link>
        <button
          onClick={async () => {
            await logout();
            router.replace("/login");
          }}
          className="flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs hover:bg-ink-900 hover:text-white"
        >
          <LogOut className="h-3.5 w-3.5" /> Sign out
        </button>
      </div>
    </div>
  );
}
