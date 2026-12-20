import { Logo } from "@/components/layout/logo";
import styles from "./auth.module.css";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.entry}>
      <main className={styles.panel}>
        <Logo className="hidden text-[28px] lg:inline-flex" />
        <div className={styles.form}>{children}</div>
        <footer className="text-xs text-muted">© {new Date().getFullYear()} Offsite</footer>
      </main>
      <aside className={styles.site}>
        <Logo inverted className="relative text-[26px] lg:hidden" />
        <div className={styles.intro}>
          <p>From blueprint<br />to <span>handover.</span></p>
          <p>Manage projects, crews and costs across every site.</p>
        </div>
      </aside>
    </div>
  );
}
