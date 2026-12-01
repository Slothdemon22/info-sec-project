import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../auth";

/**
 * Owner: account 3. One top bar for every page a visitor sees before signing in: the front page,
 * sign-in and sign-up. The same links sit in the same places on each, so people never lose their
 * way between them, and a signed-in person is offered the way back into the app instead.
 */

export type SectionId = "how" | "try" | "security";

const SECTIONS: ReadonlyArray<[SectionId, string]> = [
  ["how", "How it works"],
  ["try", "Try it"],
  ["security", "Security"],
];

export function SiteHeader({ active = null, tone = "light", tools }: { active?: SectionId | null; tone?: "light" | "dark" | "crimson"; tools?: ReactNode }) {
  const { status, signupEnabled } = useAuth();
  const { pathname } = useLocation();
  const onFront = pathname === "/" || pathname === "/welcome";

  return (
    <header className="site-top" data-tone={tone}>
      <div className="site-top-inner">
        <Link to={status === "signedIn" ? "/welcome" : "/"} className="site-brand" aria-label="PolicyTwin, front page">
          PolicyTwin
        </Link>
        <nav className="site-nav" aria-label="Main">
          <ul className="site-nav-sections">
            {SECTIONS.map(([id, label]) => (
              <li key={id}>
                {onFront ? (
                  <a href={`#${id}`} className="site-nav-link" aria-current={active === id ? "location" : undefined}>{label}</a>
                ) : (
                  <Link to={`/#${id}`} className="site-nav-link">{label}</Link>
                )}
              </li>
            ))}
          </ul>
          {tools}
          {status === "signedIn" ? (
            <Link to="/" className="site-btn site-btn-sm">Open PolicyTwin</Link>
          ) : (
            <>
              <Link to="/login" className="site-nav-link site-nav-signin" aria-current={pathname === "/login" ? "page" : undefined}>Sign in</Link>
              {signupEnabled && (
                <Link to="/register" className="site-btn site-btn-sm" aria-current={pathname === "/register" ? "page" : undefined}>Get access</Link>
              )}
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
