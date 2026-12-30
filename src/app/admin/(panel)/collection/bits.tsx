import type { OutfitStatusKey } from "@/lib/collection/admin";

// Shared server-rendered pieces of the Collection admin.

const STATUS = {
  PUBLISHED: { label: "Published", cls: "border-green-300 bg-green-50 text-green-900" },
  DRAFT: { label: "Draft", cls: "border-amber-300 bg-amber-50 text-amber-900" },
  HIDDEN: { label: "Hidden", cls: "border-border bg-background text-muted" },
} as const;

export function StatusBadge({ status }: { status: OutfitStatusKey }) {
  const s = STATUS[status];
  return <span className={`ml-1 rounded-full border px-2 py-0.5 text-xs font-medium ${s.cls}`}>{s.label}</span>;
}

export function Thumb({ photo, name, size = "size-20" }: { photo: { url: string | null; alt: string } | null; name: string; size?: string }) {
  return (
    <div className={`${size} ${size.includes("rounded") ? "" : "rounded-md"} shrink-0 overflow-hidden bg-border/60`}>
      {photo?.url ? (
        // eslint-disable-next-line @next/next/no-img-element -- small admin thumbnail
        <img src={photo.url} alt={photo.alt} className="size-full object-cover" loading="lazy" />
      ) : (
        <span className="flex size-full items-center justify-center text-xs text-muted" aria-label={`${name}: no photo`}>
          No photo
        </span>
      )}
    </div>
  );
}
