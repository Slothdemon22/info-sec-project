import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { VisuallyHidden } from "@mantine/core";
import { documentTitle, titleFor } from "../lib/pageTitle";

/**
 * On every change of screen: sets the tab title, moves keyboard focus to the main area (so the
 * next Tab starts at the new content) and announces the new screen to screen readers. The first
 * load is left alone, because the browser already announces the page.
 */
export function RouteEffects({ mainId }: { mainId: string }) {
  const { pathname } = useLocation();
  const first = useRef(true);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    document.title = documentTitle(pathname);
    if (first.current) {
      first.current = false;
      return;
    }
    document.getElementById(mainId)?.focus({ preventScroll: false });
    setAnnouncement(`${titleFor(pathname)} page`);
  }, [pathname, mainId]);

  return <VisuallyHidden role="status" aria-live="polite">{announcement}</VisuallyHidden>;
}
