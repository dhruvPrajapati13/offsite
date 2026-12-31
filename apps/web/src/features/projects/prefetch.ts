import { useQueryClient } from "@tanstack/react-query";
import { useCompany, useCompanyId, usePermission } from "@/lib/company";
import { useHoverPrefetch } from "@/lib/hover-prefetch";
import { boqsQuery } from "@/features/boq/api";
import { projectDashboardQuery } from "@/features/dashboard/api";
import { drawingsQuery } from "@/features/drawings/api";
import { projectMaterialsQuery } from "@/features/materials/api";
import { projectPartiesQuery } from "@/features/parties/api";
import { tasksQuery } from "@/features/tasks/api";
import { OPEN_TODOS, todosQuery } from "@/features/todos/api";
import { EMPTY_FILTERS, transactionsQuery } from "@/features/transactions/api";
import { projectQuery } from "./api";

/**
 * Handlers for links into a project: they start loading the project and the main list of the section before the click.
 * What was loaded in the last 30 seconds isn't asked for again, and a failed try shows nothing: the page asks for itself.
 */
export function useProjectPrefetch() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  const company = useCompany();
  const canMoney = usePermission("finance");
  return useHoverPrefetch((projectId: string, section: string) => {
    void qc.prefetchQuery(projectQuery(companyId, projectId));
    const override = company?.projectSections?.[projectId];
    if (override && !override.some((key) => key === section)) return;
    if (section === "dashboard") void qc.prefetchQuery(projectDashboardQuery(companyId, projectId));
    else if (section === "design") void qc.prefetchQuery(drawingsQuery(companyId, projectId));
    else if (section === "boq") void qc.prefetchQuery(boqsQuery(companyId, projectId));
    else if (section === "party") void qc.prefetchQuery(projectPartiesQuery(companyId, projectId));
    else if (section === "task") void qc.prefetchQuery(tasksQuery(companyId, projectId));
    else if (section === "todo") void qc.prefetchQuery(todosQuery(companyId, projectId, OPEN_TODOS));
    else if (section === "material") void qc.prefetchQuery(projectMaterialsQuery(companyId, projectId));
    else if (section === "transaction" && canMoney) void qc.prefetchInfiniteQuery(transactionsQuery(companyId, { projectId }, EMPTY_FILTERS));
  });
}
