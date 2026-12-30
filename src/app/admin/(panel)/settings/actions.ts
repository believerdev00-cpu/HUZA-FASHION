"use server";

import { updateTag } from "next/cache";
import { signOut } from "@/lib/auth";
import { runAdminAction, type ActionResult } from "@/lib/admin/admin-action";
import { requireAdmin, type AdminRef } from "@/lib/auth/admin";
import { SHOP_TAG } from "@/lib/collection/catalog";
import { sendTestAlert } from "@/lib/notify";
import {
  changeAdminPassword,
  deleteZone,
  saveZone,
  setOrdersOpen,
  setZoneActive,
  SettingsError,
  updateExchangeDays,
  updateOrderRules,
  updatePayments,
  updateShopDetails,
} from "@/lib/admin/settings";

// Settings. Every action checks the admin login on the server
// (runAdminAction → requireAdmin), then refreshes what clients see
// (contact details, zones, payment methods, order forms).

const str = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
};

async function run(fn: (admin: AdminRef) => Promise<string>): Promise<ActionResult> {
  const result = await runAdminAction(fn);
  if (result.ok) updateTag(SHOP_TAG);
  return result;
}

export async function testAlertAction(): Promise<ActionResult> {
  await requireAdmin();
  const r = await sendTestAlert();
  return r.ok ? { ok: r.message } : { error: r.message };
}

export async function shopDetailsAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    await updateShopDetails(
      {
        businessName: str(fd, "businessName"),
        phone: str(fd, "phone"),
        whatsappNumber: str(fd, "whatsappNumber"),
        email: str(fd, "email"),
        address: str(fd, "address"),
        openingHours: str(fd, "openingHours"),
        mapUrl: str(fd, "mapUrl"),
        alertEmail: str(fd, "alertEmail"),
      },
      admin,
    );
    return "Saved. Clients see the new details now.";
  });
}

const RULE_KEYS = [
  "depositPercent",
  "stockHoldHours",
  "quoteExpiryDays",
  "personalDataRetentionDays",
  "fitMarginCm",
  "requestGroupMarginCm",
  "requestAlertThreshold",
] as const;

export async function orderRulesAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    await updateOrderRules(Object.fromEntries(RULE_KEYS.map((k) => [k, str(fd, k).replace(",", ".")])), admin);
    return "Saved. New orders use these rules; orders already placed keep theirs.";
  });
}

export async function exchangeDaysAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    const { changed, days } = await updateExchangeDays({ exchangeDays: str(fd, "exchangeDays") }, admin);
    const label = `${days} day${days === 1 ? "" : "s"}`;
    return changed
      ? `Saved: ${label}. The Returns page shows it now. Orders already delivered keep the period they were delivered with.`
      : `No change: the exchange period is already ${label}.`;
  });
}

export async function paymentsAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    await updatePayments(
      {
        cash: fd.get("cash") === "on",
        momoNumber: str(fd, "momoNumber"),
        momoAccountName: str(fd, "momoAccountName"),
        bankName: str(fd, "bankName"),
        bankAccountNumber: str(fd, "bankAccountNumber"),
        bankAccountName: str(fd, "bankAccountName"),
      },
      admin,
    );
    return "Saved.";
  });
}

export async function zoneAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    const id = str(fd, "id") || null;
    await saveZone(id, { name: str(fd, "name"), feeRwf: str(fd, "feeRwf") }, admin);
    return id ? "Zone saved. Orders already placed keep their fee." : "Zone added.";
  });
}

export async function zoneActiveAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    const to = str(fd, "active");
    if (to !== "yes" && to !== "no") throw new SettingsError("Unknown change.");
    await setZoneActive(str(fd, "id"), to === "yes", admin);
    return to === "yes" ? "Zone switched on." : "Zone switched off: clients can't choose it.";
  });
}

export async function deleteZoneAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    await deleteZone(str(fd, "id"), admin);
    return "Zone deleted.";
  });
}

export async function ordersOpenAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async (admin) => {
    const open = str(fd, "open") === "yes";
    await setOrdersOpen(open, admin);
    return open ? "Online orders are open." : "Online orders are closed. Orders already placed carry on.";
  });
}

/** After a change every session is refused, this one too: log in again with the new password. */
export async function passwordAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const get = (k: string) => {
    const v = fd.get(k);
    return typeof v === "string" ? v : "";
  };
  try {
    await changeAdminPassword(admin.id, { current: get("current"), next: get("next"), confirm: get("confirm") });
  } catch (e) {
    if (e instanceof SettingsError) return { error: e.message };
    console.error("password change failed", e instanceof Error ? e.message : e);
    return { error: "Something went wrong. The password was not changed." };
  }
  await signOut({ redirectTo: "/admin/login?changed=1" });
  return { ok: "Password changed." };
}
