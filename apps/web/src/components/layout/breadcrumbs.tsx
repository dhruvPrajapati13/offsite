"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { useProject } from "@/features/projects/api";
import { useCompany } from "@/lib/company";
import { projectTabs } from "@/features/projects/tabs";
import { segmentLabel } from "./nav";

interface Crumb {
  label: string;
  href?: string;
}

/** Where you are: section › project › tab. The last crumb is the current page. */
export function Breadcrumbs({ companyId }: { companyId: string }) {
  const pathname = usePathname();
  const tabs = projectTabs(useCompany()?.role.key);
  const base = `/c/${companyId}`;
  const segs = pathname.startsWith(base) ? pathname.slice(base.length).split("/").filter(Boolean) : [];
  const projectId = segs[0] === "p" ? segs[1] : undefined;
  const crumbs: Crumb[] = [];

  if (projectId) {
    crumbs.push({ label: "Projects", href: `${base}/projects` });
    crumbs.push({ label: "", href: `${base}/p/${projectId}/dashboard` });
    const tab = tabs.find((t) => t.slug === segs[2]);
    if (tab) crumbs.push({ label: tab.label });
  } else {
    segs.forEach((seg, i) => {
      // Ids (cuid-like) aren't readable; skip them.
      if (/^[a-z0-9]{20,}$/i.test(seg)) return;
      crumbs.push({ label: segmentLabel(seg), href: `${base}/${segs.slice(0, i + 1).join("/")}` });
    });
  }

  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1 text-sm">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={i} className={`flex min-w-0 items-center gap-1 ${last ? "" : "hidden md:flex"}`}>
              {i > 0 && <ChevronRight className="hidden h-3.5 w-3.5 shrink-0 text-ink-300 md:block" aria-hidden />}
              {c.label === "" && projectId ? (
                <ProjectCrumb projectId={projectId} href={c.href!} last={last} />
              ) : last || !c.href ? (
                <span className="truncate font-medium text-text" aria-current="page">
                  {c.label}
                </span>
              ) : (
                <Link href={c.href} className="truncate text-muted transition-colors hover:text-text">
                  {c.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function ProjectCrumb({ projectId, href, last }: { projectId: string; href: string; last: boolean }) {
  const project = useProject(projectId);
  const name = project.data?.name ?? "Project";
  if (last) return <span className="truncate font-medium text-text">{name}</span>;
  return (
    <Link href={href} className="max-w-56 truncate text-muted transition-colors hover:text-text">
      {name}
    </Link>
  );
}
