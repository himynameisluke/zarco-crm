"use client";

import { useCallback, useEffect, useRef } from "react";

/**
 * Asks before leaving a page with changes on it, by a link or by closing the
 * tab. Call what it returns with true when something changes, and false once it is saved.
 */
export function useUnsavedWarning() {
  const changed = useRef(false);
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (changed.current) e.preventDefault();
    };
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.("a[href]");
      if (!changed.current || !link || link.getAttribute("target") === "_blank" || e.metaKey || e.ctrlKey) return;
      if (window.confirm("Leave without saving? What you have typed will be lost.")) {
        changed.current = false;
      } else {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", onUnload);
    // Before the router's own click handler.
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, []);
  return useCallback((isChanged: boolean) => {
    changed.current = isChanged;
  }, []);
}
