"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Loads data for a key. A new key reads as loading (skeletons); a new `version` under the same
 * key refetches quietly so an edit does not blank the page.
 */
export function useData<T>(key: string | null, load: () => Promise<T>, version: number = 0): T | undefined {
  const [state, setState] = useState<{ key: string; data?: T; error?: unknown }>();
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  useEffect(() => {
    if (key === null) return;
    let live = true;
    loader.current().then(
      (data) => live && setState({ key, data }),
      (error: unknown) => live && setState({ key, error }),
    );
    return () => {
      live = false;
    };
  }, [key, version]);

  if (state?.key !== key) return undefined;
  if (state.error) throw state.error;
  return state.data;
}
