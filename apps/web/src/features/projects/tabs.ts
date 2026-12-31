import { useParams } from "next/navigation";
import { PROJECT_SECTIONS, SECTION_KEYS, roleSections } from "@offsite/shared";
import { useCompany } from "@/lib/company";

export function useProjectTabs() {
  const company = useCompany();
  const { projectId } = useParams<{ projectId?: string }>();
  const override = projectId && company?.projectSections?.[projectId];
  const allowed = company?.role.isAdmin ? SECTION_KEYS : override || roleSections(company?.role.permissions ?? {});
  return SECTION_KEYS.filter((slug) => allowed.includes(slug)).map((slug) => ({ slug, label: PROJECT_SECTIONS[slug] }));
}
