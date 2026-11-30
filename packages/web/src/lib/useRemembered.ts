import { useCallback, useState } from "react";

/**
 * A true or false choice that is remembered in this browser (for example whether the side menu is
 * open). It is a convenience only: if storage is blocked or full, the page still works, it just
 * forgets the choice.
 */
export function useRemembered(key: string, initial: boolean): [boolean, (value: boolean | ((old: boolean) => boolean)) => void] {
  const [value, setValue] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved === "1" ? true : saved === "0" ? false : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback((next: boolean | ((old: boolean) => boolean)) => {
    setValue((old) => {
      const resolved = typeof next === "function" ? next(old) : next;
      try {
        localStorage.setItem(key, resolved ? "1" : "0");
      } catch {
        // not remembered; nothing else depends on it
      }
      return resolved;
    });
  }, [key]);
  return [value, set];
}
