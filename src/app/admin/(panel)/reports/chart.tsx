// A small server-rendered bar chart (no chart library, no JavaScript sent).
// Bars can be stacked. The same numbers are in a table under it, for screen
// readers and for anyone who wants exact figures.

export type Series = { key: string; label: string; color: string };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function shortLabel(key: string): string {
  const [y, m, d] = key.split("-");
  const month = MONTHS[Number(m) - 1] ?? m;
  return d ? `${Number(d)} ${month}` : `${month} ${y.slice(2)}`;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const f of [1, 2, 2.5, 5, 10]) if (f * p >= v) return f * p;
  return 10 * p;
}

export function BarChart<T extends { key: string }>({
  title,
  rows,
  series,
  format = (n) => n.toLocaleString("en-US"),
  bucketLabel,
}: {
  title: string;
  rows: (T & Record<string, number | string>)[];
  series: Series[];
  format?: (n: number) => string;
  bucketLabel: string;
}) {
  const totals = rows.map((r) => series.reduce((n, s) => n + Number(r[s.key] ?? 0), 0));
  const max = niceMax(Math.max(0, ...totals));
  const W = 640;
  const H = 200;
  const left = 56;
  const bottom = 22;
  const plotW = W - left - 8;
  const plotH = H - bottom - 8;
  const step = plotW / Math.max(rows.length, 1);
  const barW = Math.max(2, Math.min(36, step * 0.7));
  const labelEvery = Math.ceil(rows.length / 8);
  const grand = totals.reduce((a, b) => a + b, 0);

  return (
    <figure className="mt-3">
      <figcaption className="sr-only">{title}</figcaption>
      {series.length > 1 && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-hidden="true">
          {series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span className="inline-block size-3 rounded-sm" style={{ background: s.color }} />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      {grand === 0 ? (
        <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted">Nothing in this period.</p>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${title}. Exact numbers are in the table below.`}>
          {[0, 0.5, 1].map((f) => {
            const y = 8 + plotH * (1 - f);
            return (
              <g key={f}>
                <line x1={left} x2={W - 8} y1={y} y2={y} stroke="var(--border)" />
                <text x={left - 6} y={y + 4} textAnchor="end" fontSize="11" fill="var(--muted)">
                  {format(max * f)}
                </text>
              </g>
            );
          })}
          {rows.map((r, i) => {
            const x = left + i * step + (step - barW) / 2;
            let y = 8 + plotH;
            return (
              <g key={r.key}>
                {series.map((s) => {
                  const v = Number(r[s.key] ?? 0);
                  if (v <= 0) return null;
                  const h = (v / max) * plotH;
                  y -= h;
                  return (
                    <rect key={s.key} x={x} y={y} width={barW} height={h} fill={s.color} rx="1">
                      <title>{`${shortLabel(r.key)} · ${s.label}: ${format(v)}`}</title>
                    </rect>
                  );
                })}
                {i % labelEvery === 0 && (
                  <text x={x + barW / 2} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--muted)">
                    {shortLabel(r.key)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-muted">Show the numbers</summary>
        <div className="mt-2 max-h-72 overflow-auto">
          <table className="w-full text-left tabular-nums">
            <thead>
              <tr className="border-b border-border">
                <th className="py-1 pr-3 font-medium">{bucketLabel}</th>
                {series.map((s) => (
                  <th key={s.key} className="py-1 pr-3 font-medium">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-b border-border">
                  <td className="py-1 pr-3">{r.key}</td>
                  {series.map((s) => (
                    <td key={s.key} className="py-1 pr-3">
                      {format(Number(r[s.key] ?? 0))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
