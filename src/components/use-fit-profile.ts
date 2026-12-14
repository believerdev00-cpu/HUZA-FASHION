"use client";

import { useCallback, useSyncExternalStore } from "react";
import { sanitizeProfile, type FitProfile } from "@/lib/collection/fit";

// The client's measurements live ONLY in this browser's localStorage. They are
// never sent to the server: no fetch, form post or server action reads them.

const KEY = "huza.fit.v1";
const EVENT = "huza-fit-change";

let cachedRaw: string | null | undefined;
let cachedProfile: FitProfile = {};

function read(): FitProfile {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    // Private mode or blocked storage: behave as if nothing is saved.
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    try {
      cachedProfile = raw ? sanitizeProfile(JSON.parse(raw)) : {};
    } catch {
      cachedProfile = {};
    }
  }
  return cachedProfile;
}

function subscribe(onChange: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === KEY) onChange();
  };
  window.addEventListener("storage", onStorage); // other tabs
  window.addEventListener(EVENT, onChange); // this tab
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(EVENT, onChange);
  };
}

const EMPTY: FitProfile = {};

/**
 * `ready` is false during server rendering and hydration, so pages render the
 * same markup on both sides and fit badges appear right after.
 */
export function useFitProfile() {
  const profile = useSyncExternalStore(subscribe, read, () => EMPTY);
  const ready = useSyncExternalStore(subscribe, () => true, () => false);

  const save = useCallback((next: FitProfile): boolean => {
    try {
      const clean = sanitizeProfile(next);
      if (Object.keys(clean).length === 0) window.localStorage.removeItem(KEY);
      else window.localStorage.setItem(KEY, JSON.stringify(clean));
      window.dispatchEvent(new Event(EVENT));
      return true;
    } catch {
      return false;
    }
  }, []);

  const clear = useCallback(() => save({}), [save]);

  return { profile, ready, save, clear, hasAny: Object.keys(profile).length > 0 };
}
