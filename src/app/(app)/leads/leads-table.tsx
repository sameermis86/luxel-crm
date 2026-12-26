"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import type { Status, EventType, Source, LostReason } from "@/db/schema";
import { STATUSES, LOST_REASONS } from "@/db/schema";
import { STATUS_LABELS, LOST_REASON_LABELS } from "@/lib/status";
import { fmtDate, fmtRelative, titleCase } from "@/lib/format";
import { bulkAction, type ActionResult } from "./actions";
import { StatusCell } from "./status-cell";

export interface Row {
  id: string;
  recordId: string;
  firstName: string | null;
  lastName: string | null;
  partnerName: string | null;
  eventType: EventType;
  eventDate: string | null;
  venueName?: string | null;
  venueCity?: string | null;
  source: Source;
  status: Status;
  ownerName: string | null;
  nextFollowUpAt: string | null;
  nextConsultAt?: string | null;
  createdAt: string;
  returningInquiry: boolean;
  duplicateOfId?: string | null;
}

const COLS: { key: string; label: string; sort?: string; cls?: string }[] = [
  { key: "name", label: "Name", sort: "name" },
  { key: "event_date", label: "Event", sort: "event_date" },
  { key: "venue", label: "Venue", sort: "venue" },
  // source is on the lead page and in the filters; the column only shows on very wide screens
  { key: "source", label: "Source", sort: "source", cls: "hidden 2xl:table-cell" },
  { key: "status", label: "Status", sort: "status" },
  { key: "owner", label: "Owner" },
  { key: "next_follow_up", label: "Next step", sort: "next_follow_up" },
];

export function LeadsTable(props: {
  rows: Row[];
  sort: string;
  dir: "asc" | "desc";
  query: string;
  users: { id: string; name: string }[];
  canBulk: boolean;
  /** owners can move a won lead back (undo a mistaken win) */
  canUndoWin?: boolean;
  total: number;
  nowIso: string;
}) {
  const { rows, sort, dir, query } = props;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const now = new Date(props.nowIso);
  const sortHref = (key: string) => {
    const s = new URLSearchParams(query);
    s.set("sort", key);
    s.set("dir", sort === key && dir === "desc" ? "asc" : "desc");
    return `/leads?${s}`;
  };
  const toggle = (id: string) => {
    setAllMatching(false);
    setSelected((prev) => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  };
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));

  return (
    <div className="space-y-2">
      {props.canBulk && (selected.size > 0 || allMatching) && (
        <BulkBar
          ids={[...selected]}
          allMatching={allMatching}
          query={query}
          total={props.total}
          pageCount={rows.length}
          onSelectAllMatching={() => setAllMatching(true)}
          users={props.users}
          onDone={() => {
            setSelected(new Set());
            setAllMatching(false);
          }}
        />
      )}
      {/* phones: a stacked list (the table needs ~1000px) */}
      <ul className="card divide-y divide-edge md:hidden">
        {rows.length === 0 && <li className="px-4 py-12 text-center text-sm text-muted">No leads match these filters.</li>}
        {rows.map((r) => {
          const overdue = r.nextFollowUpAt && new Date(r.nextFollowUpAt) < now && !["won", "lost", "unqualified", "not_reachable"].includes(r.status);
          return (
            <li key={r.id} className="px-4 py-3.5">
              <div className="flex items-start justify-between gap-3">
                <Link href={`/leads/${r.id}`} className="min-w-0">
                  <span className="block truncate font-medium">{[r.firstName, r.lastName].filter(Boolean).join(" ") || "(no name)"}{r.partnerName && <span className="font-normal text-muted"> &amp; {r.partnerName}</span>}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted">
                    <span className="font-mono">{r.recordId}</span> · {titleCase(r.eventType)} · {fmtDate(r.eventDate)}
                  </span>
                  {(r.venueName || r.venueCity) && <span className="mt-0.5 block truncate text-xs text-muted">{[r.venueName, r.venueCity].filter(Boolean).join(", ")}</span>}
                </Link>
                <StatusCell leadId={r.id} recordId={r.recordId} status={r.status} readOnly={!!r.duplicateOfId} canUndoWin={props.canUndoWin} />
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                <span>{r.ownerName ?? "Unassigned"}</span>
                <span className={overdue ? "font-medium text-bloom-strong" : ""}>Follow-up {r.nextFollowUpAt ? fmtRelative(r.nextFollowUpAt, now) : "none"}</span>
                {r.nextConsultAt && <span className="text-stem-strong">Consult {new Date(r.nextConsultAt).toLocaleDateString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric" })}</span>}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="card hidden overflow-x-auto md:block">
        <table className="w-full min-w-[760px] border-collapse">
          <thead className="sticky top-0 z-10 border-b border-edge bg-card-2">
            <tr>
              {props.canBulk && (
                <th className="th w-8">
                  <input
                    type="checkbox"
                    aria-label="Select all on this page"
                    checked={allOnPage}
                    onChange={() => setSelected(allOnPage ? new Set() : new Set(rows.map((r) => r.id)))}
                  />
                </th>
              )}
              {COLS.map((c) => (
                <th key={c.key} className={`th ${c.cls ?? ""}`} aria-sort={c.sort && sort === c.sort ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                  {c.sort ? (
                    <Link href={sortHref(c.sort)} className="hover:text-ink">
                      {c.label}
                      {sort === c.sort ? (dir === "asc" ? " ↑" : " ↓") : ""}
                    </Link>
                  ) : (
                    c.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-edge">
            {rows.length === 0 && (
              <tr>
                <td colSpan={COLS.length + 1} className="td py-16 text-center text-muted">
                  No leads match these filters. Try clearing one, or search by name.
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const overdue = r.nextFollowUpAt && new Date(r.nextFollowUpAt) < now && !["won", "lost", "unqualified", "not_reachable"].includes(r.status);
              return (
                <tr key={r.id} className="transition-colors duration-100 hover:bg-card-2">
                  {props.canBulk && (
                    <td className="td">
                      <input type="checkbox" aria-label={`Select ${r.recordId}`} checked={allMatching || selected.has(r.id)} onChange={() => toggle(r.id)} />
                    </td>
                  )}
                  <td className="td min-w-[180px]">
                    <Link href={`/leads/${r.id}`} className="block font-medium whitespace-nowrap transition-colors hover:text-bloom-strong">
                      {[r.firstName, r.lastName].filter(Boolean).join(" ") || "(no name)"}
                    </Link>
                    <span className="block text-xs whitespace-nowrap text-muted">
                      <span className="font-mono">{r.recordId}</span>{r.partnerName && <> · &amp; {r.partnerName}</>}
                    </span>
                  </td>
                  <td className="td whitespace-nowrap">
                    {fmtDate(r.eventDate)}
                    <div className="text-xs text-muted">{titleCase(r.eventType)}</div>
                  </td>
                  <td className="td max-w-[200px]">
                    {r.venueName || r.venueCity ? (
                      <>
                        <span className="block truncate" title={r.venueName ?? undefined}>{r.venueName ?? <span className="text-muted">Venue TBD</span>}</span>
                        {r.venueCity && <span className="block truncate text-xs text-muted">{r.venueCity}</span>}
                      </>
                    ) : <span className="text-muted">—</span>}
                  </td>
                  <td className="td hidden whitespace-nowrap 2xl:table-cell">{titleCase(r.source)}</td>
                  <td className="td"><StatusCell leadId={r.id} recordId={r.recordId} status={r.status} readOnly={!!r.duplicateOfId} canUndoWin={props.canUndoWin} /></td>
                  <td className="td whitespace-nowrap">{r.ownerName?.split(" ")[0] ?? <span className="text-muted">Unassigned</span>}</td>
                  <td className="td whitespace-nowrap tabular">
                    {r.nextConsultAt ? (
                      <span className="chip border-stem/25 bg-stem-soft text-stem-strong" title="Consultation booked in Setmore">
                        Consult {new Date(r.nextConsultAt).toLocaleString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      </span>
                    ) : r.nextFollowUpAt ? (
                      <span className={overdue ? "font-medium text-bloom" : ""} title={overdue ? "Follow-up overdue" : "Next follow-up"}>
                        {overdue ? "Overdue · " : "Follow up "}{fmtRelative(r.nextFollowUpAt, now)}
                      </span>
                    ) : <span className="text-muted">No next step</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function BulkBar(props: {
  ids: string[];
  allMatching: boolean;
  query: string;
  total: number;
  pageCount: number;
  users: { id: string; name: string }[];
  onSelectAllMatching: () => void;
  onDone: () => void;
}) {
  const [op, setOp] = useState<"assign" | "status" | "follow_up">("assign");
  const [status, setStatus] = useState<Status>("contacted");
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(async (prev, fd) => {
    const r = await bulkAction(prev, fd);
    if (r.ok) props.onDone();
    return r;
  }, null);
  const count = props.allMatching ? props.total : props.ids.length;
  return (
    <form action={action} className="sticky top-16 z-20 flex flex-wrap items-end gap-3 rounded-xl border border-ink bg-ink p-3 text-sm text-white shadow-lg lg:top-4 [&_.label]:text-white/70 [&_.input]:text-ink">
      {props.allMatching ? (
        <input type="hidden" name="scope" value="filter" />
      ) : (
        props.ids.map((id) => <input key={id} type="hidden" name="ids" value={id} />)
      )}
      <input type="hidden" name="query" value={props.query} />
      <div className="font-medium">
        {count} selected
        {!props.allMatching && props.ids.length === props.pageCount && props.total > props.pageCount && (
          <button type="button" className="ml-2 text-white/80 underline underline-offset-2 hover:text-white" onClick={props.onSelectAllMatching}>
            Select all {props.total} matching
          </button>
        )}
      </div>
      <div>
        <label className="label" htmlFor="bulk-op">Action</label>
        <select id="bulk-op" name="op" className="input" value={op} onChange={(e) => setOp(e.target.value as any)}>
          <option value="assign">Assign to…</option>
          <option value="status">Change status…</option>
          <option value="follow_up">Set follow-up…</option>
        </select>
      </div>
      {op === "assign" && (
        <div>
          <label className="label" htmlFor="bulk-owner">Owner</label>
          <select id="bulk-owner" name="ownerId" className="input">
            <option value="">Unassigned</option>
            {props.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
      )}
      {op === "status" && (
        <>
          <div>
            <label className="label" htmlFor="bulk-status">Status</label>
            <select id="bulk-status" name="status" className="input" value={status} onChange={(e) => setStatus(e.target.value as Status)}>
              {STATUSES.filter((s) => s !== "won").map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
            </select>
          </div>
          {status === "lost" && (
            <div>
              <label className="label" htmlFor="bulk-lost">Lost reason</label>
              <select id="bulk-lost" name="lostReason" className="input">
                {LOST_REASONS.map((r: LostReason) => <option key={r} value={r}>{LOST_REASON_LABELS[r]}</option>)}
              </select>
            </div>
          )}
          {status === "unqualified" && (
            <div>
              <label className="label" htmlFor="bulk-unq">Reason</label>
              <input id="bulk-unq" name="unqualifiedReason" className="input" required />
            </div>
          )}
        </>
      )}
      {op === "follow_up" && (
        <>
          <div>
            <label className="label" htmlFor="bulk-due">Due</label>
            <input id="bulk-due" type="datetime-local" name="dueAt" className="input" required />
          </div>
          <div>
            <label className="label" htmlFor="bulk-note">Note</label>
            <input id="bulk-note" name="note" className="input" />
          </div>
        </>
      )}
      <button className="btn border-white bg-white text-ink hover:bg-paper" disabled={pending}>{pending ? "Working…" : "Apply"}</button>
      <button type="button" className="btn-ghost text-white hover:bg-white/10" onClick={props.onDone}>Cancel</button>
      {state && <span className={state.ok ? "text-stem" : "text-bloom"}>{state.ok ? state.message : state.error}</span>}
    </form>
  );
}
