import { useSyncExternalStore } from "react";

/** The token of a mailed link. It is after the #, so it never reaches a server log. Null until the page is running. */
export const useToken = () =>
  useSyncExternalStore(
    (changed) => {
      window.addEventListener("hashchange", changed);
      return () => window.removeEventListener("hashchange", changed);
    },
    () => window.location.hash.slice(1),
    () => null,
  );
