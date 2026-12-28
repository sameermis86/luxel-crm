"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { STATUS_LABELS } from "@/lib/status";
import type { Status } from "@/db/schema";
import type { WonCheck } from "@/server/won";
import { moveBackFromWonAction } from "../actions";

type Pending = { leadId: string; recordId: string; to: Status; name: string; eventDate: string | null };

/** What the last Won check did, and the Wons made by a sync that aren't on the order list (an owner moves them back). */
export function WonCheckPanel({ check, pending, canMove }: { check: WonCheck; pending: Pending[]; canMove: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const move = (ids: string[]) => start(async () => {
    setMsg(null);
    const r = await moveBackFromWonAction(ids);
    setMsg(r.ok ? `${r.moved} moved back` : r.error);
    router.refresh();
  });
  const summary = [
    check.won.length ? `${check.won.length} marked Won from the list` : null,
    pending.length ? `${pending.length} Won but not on the list` : null,
    check.lostOnList.length ? `${check.lostOnList.length} on the list but marked Lost` : null,
    check.unmatched ? `${check.unmatched} booked rows with no matching lead` : null,
  ].filter(Boolean);

  return (
    <section aria-labelledby="won-check" className={`mb-6 ${pending.length ? "card py-3" : ""}`}>
      <h2 id="won-check" className="text-[13px] font-semibold">Won check <span className="font-normal text-muted">· {summary.length ? summary.join(" · ") : "every Won lead is on the list"}</span></h2>
      {pending.length > 0 && (
        <>
          <ul className="mt-2 divide-y divide-rule border-y border-rule">
            {pending.map((p) => (
              <li key={p.leadId} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-[13px]">
                <Link href={`/leads/${p.leadId}`} className="min-w-0 flex-1 hover:text-accent">
                  <span className="font-medium">{p.name}</span>
                  <span className="ml-2 text-xs text-muted tabular">{p.recordId}{p.eventDate ? ` · ${p.eventDate}` : ""}</span>
                </Link>
                {canMove && <button type="button" className="btn btn-sm max-sm:h-11" disabled={busy} onClick={() => move([p.leadId])}>Move back to {STATUS_LABELS[p.to]}</button>}
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted">
            {canMove ? <button type="button" className="btn btn-sm max-sm:h-11" disabled={busy} onClick={() => move(pending.map((p) => p.leadId))}>Move all {pending.length} back</button> : <span>An owner can move these back.</span>}
            <span>Made Won by a sync, not by a person. Clients booked before 2026 aren&apos;t on this list: keep those Won.</span>
            {msg && <span role="status" className="font-semibold text-ink">{msg}</span>}
          </div>
        </>
      )}
      {check.lostOnList.length > 0 && <p className="mt-2 text-xs text-muted">On the list but marked Lost: {check.lostOnList.map((r) => <Link key={r} className="link-action mr-2" href={`/leads?q=${r}`}>{r}</Link>)}</p>}
      {check.errors.length > 0 && <p className="mt-1 text-xs text-warn">Couldn&apos;t change: {check.errors.map((e) => `${e.recordId} (${e.error})`).join(", ")}</p>}
    </section>
  );
}
