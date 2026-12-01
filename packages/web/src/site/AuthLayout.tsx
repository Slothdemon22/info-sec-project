import type { ReactNode } from "react";
import { SiteHeader } from "./SiteHeader";

/**
 * Owner: account 3. Sign-in and sign-up share the front page's bar and look: a large statement on
 * the left and the form on a white card on the right (stacked on a phone), so moving between the
 * three pages never feels like leaving the site.
 */
export function AuthLayout({ title, lede, children }: { title: string; lede: ReactNode; children: ReactNode }) {
  return (
    <div className="site auth">
      <SiteHeader />
      <main className="auth-main">
        <div className="auth-copy">
          <p className="auth-title" aria-hidden="true">{title}</p>
          <p className="site-lede">{lede}</p>
        </div>
        <div className="auth-card">{children}</div>
      </main>
    </div>
  );
}
