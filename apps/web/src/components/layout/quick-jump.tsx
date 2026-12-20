"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Building2, CornerDownLeft, Search } from "lucide-react";
import type { MeCompany } from "@offsite/shared";
import { cn } from "@/lib/utils";
import { useProjects } from "@/features/projects/api";
import { NAV_ITEMS, allowed } from "./nav";

interface Hit {
  key: string;
  label: string;
  hint?: string;
  href: string;
  icon: typeof Building2;
  code?: string | null;
}

/** "Jump to" button for the top bar, opening a keyboard-first finder for pages and projects (⌘K / Ctrl K). */
export function QuickJump({ company }: { company: MeCompany }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-9 w-full items-center gap-2 rounded-lg px-2 text-sm text-muted transition-colors hover:bg-surface hover:text-text sm:border sm:border-line sm:bg-surface sm:px-3 sm:hover:border-line-strong sm:hover:bg-white"
        aria-label="Jump to a page or project"
      >
        <Search className="h-4 w-4" aria-hidden />
        <span className="hidden flex-1 text-left sm:block">Search workspace</span>
        <span className="keycap hidden sm:inline-flex">⌘K</span>
      </button>
      {open && <Finder company={company} onClose={() => setOpen(false)} />}
    </>
  );
}

function Finder({ company, onClose }: { company: MeCompany; onClose: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const canProjects = allowed(company, "project");
  const projects = useProjects({ search: q.trim() || undefined });

  const hits = useMemo<Hit[]>(() => {
    const term = q.trim().toLowerCase();
    const pages: Hit[] = NAV_ITEMS.filter((i) => allowed(company, i.module, i.alsoFor))
      .filter((i) => !term || i.label.toLowerCase().includes(term))
      .map((i) => ({ key: `page:${i.href}`, label: i.label, hint: "Page", href: `/c/${company.id}/${i.href}`, icon: i.icon }));
    const proj: Hit[] = canProjects
      ? (projects.data?.items ?? []).slice(0, 8).map((p) => ({
          key: `project:${p.id}`,
          label: p.name,
          hint: p.city ?? "Project",
          code: p.code,
          href: `/c/${company.id}/p/${p.id}/dashboard`,
          icon: Building2,
        }))
      : [];
    return [...pages, ...proj];
  }, [q, company, canProjects, projects.data]);

  const current = Math.min(active, Math.max(hits.length - 1, 0));
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const go = (h: Hit | undefined) => {
    if (!h) return;
    onClose();
    router.push(h.href);
  };

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const pageCount = hits.filter((h) => h.key.startsWith("page:")).length;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center p-4 pt-[12vh]">
      <div className="fade-enter absolute inset-0 bg-ink-950/45" onClick={onClose} aria-hidden />
      <div role="dialog" aria-modal="true" aria-label="Jump to" className="pop-enter relative w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-pop ring-1 ring-ink-950/5">
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="h-4 w-4 text-muted" aria-hidden />
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, hits.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                go(hits[current]);
              } else if (e.key === "Escape") {
                onClose();
              }
            }}
            placeholder={canProjects ? "Pages and projects" : "Pages"}
            aria-label="Search pages and projects"
            role="combobox"
            aria-expanded="true"
            aria-controls="quick-jump-list"
            aria-activedescendant={hits[current] ? `qj-${current}` : undefined}
            className="h-12 flex-1 bg-transparent text-[15px] text-text placeholder:text-muted/70 focus:outline-none focus-visible:outline-none"
          />
          <span className="keycap inline-flex">Esc</span>
        </div>
        <ul id="quick-jump-list" ref={listRef} role="listbox" className="max-h-[50vh] overflow-y-auto p-1.5">
          {!hits.length && <li className="px-3 py-8 text-center text-sm text-muted">{projects.isFetching ? "Searching…" : "Nothing matches"}</li>}
          {hits.map((h, i) => (
            <li key={h.key}>
              {(i === 0 && pageCount > 0) || i === pageCount ? (
                <p className="px-2.5 pt-2 pb-1 text-xs font-medium text-muted">{i < pageCount ? "Pages" : "Projects"}</p>
              ) : null}
              <button
                type="button"
                id={`qj-${i}`}
                data-index={i}
                role="option"
                aria-selected={i === current}
                onMouseMove={() => setActive(i)}
                onClick={() => go(h)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm",
                  i === current ? "bg-ink-50 text-text" : "text-text-2",
                )}
              >
                <h.icon className={cn("h-4 w-4 shrink-0", i === current ? "text-brand-600" : "text-muted")} aria-hidden />
                <span className="min-w-0 flex-1 truncate">{h.label}</span>
                {h.code && <span className="code-stamp">{h.code}</span>}
                {i === current ? <CornerDownLeft className="h-3.5 w-3.5 text-muted" aria-hidden /> : h.hint && <span className="text-xs text-muted">{h.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
