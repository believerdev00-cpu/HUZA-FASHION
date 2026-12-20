"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import type { ActionResult } from "@/lib/admin/admin-action";
import { saveEmployeeAction, setActiveAction } from "./actions";

const input = "w-full rounded-md border border-border bg-surface px-3 py-3 text-base outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

function Submit({ children, tone = "brand" }: { children: string; tone?: "brand" | "plain" }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={"rounded-md px-5 py-3 font-semibold disabled:opacity-60 " + (tone === "brand" ? "bg-brand text-brand-foreground" : "border border-border bg-surface")}
    >
      {pending ? "Saving…" : children}
    </button>
  );
}

function Result({ state }: { state: ActionResult }) {
  if (state.error) return <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-red-800">{state.error}</p>;
  if (state.ok) return <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-green-900">✓ {state.ok}</p>;
  return null;
}

type Employee = { id: string; name: string; jobTitle: string; phone: string | null; notes: string | null };

/** Add a new employee (no id) or edit one. */
export function EmployeeForm({ employee, onDone }: { employee?: Employee; onDone?: () => void }) {
  const [formKey, setFormKey] = useState(0);
  const [state, action] = useActionState<ActionResult, FormData>(async (prev, fd) => {
    const r = await saveEmployeeAction(prev, fd);
    if (r.ok && !employee) setFormKey((k) => k + 1); // empty the "add" form for the next one
    if (r.ok) onDone?.();
    return r;
  }, {});
  return (
    <form key={formKey} action={action} className="grid gap-3">
      {employee && <input type="hidden" name="id" value={employee.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          <span className="font-medium">Name</span>
          <input name="name" required maxLength={100} defaultValue={employee?.name} className={input} />
        </label>
        <label className="grid gap-1">
          <span className="font-medium">Job</span>
          <input name="jobTitle" required maxLength={60} defaultValue={employee?.jobTitle} list="job-titles" className={input} placeholder="Tailor, Delivery…" />
        </label>
      </div>
      <label className="grid gap-1">
        <span className="font-medium">Phone (optional)</span>
        <input name="phone" type="tel" inputMode="tel" maxLength={30} defaultValue={employee?.phone ?? ""} className={input} placeholder="0788 123 456" />
      </label>
      <label className="grid gap-1">
        <span className="font-medium">Notes (optional)</span>
        <textarea name="notes" rows={2} maxLength={500} defaultValue={employee?.notes ?? ""} className={input} />
      </label>
      <datalist id="job-titles">
        <option value="Tailor" />
        <option value="Delivery" />
        <option value="Sales" />
      </datalist>
      <Result state={state} />
      <div>
        <Submit>{employee ? "Save changes" : "Add employee"}</Submit>
      </div>
    </form>
  );
}

export function EditEmployee({ employee }: { employee: Employee }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="rounded-md border border-border px-4 py-2 text-sm font-medium">
        Edit
      </button>
    );
  }
  return (
    <div className="mt-3 grid w-full gap-2">
      <EmployeeForm employee={employee} onDone={() => setOpen(false)} />
      <button type="button" onClick={() => setOpen(false)} className="justify-self-start text-sm text-muted underline underline-offset-4">
        Cancel
      </button>
    </div>
  );
}

export function ActiveToggle({ id, active }: { id: string; active: boolean }) {
  const [state, action] = useActionState<ActionResult, FormData>(setActiveAction, {});
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="active" value={active ? "no" : "yes"} />
      <Submit tone="plain">{active ? "Switch off" : "Switch back on"}</Submit>
      {state.error && <p role="alert" className="text-sm text-red-800">{state.error}</p>}
    </form>
  );
}
