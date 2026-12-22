"use client";

import { useSyncExternalStore } from "react";
import { isOpenAt, kigaliMinuteOfWeek, type Schedule } from "@/lib/contact/hours";

// "Open now" / "Closed now" in Kigali time. Worked out in the visitor's
// browser (the page itself is cached), and checked again every minute.
const subscribe = (tick: () => void) => {
  const id = setInterval(tick, 60_000);
  return () => clearInterval(id);
};

export function OpenNow({ schedule }: { schedule: Schedule }) {
  const minute = useSyncExternalStore(subscribe, () => kigaliMinuteOfWeek(new Date()), () => null);
  if (minute === null) return null;
  const open = isOpenAt(schedule, minute);
  return (
    <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${open ? "bg-green-100 text-green-900" : "bg-border/70 text-foreground"}`}>
      <span className={`size-2 rounded-full ${open ? "bg-green-600 glow" : "bg-muted"}`} aria-hidden="true" />
      {open ? "Open now" : "Closed now"}
    </span>
  );
}
