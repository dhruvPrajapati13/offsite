"use client";

import { useCompany, useProjectFinanceOnly } from "@/lib/company";
import { useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Avatar, ErrorState, Spinner } from "@/components/ui/misc";
import { Dialog } from "@/components/ui/overlay";
import { useProjectOptions } from "./api";

/**
 * First step of a new entry in company Finance: which project it belongs to. Skip keeps it with the company (office), except
 * for what only a project can have.
 */
export function ProjectPickerDialog({ onPick, onClose, projectOnly, forParty }: { onPick: (projectId: string | null) => void; onClose: () => void; projectOnly?: boolean; forParty?: boolean }) {
  const company = useCompany();
  const scoped = useProjectFinanceOnly();
  const projects = useProjectOptions(true, true);
  const [search, setSearch] = useState("");
  const s = search.trim().toLowerCase();
  const rows = (projects.data ?? [])
    .filter((p) => !forParty || (company?.projectSections?.[p.id]?.includes("party") ?? true))
    .filter((p) => !s || p.name.toLowerCase().includes(s) || (p.city ?? "").toLowerCase().includes(s));
  return (
    <Dialog
      open
      onClose={onClose}
      closeButton
      title="Select project"
      footer={projectOnly || scoped ? undefined : (
        <>
          <p className="mr-auto self-center text-xs text-muted">Skip for office entries not tied to a site</p>
          <Button variant="ghost" className="text-brand-700" onClick={() => onPick(null)}>
            Skip
          </Button>
        </>
      )}
    >
      <div className="text-text">
        <Field label="Project name" required>
          {(p) => (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted" aria-hidden />
              <Input
                {...p}
                autoFocus
                autoComplete="off"
                className="pl-8"
                placeholder="Search projects"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && s && rows.length) {
                    e.preventDefault();
                    onPick(rows[0].id);
                  }
                }}
              />
            </div>
          )}
        </Field>
        <div className="mt-2 max-h-72 overflow-y-auto rounded-lg border border-line">
          {projects.isLoading ? (
            <Spinner label="Loading projects" />
          ) : projects.error ? (
            <ErrorState error={projects.error} onRetry={() => projects.refetch()} />
          ) : !rows.length ? (
            <p className="px-3 py-6 text-center text-sm text-muted">{s ? "No projects match" : "No projects yet"}</p>
          ) : (
            <ul>
              {rows.map((p) => (
                <li key={p.id} className="border-b border-line last:border-0">
                  <button
                    type="button"
                    onClick={() => onPick(p.id)}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-surface focus-visible:bg-surface focus-visible:outline-none"
                  >
                    <Avatar name={p.name} size="sm" />
                    <span className="min-w-0 truncate text-sm font-medium">
                      {p.name}
                      {p.city && <span className="text-xs font-normal text-muted"> ({p.city})</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}
