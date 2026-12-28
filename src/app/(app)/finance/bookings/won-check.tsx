import Link from "next/link";
import { STATUS_LABELS } from "@/lib/status";
import type { WonCheck } from "@/server/won";

/** What the last Won check did after the order list sync (src/server/won.ts). */
export function WonCheckPanel({ check }: { check: WonCheck }) {
  const parts = [
    check.won.length ? `${check.won.length} marked Won from the list` : null,
    check.movedBack.length ? `${check.movedBack.length} Setmore meetings moved back from Won` : null,
    check.lostOnList.length ? `${check.lostOnList.length} on the list but marked Lost` : null,
    check.unmatched ? `${check.unmatched} upcoming bookings with no matching lead` : null,
  ].filter(Boolean);
  const links = (ids: string[]) => ids.map((r) => <Link key={r} className="link-action mr-2" href={`/leads?q=${r}`}>{r}</Link>);
  return (
    <details className="-mt-3 mb-5 text-[13px]">
      <summary className="cursor-pointer text-muted">Won check: {parts.length ? parts.join(" · ") : "nothing to change"}</summary>
      <div className="mt-2 space-y-1 text-xs text-muted">
        {check.won.length > 0 && <p>Marked Won: {links(check.won)}</p>}
        {check.movedBack.length > 0 && <p>Moved back (a meeting isn&apos;t a win): {check.movedBack.map((m) => <span key={m.recordId} className="mr-2"><Link className="link-action" href={`/leads?q=${m.recordId}`}>{m.recordId}</Link> to {STATUS_LABELS[m.to]}</span>)}</p>}
        {check.lostOnList.length > 0 && <p>On the list, marked Lost (a person decides): {links(check.lostOnList)}</p>}
        {check.errors.length > 0 && <p className="text-warn">Couldn&apos;t change: {check.errors.map((e) => `${e.recordId} (${e.error})`).join(", ")}</p>}
      </div>
    </details>
  );
}
