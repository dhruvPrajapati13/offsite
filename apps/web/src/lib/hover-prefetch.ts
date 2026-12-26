import { useEffect, useRef } from "react";

/**
 * Handlers for a link whose page can start loading before the click: on touch, on keyboard focus, or when the mouse rests
 * on it for a moment. Sweeping the mouse across a list loads nothing.
 */
export function useHoverPrefetch<Args extends unknown[]>(prefetch: (...args: Args) => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (...args: Args) => ({
    onMouseEnter: () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => prefetch(...args), 80);
    },
    onMouseLeave: () => clearTimeout(timer.current),
    onTouchStart: () => prefetch(...args),
    onFocus: () => prefetch(...args),
  });
}
