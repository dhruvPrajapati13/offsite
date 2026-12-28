"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";

export interface CrashProps {
  error: unknown;
  retry: () => void;
}

/** The number that finds a server error in the server's log. */
export const crashReference = (error: unknown) =>
  error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;

/** A full page load, so it also fetches the newest version of the app: pages left open during an update can crash. */
export function goHome() {
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a client-side move would keep the old version
  window.location.assign("/");
}

/** Shown by the error.tsx files in place of a page that crashed. What went wrong goes to the console, not on screen. */
export function CrashScreen({ error, retry }: CrashProps) {
  const queryClient = useQueryClient();
  useEffect(() => console.error(error), [error]);
  const reference = crashReference(error);
  return (
    <div role="alert">
      <EmptyState
        icon={<TriangleAlert />}
        title="Something went wrong"
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              onClick={() => {
                // The crashed page's data may be what broke it, so it loads again.
                queryClient.removeQueries({ type: "inactive" });
                retry();
              }}
            >
              Try again
            </Button>
            <Button variant="secondary" onClick={goHome}>
              Go to home
            </Button>
          </div>
        }
      >
        This page couldn&apos;t be shown. Try again, or go back to your projects.
        {reference && <span className="mt-1 block text-xs">Reference: {reference}</span>}
      </EmptyState>
    </div>
  );
}
