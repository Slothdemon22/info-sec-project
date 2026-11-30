/** The title of the browser tab (and what a screen reader announces) for each screen. */
const TITLES: ReadonlyArray<[RegExp, string]> = [
  [/^\/login/, "Sign in"],
  [/^\/register/, "Ask for an account"],
  [/^\/admin/, "Admin & audit"],
  [/^\/reviews/, "Reviews"],
  [/^\/models\/[^/]+\/diagram/, "Diagram"],
  [/^\/models\/[^/]+\/catalogue/, "Catalogue"],
  [/^\/models\/[^/]+\/threats/, "Threats"],
  [/^\/models\/[^/]+\/risk/, "Risk"],
  [/^\/models\/[^/]+\/controls/, "Controls"],
  [/^\/models\/[^/]+\/review/, "Review"],
  [/^\/models\/[^/]+\/reports/, "Reports"],
  [/^\/models\/[^/]+/, "Model overview"],
  [/^\/$/, "Models"],
];

export const APP_NAME = "PolicyTwin";

export function titleFor(pathname: string): string {
  const hit = TITLES.find(([pattern]) => pattern.test(pathname));
  return hit ? hit[1] : "Page not found";
}

export const documentTitle = (pathname: string): string => `${titleFor(pathname)} · ${APP_NAME}`;
