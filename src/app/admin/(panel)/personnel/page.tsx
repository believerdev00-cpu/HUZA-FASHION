import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth/admin";
import { listEmployees } from "@/lib/admin/employees";
import { ActiveToggle, EditEmployee, EmployeeForm } from "./forms";

export const metadata: Metadata = { title: "Personnel" };

export default function PersonnelPage() {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Personnel />
    </Suspense>
  );
}

async function Personnel() {
  await connection();
  await requireAdmin();
  const employees = await listEmployees();

  return (
    <>
      <h1 className="font-semibold">Personnel</h1>
      <p className="mt-1 text-muted">
        Records of the people who work with Huza, used to choose who delivers an order. They do not log in: only the admin account does.
      </p>

      {employees.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-border bg-surface shadow-card p-6 text-center text-muted">No employees yet. Add the first one below.</p>
      ) : (
        <ul className="mt-6 grid gap-3">
          {employees.map((e) => (
            <li key={e.id} className={"rounded-2xl border border-border bg-surface shadow-card p-4 " + (e.active ? "" : "opacity-70")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">
                    {e.name} <span className="font-normal text-muted">· {e.jobTitle}</span>
                    {!e.active && <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-xs">Switched off</span>}
                  </p>
                  {e.phone && (
                    <a href={`tel:${e.phone}`} className="text-sm underline underline-offset-4">
                      {e.phone}
                    </a>
                  )}
                  {e.notes && <p className="mt-1 whitespace-pre-line text-sm text-muted">{e.notes}</p>}
                  <p className="mt-1 text-sm text-muted">{e._count.deliveries} deliveries</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <ActiveToggle id={e.id} active={e.active} />
                </div>
              </div>
              <EditEmployee employee={e} />
            </li>
          ))}
        </ul>
      )}

      <section aria-labelledby="add" className="mt-10 rounded-2xl border border-border bg-surface shadow-card p-4">
        <h2 id="add" className="mb-3 text-lg font-semibold">
          Add an employee
        </h2>
        <EmployeeForm />
      </section>
    </>
  );
}
