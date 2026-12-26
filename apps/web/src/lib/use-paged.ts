import { infiniteQueryOptions, keepPreviousData, useInfiniteQuery, type QueryKey } from "@tanstack/react-query";
import { apiPage } from "./api";

/** The query behind usePaged, for loading its first page ahead of time too. */
export const pagedQuery = <Page>(queryKey: QueryKey, path: string) =>
  infiniteQueryOptions({
    queryKey: [...queryKey, "paged"],
    queryFn: ({ pageParam }) => apiPage<Page>(pageParam ? `${path}${path.includes("?") ? "&" : "?"}cursor=${pageParam}` : path),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });

/**
 * A long list, loaded a page at a time. `data` is the first page (totals there cover the whole list) and `rows` everything
 * loaded so far; show <LoadMore list={...} /> under them.
 */
export function usePaged<Page, Row>({ queryKey, path, rows, enabled, keep }: {
  queryKey: QueryKey;
  path: string;
  rows: (page: Page) => Row[];
  enabled?: boolean;
  /** Keeps the old rows on screen while other filters load. */
  keep?: boolean;
}) {
  const q = useInfiniteQuery({
    ...pagedQuery<Page>(queryKey, path),
    placeholderData: keep ? keepPreviousData : undefined,
    enabled,
  });
  return {
    data: q.data?.pages[0].data,
    rows: q.data?.pages.flatMap((p) => rows(p.data)) ?? [],
    isLoading: q.isLoading,
    // A failed "load more" keeps what is already on screen.
    error: q.data ? null : q.error,
    refetch: q.refetch,
    more: { has: q.hasNextPage, loading: q.isFetchingNextPage, failed: q.isFetchNextPageError, load: () => void q.fetchNextPage() },
  };
}
