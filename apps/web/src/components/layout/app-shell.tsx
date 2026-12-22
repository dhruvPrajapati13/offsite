"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronsUpDown, KeyRound, LogOut, Menu, Ellipsis, PanelLeft, Plus, X } from "lucide-react";
import type { MeCompany } from "@offsite/shared";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/misc";
import { NotificationBell } from "@/features/approvals/bell";
import { useApprovalCount } from "@/features/approvals/api";
import { Logo } from "./logo";
import { CreateCompanyDialog } from "./create-company-dialog";
import { Breadcrumbs } from "./breadcrumbs";
import { NAV, NAV_ITEMS, allowed } from "./nav";
import { QuickJump } from "./quick-jump";

export function AppShell({ company, children }: { company: MeCompany; children: ReactNode }) {
  const pathname = usePathname();
  // Navigation closes the mobile menu.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const mobileOpen = openedOn === pathname;
  const approvals = useApprovalCount();
  const setMobileOpen = (open: boolean) => setOpenedOn(open ? pathname : null);

  const base = `/c/${company.id}`;
  // Dashboard is first in the sidebar. Use Approvals only if no permitted module exists.
  const home = NAV_ITEMS.find((item) => item.module && allowed(company, item.module, item.alsoFor));
  const homeHref = `${base}/${home?.href ?? "approvals"}`;
  const homeLogo = (compact: boolean) => (
    <Link
      href={homeHref}
      aria-label="Offsite home"
      className={cn("inline-flex shrink-0 items-center justify-center rounded-md", compact ? "size-10" : "min-h-11", compact && !collapsed && "lg:hidden")}
      onNavigate={(event) => {
        setMobileOpen(false);
        if (pathname === homeHref) {
          event.preventDefault();
          window.scrollTo({ top: 0 });
        }
      }}
    >
      <Logo inverted={!compact} compact={compact} />
    </Link>
  );

  const activePage = (slug: string) =>
    pathname.startsWith(`${base}/${slug}`) || (slug === "projects" && pathname.startsWith(`${base}/p/`));
  const shortcuts = NAV_ITEMS
    .filter((item) => ["dashboard", "projects", "approvals", "team-schedule"].includes(item.href))
    .filter((item) => allowed(company, item.module, item.alsoFor));

  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.activeElement;
    closeButton.current?.focus();
    const desktop = window.matchMedia("(min-width: 64rem)");
    const close = () => setOpenedOn(null);
    desktop.addEventListener("change", close);
    return () => {
      desktop.removeEventListener("change", close);
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, [mobileOpen]);

  return (
    <div className={cn("workspace min-h-screen lg:pl-[var(--sidebar-width)]", collapsed ? "[--sidebar-width:0px]" : "[--sidebar-width:15rem]")}>
      {/* Sidebar */}
      <aside
        id="workspace-navigation"
        onKeyDown={(event) => {
          if (event.key === "Escape" && mobileOpen) setMobileOpen(false);
        }}
        className={cn(
          "workspace-sidebar fixed inset-y-0 left-0 z-40 flex w-72 max-w-[90%] flex-col bg-sidebar lg:w-60 text-ink-300 transition-transform",
          mobileOpen ? "translate-x-0" : "invisible -translate-x-full",
          collapsed ? "lg:hidden" : "lg:visible lg:translate-x-0",
        )}
      >
        <div className="flex h-[72px] shrink-0 items-center justify-between px-5">
          {homeLogo(false)}
          <button ref={closeButton} className="rounded-lg p-2 lg:hidden text-ink-300" onClick={() => setMobileOpen(false)} aria-label="Close menu">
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
                {section.group && <p className="mb-1.5 px-3 text-xs font-medium text-ink-300/90">{section.group}</p>}
                <div className="space-y-1">
                  {items.map((it) => {
                    const href = `/c/${company.id}/${it.href}`;
                    const active = activePage(it.href);
                    return (
                      <Link
                        key={it.href}
                        href={href}
                        onClick={() => setMobileOpen(false)}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "group relative flex h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors",
                          active
                            ? "font-semibold text-white"
                            : "text-ink-200/95 hover:bg-white/[0.06] hover:text-white",
                        )}
                      >
                        <it.icon className={cn("size-[18px] shrink-0 transition-colors", active ? "text-white" : "text-ink-300 group-hover:text-white")} strokeWidth={1.75} aria-hidden />
                        <span className="flex-1">{it.label}</span>
                        {it.badge === "approvals" && !!approvals.data?.pending && (
                          <span className="num min-w-5 rounded-full bg-highlight px-1.5 text-center text-[11px] font-semibold leading-5 text-ink-950" aria-label={`${approvals.data.pending} waiting`}>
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
      <header inert={mobileOpen} className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-white/95 px-4 backdrop-blur-md lg:px-8">
        <button
          className="-ml-2 hidden rounded-lg p-2 text-muted hover:bg-surface hover:text-text lg:block"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? "Show sidebar" : "Hide sidebar"}
          aria-expanded={!collapsed}
          aria-controls="workspace-navigation"
        >
          <PanelLeft className="size-[18px]" />
        </button>
        <span aria-hidden className="hidden h-5 w-px bg-line lg:block" />
        <button className="-ml-2 rounded-md p-2 text-muted hover:text-text lg:hidden" aria-expanded={mobileOpen} aria-controls="workspace-navigation" onClick={() => setMobileOpen(true)} aria-label="Open menu">
          <Menu className="h-5 w-5" />
        </button>
        {!mobileOpen && homeLogo(true)}
        <div className="min-w-0 flex-1">
          <Breadcrumbs companyId={company.id} />
        </div>
        <div className="sm:w-72">
          <QuickJump company={company} />
        </div>
        <NotificationBell />
      </header>

      <main inert={mobileOpen} key={pathname.split("/").slice(0, 4).join("/")} className="page-enter mx-auto max-w-[1600px] px-4 py-6 lg:px-8 lg:py-8">
        {children}
      </main>
      <nav inert={mobileOpen} aria-label="Shortcuts" className="mobile-nav fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-white/95 shadow-[0_-6px_20px_rgb(17_34_63/0.04)] backdrop-blur-lg lg:hidden">
        {shortcuts.map(({ href, icon: Icon, label }) => (
          <Link
            key={href}
            href={`${base}/${href}`}
            aria-current={activePage(href) ? "page" : undefined}
            className="flex min-w-0 flex-1 flex-col items-center gap-1 py-2.5 text-[11px] font-medium text-muted aria-[current=page]:font-semibold aria-[current=page]:text-brand-600"
          >
            <Icon size={20} strokeWidth={activePage(href) ? 2.25 : 1.75} />
            {href === "team-schedule" ? "Team" : label}
          </Link>
        ))}
        <button onClick={() => setMobileOpen(true)} aria-controls="workspace-navigation" className="flex flex-1 flex-col items-center gap-1 py-2.5 text-[11px] font-medium text-muted">
          <Ellipsis size={20} /> More
        </button>
      </nav>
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
        className="flex w-full items-center gap-2.5 rounded-xl border border-white/10 bg-white/5 px-2.5 py-2.5 text-left transition-colors hover:bg-white/10"
      >
        <Avatar name={company.name} src={company.logoUrl} size="sm" color="var(--color-blueprint)" />
        <span className="min-w-0 flex-1">
          <span title={company.name} className="line-clamp-2 text-[13px] font-semibold leading-5 text-white">{company.name}</span>
          <span className="block truncate text-xs text-ink-300">{company.role.name}</span>
        </span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-ink-300" aria-hidden />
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
    <div className="border-t border-white/10 p-4">
      <div className="flex items-center gap-2.5">
        <Avatar name={me.user.name} color="var(--color-brand-600)" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-white">{me.user.name}</p>
          <p className="truncate text-xs text-ink-300">{me.user.email}</p>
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
