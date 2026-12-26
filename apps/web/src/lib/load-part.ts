import { useEffect } from "react";
import { toast } from "sonner";

/**
 * Loads code that a page keeps out of its first download, such as a big form. It keeps trying: on a site with patchy
 * internet, one failed load would otherwise take the whole page down.
 */
export async function loadPart<T>(load: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await load();
    } catch {
      if (tries === 3) toast.error("Part of this page didn't load. Check your connection, or refresh the page.", { id: "load-part" });
      await new Promise((r) => setTimeout(r, Math.min(15_000, 500 * 2 ** tries)));
    }
  }
}

/** Loads a part that shows only after a click, once the page itself is up, so the click doesn't wait for it. */
export function usePreload(load: () => Promise<unknown>) {
  useEffect(() => {
    const t = setTimeout(() => void load(), 500);
    return () => clearTimeout(t);
  }, [load]);
}
