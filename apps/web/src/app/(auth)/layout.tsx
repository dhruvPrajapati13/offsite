import { Logo } from "@/components/layout/logo";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-ink-950 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        {/* Blueprint grid */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.08]"
          style={{
            backgroundImage:
              "linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px), linear-gradient(#fff 0.5px, transparent 0.5px), linear-gradient(90deg, #fff 0.5px, transparent 0.5px)",
            backgroundSize: "96px 96px, 96px 96px, 24px 24px, 24px 24px",
          }}
          aria-hidden
        />
        <Logo inverted />
        <div className="relative max-w-md">
          <p className="text-3xl font-semibold leading-tight tracking-tight">
            Every site, crew and rupee in one place.
          </p>
          <p className="mt-4 text-[15px] leading-relaxed text-ink-300">
            Plan projects, track your teams, keep the books and run payroll — from the office or the site.
          </p>
        </div>
        <p className="relative text-xs text-ink-300">© {new Date().getFullYear()} Offsite</p>
      </aside>
      <main className="flex items-center justify-center bg-white px-6 py-12">
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  );
}
