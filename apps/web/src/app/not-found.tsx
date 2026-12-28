import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/layout/logo";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center p-6 text-center">
      <Logo />
      <h1 className="mt-8 text-xl font-semibold">Page not found</h1>
      <p className="mt-2 max-w-sm text-sm text-muted">The address may be mistyped, or the page has moved.</p>
      {/* Home sends people to their company, or to sign-in. */}
      <Link href="/" className="mt-5 text-sm font-medium text-brand-700 hover:underline">
        Go to home
      </Link>
    </main>
  );
}
