"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { mergeVenuesAction, unmergeVenueAction } from "../actions";

type Option = { key: string; name: string; inquiries: number };
type Merged = { key: string; name: string; direct: boolean };

/** Merge other venues into this one (same place, different spelling), and undo past merges. */
export function VenueMerge({ venueKey, venueName, options, merged, canEdit }: { venueKey: string; venueName: string; options: Option[]; merged: Merged[]; canEdit: boolean }) {
  const router = useRouter();
  const [pick, setPick] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const chosen = options.find((o) => o.key === pick);

  const run = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: done } : { ok: false, text: r.error });
      if (r.ok) {
        setPick("");
        router.refresh();
      }
    });

  return (
    <div className="space-y-3 text-sm">
      {merged.length > 0 && (
        <div>
          <p className="label">Also includes</p>
          <ul className="divide-y divide-edge">
            {merged.map((m) => (
              <li key={m.key} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0">{m.name}</span>
                {canEdit && m.direct && (
                  <button type="button" className="btn-ghost btn-sm" disabled={pending} onClick={() => run(() => unmergeVenueAction(m.key), `${m.name} is its own venue again`)}>
                    Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {canEdit && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!chosen) return;
            if (!window.confirm(`Merge "${chosen.name}" into "${venueName}"? Its ${chosen.inquiries} inquir${chosen.inquiries === 1 ? "y" : "ies"} will show here. You can undo this.`)) return;
            run(() => mergeVenuesAction({ from: chosen.key, into: venueKey }), `Merged ${chosen.name} into this venue`);
          }}
        >
          <label className="block">
            <span className="label">Same place as</span>
            <select className="input" value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">Pick a venue to merge in…</option>
              {options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.name} ({o.inquiries})
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-sm" disabled={pending || !chosen}>{pending ? "Merging…" : "Merge into this venue"}</button>
          <p className="hint">Leads aren&apos;t changed; they&apos;re grouped under this venue. Undo any time.</p>
        </form>
      )}
      {msg && <p role="status" className={msg.ok ? "text-stem-strong" : "font-semibold text-ink"}>{msg.text}</p>}
      {!canEdit && merged.length === 0 && <p className="text-muted">No other names merged into this venue.</p>}
    </div>
  );
}
