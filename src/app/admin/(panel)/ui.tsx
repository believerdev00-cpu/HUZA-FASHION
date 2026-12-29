import { sizeText } from "@/lib/collection/one-size";
import Link from "next/link";
import type { ReactNode } from "react";
import { STAGE_TEXT, type Stage } from "@/lib/orders/stage";
import { formatRwf } from "@/lib/format";
import type { OrderCard as Card } from "@/lib/orders/admin-queries";

// Shared staff-area pieces: simple line icons (always shown WITH a word),
// the stage badge and the order card. Server components only.

const PATHS: Record<string, ReactNode> = {
  inbox: <path d="M4 13h4l2 3h4l2-3h4M5 5h14l1 8v6H4v-6z" />,
  tag: <path d="M3 12V4h8l9 9-8 8zM7.5 7.5h.01" />,
  clock: <path d="M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" />,
  wallet: <path d="M3 7h16v12H3zM3 7l12-4v4M15 13h2" />,
  search: <path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5" />,
  box: <path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10" />,
  scissors: <path d="M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.5 7.5 20 19M8.5 16.5 20 5" />,
  check: <path d="M4 12l5 5L20 6" />,
  truck: <path d="M2 6h12v10H2zM14 10h4l3 3v3h-7M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  note: <path d="M5 3h10l4 4v14H5zM9 12h6M9 16h6" />,
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  home: <path d="M3 11l9-8 9 8v10h-6v-6H9v6H3z" />,
  phone: <path d="M5 3h4l2 5-3 2a11 11 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z" />,
  users: <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 12 0v1M16 3.5a4 4 0 0 1 0 7M22 21v-1a6 6 0 0 0-4-5.6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  gear: <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />,
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  spark: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />,
  external: <path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" />,
  shirt: <path d="M8 3 3 6l2 5 3-1v11h8V10l3 1 2-5-5-3a4 4 0 0 1-8 0z" />,
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "size-5" }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

export const STAGE_ICON: Record<Stage, IconName> = {
  new: "inbox",
  needs_price: "tag",
  waiting_client: "clock",
  waiting_payment: "wallet",
  check_payment: "search",
  to_prepare: "box",
  to_sew: "scissors",
  sewing: "scissors",
  ready: "box",
  on_the_way: "truck",
  done: "check",
  cancelled: "x",
  refund_due: "wallet",
};

/** Stages that need someone at Huza to act (shown in the brand colour). */
export const ACTION_STAGES: Stage[] = ["new", "needs_price", "check_payment", "to_prepare", "to_sew", "ready", "refund_due"];

export function StageBadge({ stage }: { stage: Stage }) {
  const act = ACTION_STAGES.includes(stage);
  return (
    <span
      className={
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium " +
        (act ? "bg-brand text-brand-foreground" : stage === "cancelled" ? "bg-border text-muted" : "bg-brand/10 text-foreground")
      }
    >
      <Icon name={STAGE_ICON[stage]} className="size-4" />
      {STAGE_TEXT[stage].label}
    </span>
  );
}

export const TYPE_LABEL = { READY_MADE: "Ready-made", MADE_TO_MEASURE: "Made to measure", CUSTOM_DESIGN: "Custom design" } as const;

const age = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
export function ago(date: Date, now = Date.now()): string {
  const minutes = Math.round((date.getTime() - now) / 60000);
  if (minutes > -60) return age.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours > -24) return age.format(hours, "hour");
  return age.format(Math.round(hours / 24), "day");
}

export function OrderCardLink({ order, now }: { order: Card; now: number }) {
  return (
    <li>
      <Link href={`/admin/orders/${order.id}`} className="grid gap-2 rounded-2xl border border-border bg-surface p-4 shadow-card transition-colors hover:border-gold active:bg-brand/5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-2">
            <StageBadge stage={order.stage} />
            {order.stage === "cancelled" && order.paymentToCheck && <span className="text-sm font-semibold text-brand">Payment to check</span>}
          </span>
          <span className="text-sm text-muted">{ago(order.createdAt, now)}</span>
        </div>
        <p className="text-lg font-semibold">
          {order.title}
          {order.size && <span className="font-normal text-muted"> · {sizeText(order.size)}</span>}
        </p>
        <p className="text-sm text-muted">
          {TYPE_LABEL[order.type]} · <span className="font-mono">{order.trackingCode}</span>
          {order.deliveryZone && ` · ${order.deliveryZone}`}
          {order.totalRwf !== null && ` · ${formatRwf(order.totalRwf)}`}
        </p>
      </Link>
    </li>
  );
}

/** The request time, for "2 hours ago" labels (pages calling it are rendered per request). */
export function nowMs(): number {
  return Date.now();
}
