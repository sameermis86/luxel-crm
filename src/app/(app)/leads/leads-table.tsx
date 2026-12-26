"use client";

import Link from "next/link";
import { Fragment, useActionState, useState } from "react";
import type { Status, EventType, Source, LostReason } from "@/db/schema";
import { STATUSES, LOST_REASONS } from "@/db/schema";
import { STATUS_LABELS, LOST_REASON_LABELS } from "@/lib/status";
import { fmtRelative, titleCase } from "@/lib/format";
import { StatusMark } from "@/components/badges";
import { bulkAction, type ActionResult } from "./actions";
import { StatusCell } from "./status-cell";

export interface Row {
  id: string;
  recordId: string;
  firstName: string | null;
  lastName: string | null;
  partnerName: string | null;
  phone?: string | null;
  eventType: EventType;
  eventDate: string | null;
  venueName?: string | null;
  venueCity?: string | null;
  source: Source;
  status: Status;
  ownerName: string | null;
  nextFollowUpAt: string | null;
  nextConsultAt?: string | null;
  lastContactedAt?: string | null;
  createdAt: string;
  returningInquiry: boolean;
  duplicateOfId?: string | null;
  quoteValue?: number | null;
  estimateTotal?: number | null;
  budgetMin?: number | null;
  budgetMax?: number | null;
}

/** How full a date is: booked events (ops board + won) and open quotes on it. */
export type DateLoad = Record<string, { booked: number; quotes: number; busy: boolean }>;

const COLS: { key: string; label: string; sort?: string; cls?: string }[] = [
  { key: "event_date", label: "Event date", sort: "event_date" },
  { key: "name", label: "Client", sort: "name" },
  { key: "venue", label: "Venue", sort: "venue", cls: "max-lg:hidden" },
  { key: "value", label: "Value", cls: "text-right" },
  { key: "status", label: "Stage", sort: "status" },
  { key: "next_follow_up", label: "Next step", sort: "next_follow_up" },
  { key: "last", label: "Last contact", cls: "text-right max-xl:hidden" },
  { key: "owner", label: "Owner", cls: "max-xl:hidden" },
];

const CLOSED: Status[] = ["won", "lost", "unqualified", "not_reachable"];
const TZ = "America/Toronto";
const name = (r: Row) => [r.firstName, r.lastName].filter(Boolean).join(" ") || "No name given";
const cad = (n: number) => n >= 10_000 ? `$${(n / 1000).toFixed(n % 1000 ? 1 : 0)}k` : `$${n.toLocaleString("en-CA", { maximumFractionDigits: 0 })}`;
const money = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });

/** Quote if sent, else the website estimate, else the budget range they gave. Missing is said plainly. */
export function leadValue(r: Row): { text: string; kind: "quote" | "estimate" | "budget" | "none" } {
  if (r.quoteValue) return { text: money(r.quoteValue), kind: "quote" };
  if (r.estimateTotal) return { text: money(r.estimateTotal), kind: "estimate" };
  if (r.budgetMin || r.budgetMax) return { text: r.budgetMin && r.budgetMax ? `${cad(r.budgetMin)}–${cad(r.budgetMax)}` : cad((r.budgetMin ?? r.budgetMax)!), kind: "budget" };
  return { text: "No budget", kind: "none" };
}

function daysSince(iso: string | null | undefined, now: Date) {
  if (!iso) return null;
  return Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000));
}

function nextStepText(r: Row, now: Date): { text: string; overdue: boolean } {
  if (r.nextConsultAt) return { text: `Consult ${new Date(r.nextConsultAt).toLocaleString("en-CA", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`, overdue: false };
  if (!r.nextFollowUpAt) return { text: CLOSED.includes(r.status) ? "—" : "No next step set", overdue: false };
  const overdue = new Date(r.nextFollowUpAt) < now && !CLOSED.includes(r.status);
  return { text: overdue ? `Overdue ${fmtRelative(r.nextFollowUpAt, now).replace(/ ago$/, "")}` : `Follow up ${fmtRelative(r.nextFollowUpAt, now)}`, overdue };
}

const parts = (d: string) => {
  const dt = new Date(d + "T12:00:00Z");
  return {
    wd: dt.toLocaleDateString("en-CA", { weekday: "short", timeZone: "UTC" }),
    day: dt.toLocaleDateString("en-CA", { day: "numeric", timeZone: "UTC" }),
    mon: dt.toLocaleDateString("en-CA", { month: "short", timeZone: "UTC" }),
    year: dt.getUTCFullYear(),
    month: dt.toLocaleDateString("en-CA", { month: "long", year: "numeric", timeZone: "UTC" }),
  };
};

function LoadLine({ load, self }: { load?: DateLoad[string]; self: Status }) {
  if (!load) return null;
  // don't count this lead against itself
  const booked = load.booked - (self === "won" ? 1 : 0);
  const quotes = load.quotes - (self === "proposal_sent" ? 1 : 0);
  if (booked <= 0 && quotes <= 0) return null;
  return (
    <span className={`block text-xs ${load.busy ? "font-semibold text-ink" : "text-muted"}`}>
      {load.busy ? "Date full · " : ""}{[booked > 0 && `${booked} booked`, quotes > 0 && `${quotes} quoted`].filter(Boolean).join(", ")}
    </span>
  );
}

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
  dateLoad?: DateLoad;
  emptyHref?: string;
}) {
  const { rows, sort, dir, query } = props;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const now = new Date(props.nowIso);
  const load = props.dateLoad ?? {};
  const byDate = sort === "event_date";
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
  const cols = COLS.length + (props.canBulk ? 1 : 0);
  const empty = (
    <div className="py-16 text-center">
      <p className="font-semibold">No leads match these filters.</p>
      <p className="mt-1 text-[13px] text-muted">Search by name, email, phone or LX number, or <Link href={props.emptyHref ?? "/leads"} className="text-accent underline underline-offset-2">clear the filters</Link>.</p>
    </div>
  );

  return (
    <div>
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

      {/* phones: one row per lead, date first; tap the row to open, call from the row */}
      <ul className="-mx-4 border-t border-rule md:hidden">
        {rows.length === 0 && <li>{empty}</li>}
        {rows.map((r, i) => {
          const p = r.eventDate ? parts(r.eventDate) : null;
          const prev = rows[i - 1]?.eventDate;
          const newMonth = byDate && p && (!prev || parts(prev).month !== p.month);
          const step = nextStepText(r, now);
          const v = leadValue(r);
          return (
            <li key={r.id}>
              {newMonth && <p className="border-b border-rule bg-surface-2 px-4 py-1.5 text-xs font-semibold text-muted">{p!.month}</p>}
              <div className="flex items-stretch border-b border-rule">
                <Link href={`/leads/${r.id}`} className="flex min-w-0 flex-1 gap-3 py-3 pl-4 pr-2 active:bg-surface-2">
                  <span className="w-11 shrink-0 text-center leading-tight tabular">
                    {p ? (
                      <>
                        <span className="block text-xs text-muted">{p.wd}</span>
                        <span className="block text-[20px] font-semibold">{p.day}</span>
                        <span className="block text-xs text-muted">{p.mon}</span>
                      </>
                    ) : <span className="block pt-2 text-xs text-muted">No date</span>}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-semibold">{name(r)}</span>
                      <span className={`shrink-0 text-[13px] tabular ${v.kind === "none" ? "text-muted" : ""}`}>{v.kind === "none" ? "—" : v.text}</span>
                    </span>
                    <span className="block truncate text-[13px] text-muted">{[r.venueName ?? "Venue not set", r.venueCity].filter(Boolean).join(", ")}</span>
                    <span className="mt-1 flex items-center gap-1.5 text-[13px]">
                      <StatusMark status={r.status} /><span className="text-muted">{STATUS_LABELS[r.status]}</span>
                      {step.text !== "—" && <><span className="text-muted">·</span>
                      <span className={`truncate ${step.overdue ? "font-semibold text-warn" : "text-muted"}`}>{step.text}</span></>}
                    </span>
                    {p && <LoadLine load={load[r.eventDate!]} self={r.status} />}
                  </span>
                </Link>
                {!r.phone && <span className="w-14 shrink-0 border-l border-rule" aria-hidden />}
                {r.phone && (
                  <a href={`tel:${r.phone}`} className="flex w-14 shrink-0 items-center justify-center border-l border-rule text-[13px] font-semibold text-accent active:bg-surface-2" aria-label={`Call ${name(r)}`}>Call</a>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {/* desktop: the order book. Event date carries the most weight. */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse">
          <thead className="sticky top-0 z-10 bg-surface">
            <tr className="border-y border-rule">
              {props.canBulk && (
                <th className="th w-8 pr-0">
                  <input type="checkbox" aria-label="Select all on this page" checked={allOnPage} onChange={() => setSelected(allOnPage ? new Set() : new Set(rows.map((r) => r.id)))} />
                </th>
              )}
              {COLS.map((c) => (
                <th key={c.key} className={`th ${c.cls ?? ""}`} aria-sort={c.sort && sort === c.sort ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                  {c.sort ? (
                    <Link href={sortHref(c.sort)} className={`inline-flex items-center gap-1 hover:text-ink ${sort === c.sort ? "text-ink" : ""}`}>
                      {c.label}<span aria-hidden className="w-2 text-accent">{sort === c.sort ? (dir === "asc" ? "↑" : "↓") : ""}</span>
                    </Link>
                  ) : c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={cols}>{empty}</td></tr>}
            {rows.map((r, i) => {
              const p = r.eventDate ? parts(r.eventDate) : null;
              const prevDate = rows[i - 1]?.eventDate;
              const newMonth = byDate && p && (!prevDate || parts(prevDate).month !== p.month);
              const sameDayAsPrev = byDate && !!r.eventDate && prevDate === r.eventDate;
              const step = nextStepText(r, now);
              const v = leadValue(r);
              const since = daysSince(r.lastContactedAt, now);
              const sel = allMatching || selected.has(r.id);
              return (
                <Fragment key={r.id}>
                  {newMonth && (
                    <tr><td colSpan={cols} className="border-b border-rule bg-surface-2 px-3 py-1.5 text-xs font-semibold text-muted">{p!.month}</td></tr>
                  )}
                  <tr className={`border-b border-rule align-top ${sel ? "bg-accent-soft" : "hover:bg-surface-2"}`}>
                    {props.canBulk && (
                      <td className="td pr-0">
                        <input type="checkbox" aria-label={`Select ${r.recordId}`} checked={sel} onChange={() => toggle(r.id)} />
                      </td>
                    )}
                    <td className="td w-[150px] whitespace-nowrap tabular">
                      {p ? (
                        <>
                          <span className={`text-[15px] font-semibold ${sameDayAsPrev ? "text-muted" : ""}`}>
                            <span className="inline-block w-9 font-normal text-muted">{p.wd}</span>{p.mon} {p.day}
                          </span>
                          {p.year !== now.getFullYear() && !byDate && <span className="ml-1 text-xs text-muted">{p.year}</span>}
                          <LoadLine load={load[r.eventDate!]} self={r.status} />
                        </>
                      ) : <span className="text-muted">No date yet</span>}
                    </td>
                    <td className="td min-w-[170px]">
                      <Link href={`/leads/${r.id}`} className="font-semibold hover:text-accent hover:underline">{name(r)}</Link>
                      {r.partnerName && <span className="text-muted"> &amp; {r.partnerName}</span>}
                      <span className="block text-xs text-muted">{titleCase(r.eventType)} · <span className="font-mono">{r.recordId}</span></span>
                    </td>
                    <td className="td max-w-[220px] max-lg:hidden">
                      {r.venueName ? <span className="block truncate" title={r.venueName}>{r.venueName}</span> : <span className="text-muted">Not set</span>}
                      {r.venueCity && <span className="block truncate text-xs text-muted">{r.venueCity}</span>}
                    </td>
                    <td className="td text-right whitespace-nowrap tabular">
                      <span className={v.kind === "none" ? "text-muted" : v.kind === "quote" ? "font-semibold" : ""}>{v.text}</span>
                      {v.kind !== "none" && <span className="block text-xs text-muted">{v.kind}</span>}
                    </td>
                    <td className="td"><StatusCell leadId={r.id} recordId={r.recordId} status={r.status} readOnly={!!r.duplicateOfId} canUndoWin={props.canUndoWin} /></td>
                    <td className={`td whitespace-nowrap tabular ${step.overdue ? "font-semibold text-warn" : step.text === "No next step set" || step.text === "—" ? "text-muted" : ""}`}>{step.text}</td>
                    <td className="td text-right whitespace-nowrap tabular max-xl:hidden">
                      {since == null ? <span className="text-muted">Never</span> : since === 0 ? "Today" : <>{since}<span className="text-muted"> d</span></>}
                    </td>
                    <td className="td whitespace-nowrap max-xl:hidden">{r.ownerName?.split(" ")[0] ?? <span className="text-muted">Nobody</span>}</td>
                  </tr>
                </Fragment>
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
    <form action={action} className="panel sticky top-16 z-20 mb-3 flex flex-wrap items-end gap-3 p-3 text-sm lg:top-4">
      {props.allMatching ? (
        <input type="hidden" name="scope" value="filter" />
      ) : (
        props.ids.map((id) => <input key={id} type="hidden" name="ids" value={id} />)
      )}
      <input type="hidden" name="query" value={props.query} />
      <div className="font-semibold">
        {count} selected
        {!props.allMatching && props.ids.length === props.pageCount && props.total > props.pageCount && (
          <button type="button" className="ml-2 font-normal text-accent underline underline-offset-2" onClick={props.onSelectAllMatching}>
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
      <button className="btn-primary" disabled={pending}>{pending ? "Working…" : "Apply"}</button>
      <button type="button" className="btn-ghost" onClick={props.onDone}>Cancel</button>
      {state && <span role="status" className={state.ok ? "text-ink" : "font-semibold text-accent"}>{state.ok ? state.message : state.error}</span>}
    </form>
  );
}
