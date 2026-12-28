"use client";

import { useEffect } from "react";
import { crashReference, goHome, type CrashProps } from "@/components/common/crash-screen";
import { Button } from "@/components/ui/button";
import "./globals.css";

/** For a crash in the root layout or its providers. It replaces the whole document, so it can't use either. */
export default function GlobalError({ error, retry }: CrashProps) {
  useEffect(() => console.error(error), [error]);
  const reference = crashReference(error);
  return (
    <html lang="en-IN" className="h-full antialiased">
      <body className="flex min-h-full items-center justify-center p-6 text-center">
        <title>Something went wrong · Offsite</title>
        <main role="alert">
          <h1 className="text-xl font-semibold">Something went wrong</h1>
          <p className="mt-2 text-sm text-muted">Offsite couldn&apos;t open. Try again in a moment.</p>
          {reference && <p className="mt-1 text-xs text-muted">Reference: {reference}</p>}
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button onClick={() => retry()}>Try again</Button>
            <Button variant="secondary" onClick={goHome}>
              Go to home
            </Button>
          </div>
        </main>
      </body>
    </html>
  );
}
