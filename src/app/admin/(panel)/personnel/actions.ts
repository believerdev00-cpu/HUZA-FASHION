"use server";

import { runAdminAction, type ActionResult } from "@/lib/admin/admin-action";
import { createEmployee, EmployeeError, setEmployeeActive, updateEmployee } from "@/lib/admin/employees";

// Personnel records. Every action checks the admin login (runAdminAction).

const str = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
};

const input = (fd: FormData) => ({
  name: str(fd, "name"),
  jobTitle: str(fd, "jobTitle"),
  phone: str(fd, "phone") || undefined,
  notes: str(fd, "notes") || undefined,
});

export async function saveEmployeeAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runAdminAction(async (admin) => {
    const id = str(fd, "id");
    if (id) {
      await updateEmployee(id, input(fd), admin);
      return "Saved.";
    }
    await createEmployee(input(fd), admin);
    return "Employee added.";
  });
}

export async function setActiveAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return runAdminAction(async (admin) => {
    const to = str(fd, "active");
    if (to !== "yes" && to !== "no") throw new EmployeeError("Unknown change.");
    await setEmployeeActive(str(fd, "id"), to === "yes", admin);
    return to === "yes" ? "Switched back on." : "Switched off. Past deliveries still show their name.";
  });
}
