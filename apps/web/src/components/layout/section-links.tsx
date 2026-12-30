"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { SectionSheet } from "./section-sheet";

type Section = { slug: string; label: string; icon: LucideIcon };

export function SectionLinks({ title, base, sections }: { title: string; base: string; sections: Section[] }) {
  const pathname = usePathname();
  const slug = pathname.slice(base.length + 1).split("/")[0];
  const current = sections.find((s) => s.slug === slug) ?? sections.find((s) => !s.slug);
  const path = (slug: string) => slug ? `${base}/${slug}` : base;

  return (
    <nav className="@container mb-6 phone:mb-4" aria-label={`${title} sections`}>
      <SectionSheet title={title} sections={sections} current={current?.slug} href={path} className="@min-[43rem]:hidden" />
      <div className="hidden flex-wrap gap-1 rounded-2xl border border-line bg-white p-1.5 shadow-xs @min-[43rem]:flex">
        {sections.map(({ slug, label, icon: Icon }) => (
          <Link
            key={slug}
            href={path(slug)}
            aria-current={current?.slug === slug ? "page" : undefined}
            className="flex items-center gap-2 rounded-[10px] px-3 py-2.5 text-sm font-medium whitespace-nowrap text-muted transition-colors hover:bg-ink-50 hover:text-text aria-[current=page]:bg-brand-50 aria-[current=page]:text-brand-700 aria-[current=page]:font-semibold"
          >
            <Icon size={16} aria-hidden /> {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
