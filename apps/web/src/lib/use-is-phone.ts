import { useSyncExternalStore } from "react";

/** The same test as the `phone:` variant and the `card-table` rules in globals.css. */
const PHONE = "screen and (width < 48rem)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** For the few places where a phone needs different markup. Prefer `phone:` classes when they are enough. */
export function useIsPhone() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
}
