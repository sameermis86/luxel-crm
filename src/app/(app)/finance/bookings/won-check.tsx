import Link from "next/link";
import { STATUS_LABELS } from "@/lib/status";
import type { WonCheck } from "@/server/won";
import { MarkWonButton } from "./mark-won";

/** What the last Won check did after the order list sync (src/server/won.ts). */
export function WonCheckPanel({ check }: { check: WonCheck }) {
  const parts = [
    check.onListNotWon?.length ? `${check.onListNotWon.length} booked on the list but not Won in the CRM` : null,
    check.movedBack.length ? `${check.movedBack.length} Setmore meetings moved back from Won` : null,
    check.lostOnList.length ? `${check.lostOnList.length} on the list but marked Lost` : null,
    check.unmatched ? `${check.unmatched} upcoming bookings with no matching lead` : null,
  ].filter(Boolean);
  const links = (ids: string[]) => ids.map((r) => <Link key={r} className="link-action mr-2" href={`/leads?q=${r}`}>{r}</Link>);
  return (
    <details className="-mt-3 mb-5 text-[13px]">
      <summary className="cursor-pointer text-muted">Won check: {parts.length ? parts.join(" · ") : "nothing to change"}</summary>
      <div className="mt-2 space-y-1 text-xs text-muted">
        {(check.onListNotWon?.length ?? 0) > 0 && <p>Booked on the list, not Won (no Goodshuffle Signed / Action Needed yet): {links(check.onListNotWon!)}</p>}
        {check.movedBack.length > 0 && <p>Moved back (a Setmore meeting isn&apos;t a win): {check.movedBack.map((m) => <span key={m.recordId} className="mr-2"><Link className="link-action" href={`/leads?q=${m.recordId}`}>{m.recordId}</Link> to {STATUS_LABELS[m.to]}</span>)}</p>}
        {check.lostOnList.length > 0 && <p>On the list, marked Lost (a person decides): {links(check.lostOnList)}</p>}
        {check.errors.length > 0 && <p className="text-warn">Couldn&apos;t change: {check.errors.map((e) => `${e.recordId} (${e.error})`).join(", ")}</p>}
      </div>
    </details>
  );
}

type Review = { id: string; recordId: string; firstName: string | null; lastName: string | null; partnerName: string | null; eventDate: string | null; status: string; nearby: string[]; likely: { client: string; eventDate: string } | null };

/** Leads the Won check moved back (not found on the order list). If one is a booked client written differently on the sheet, open it and mark it Won. */
export function MovedBackReview({ leads: all, canWin }: { leads: Review[]; canWin: boolean }) {
  const leads = [...all.filter((l) => l.likely), ...all.filter((l) => !l.likely)];
  const likely = all.filter((l) => l.likely).length;
  return (
    <details open className="-mt-3 mb-5 text-[13px]">
      <summary className="cursor-pointer text-muted">Moved back from Won by the check, still not Won: <span className="font-semibold text-ink tabular">{leads.length}</span> to check{likely ? <> · <span className="font-semibold text-ink tabular">{likely}</span> look like a booked client spelled differently</> : null}</summary>
      <ul className="mt-2 divide-y divide-rule border-y border-rule">
        {leads.map((l) => (
          <li key={l.id} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5">
            <Link href={`/leads/${l.id}`} className="min-w-0 flex-1 hover:text-accent">
              <span className="font-medium">{[l.firstName, l.lastName].filter(Boolean).join(" ") || "No name given"}{l.partnerName ? ` & ${l.partnerName}` : ""}</span>
              <span className="ml-2 text-xs text-muted tabular">{l.recordId}{l.eventDate ? ` · ${l.eventDate}` : " · no date"} · now {STATUS_LABELS[l.status as keyof typeof STATUS_LABELS] ?? l.status}</span>
            </Link>
            {l.likely ? (
              <span className="flex items-center gap-2 text-xs">
                <span>Likely <span className="font-semibold text-ink">“{l.likely.client}”</span> <span className="text-muted tabular">{l.likely.eventDate}</span></span>
                {canWin && <MarkWonButton leadId={l.id} />}
              </span>
            ) : (
              <span className="text-xs text-muted">{l.nearby.length ? `On the list within a day: ${l.nearby.slice(0, 4).join(", ")}${l.nearby.length > 4 ? "…" : ""}` : "Nothing on the list that day"}</span>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted"><a href="/api/finance/won-review" className="link-action mr-2">Download CSV</a>“Likely” is a close spelling on the list within 2 days. Check it, then Mark Won; nothing changes without a click.</p>
    </details>
  );
}
