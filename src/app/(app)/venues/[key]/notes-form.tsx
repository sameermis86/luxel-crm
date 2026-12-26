"use client";

import { useState, useTransition } from "react";
import { saveVenueNotesAction } from "../actions";

type Notes = { name: string; address: string | null; contact: string | null; loadIn: string | null; notes: string | null };

export function VenueNotesForm({ venueKey, initial, canEdit }: { venueKey: string; initial: Notes; canEdit: boolean }) {
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const field = (k: keyof Notes, label: string, rows = 2) => (
    <label className="block">
      <span className="label">{label}</span>
      {rows === 1 ? (
        <input className="input" value={v[k] ?? ""} disabled={!canEdit} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
      ) : (
        <textarea className="input" rows={rows} value={v[k] ?? ""} disabled={!canEdit} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
      )}
    </label>
  );
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await saveVenueNotesAction({ key: venueKey, ...v });
          setMsg(r.ok ? { ok: true, text: "Saved" } : { ok: false, text: r.error });
        });
      }}
    >
      {field("address", "Address", 1)}
      {field("contact", "Venue contact (coordinator, phone)", 2)}
      {field("loadIn", "Load-in & rules (dock, times, open flame, parking)", 3)}
      {field("notes", "Notes (what worked, room tips, setup photos link)", 4)}
      {canEdit && (
        <div className="flex items-center gap-3">
          <button className="btn btn-sm" disabled={pending}>{pending ? "Saving…" : "Save notes"}</button>
          {msg && <span role="status" className={`text-sm ${msg.ok ? "text-stem-strong" : "font-semibold text-ink"}`}>{msg.text}</span>}
        </div>
      )}
    </form>
  );
}
