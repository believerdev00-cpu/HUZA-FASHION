import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/orders/status";
import { normalizePhone } from "@/lib/phone";
import { AuditAction } from "@/generated/prisma/enums";

// PERSONNEL: employee records kept by the admin. Employees never log in and
// have no access to the system; the admin shares the admin login with
// trusted people outside the app if needed. Records are switched off, never
// deleted, so old deliveries keep showing who did them.

export class EmployeeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmployeeError";
  }
}

const employeeSchema = z.object({
  name: z.string().trim().min(1, "Enter the name").max(100, "Keep the name under 100 characters"),
  jobTitle: z.string().trim().min(1, "Enter the job, e.g. Tailor or Delivery").max(60, "Keep the job under 60 characters"),
  phone: z.string().trim().max(30).optional(),
  notes: z.string().trim().max(500, "Keep notes under 500 characters").optional(),
});

export type EmployeeInput = z.input<typeof employeeSchema>;

function parse(input: EmployeeInput) {
  const parsed = employeeSchema.safeParse(input);
  if (!parsed.success) throw new EmployeeError(parsed.error.issues[0]?.message ?? "Check the details.");
  const { name, jobTitle, phone, notes } = parsed.data;
  let e164: string | null = null;
  if (phone) {
    e164 = normalizePhone(phone);
    if (!e164) throw new EmployeeError("Enter a valid phone number, e.g. 0788 123 456.");
  }
  return { name, jobTitle, phone: e164, notes: notes || null };
}

export async function createEmployee(input: EmployeeInput, admin: Actor) {
  const data = parse(input);
  return db().$transaction(async (tx) => {
    const e = await tx.employee.create({ data, select: { id: true } });
    await audit(tx, { action: AuditAction.STAFF_CHANGED, staffId: admin.id, targetId: e.id, detail: `Employee added (${data.jobTitle})` });
    return e;
  });
}

export async function updateEmployee(id: string, input: EmployeeInput, admin: Actor) {
  const data = parse(input);
  return db().$transaction(async (tx) => {
    const updated = await tx.employee.updateMany({ where: { id }, data });
    if (updated.count === 0) throw new EmployeeError("Employee not found.");
    await audit(tx, { action: AuditAction.STAFF_CHANGED, staffId: admin.id, targetId: id, detail: `Employee details changed (${data.jobTitle})` });
  });
}

/** Switch a record off (left, on leave…) or back on. Switched-off employees can't be given new deliveries. */
export async function setEmployeeActive(id: string, active: boolean, admin: Actor) {
  return db().$transaction(async (tx) => {
    const updated = await tx.employee.updateMany({ where: { id, active: !active }, data: { active } });
    if (updated.count === 0) throw new EmployeeError(active ? "This employee is already active." : "This employee is already switched off.");
    await audit(tx, { action: AuditAction.STAFF_CHANGED, staffId: admin.id, targetId: id, detail: active ? "Employee switched back on" : "Employee switched off" });
  });
}

export async function listEmployees() {
  return db().employee.findMany({
    select: { id: true, name: true, jobTitle: true, phone: true, notes: true, active: true, _count: { select: { deliveries: true } } },
    orderBy: [{ active: "desc" }, { name: "asc" }],
  });
}
