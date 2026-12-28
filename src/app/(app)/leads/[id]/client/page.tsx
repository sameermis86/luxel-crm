import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { clientFor } from "@/server/client360";
import { listUsers } from "@/server/leads/queries";
import { CLIENT_FILTERS, clientFigures, clientTimeline, type ClientItem, type ClientKind } from "@/lib/client360";
import { dateInTz } from "@/lib/dates";
import { fmtDate, fmtMoney, fullName } from "@/lib/format";
import { StatusPill } from "@/components/badges";
import { describeEvent, fmtVal, type TimelineEvent } from "../timeline";

export const dynamic = "force-dynamic";

const when = (at: string) => (at.length === 10 ? fmtDate(at) : new Date(at).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Toronto" }));

/** Client 360: every inquiry, the contract, invoices, booking, event day and florist pieces for one client, on one timeline. */
export default async function ClientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ f?: string }> }) {
  const { id } = await params;
  const { f } = await searchParams;
  const filter = (CLIENT_FILTERS.find((x) => x.key === f)?.key ?? "all") as ClientKind | "all";
  const data = await withPage(async (tx, p) => {
    const access = { finance: can(p.session, "finance:view"), ops: can(p.session, "ops:view"), floral: can(p.session, "floral:view") };
    const c = await clientFor(tx, id, access);
    const people = c ? Object.fromEntries((await listUsers(tx)).map((u) => [u.id, u.name])) : {};
    return { c, people, access, today: dateInTz(p.now) };
  }, "sales:view");
  const { c, people, access, today } = data;
  if (!c) notFound();

  const sources = {
    ...c,
    leadEvents: c.events
      .filter(({ e }) => !(e.type === "field_changed" && !e.field))
      .map(({ e, actorName, recordId }) => {
        const ev: TimelineEvent = { id: e.id, at: e.at.toISOString(), type: e.type, field: e.field, oldValue: e.oldValue, newValue: e.newValue, payload: e.payload, actorName, actorKind: e.actorKind, recordId };
        const p = (e.payload ?? {}) as { summary?: string };
        const change = e.field && e.type !== "assigned" && !["merged", "follow_up_set"].includes(e.type) ? `${fmtVal(e.field, e.oldValue, people)} → ${fmtVal(e.field, e.newValue, people)}` : null;
        return { id: e.id, at: ev.at, type: e.type, field: e.field, title: describeEvent(ev, people), detail: [p.summary, change, actorName].filter(Boolean).join(" · ") || null, recordId, leadId: e.leadId };
      }),
  };
  const { upcoming, past } = clientTimeline(sources, today);
  const shown = (xs: ClientItem[]) => (filter === "all" ? xs : xs.filter((x) => x.kind === filter));
  const figures = access.finance ? clientFigures(sources) : null;
  const l = c.root;
  const name = [fullName(l), l.partnerName].filter(Boolean).join(" & ") || "No name given";

  return (
    <div className="max-w-6xl">
      <Link href={`/leads/${id}`} className="inline-flex items-center gap-1 text-sm text-muted max-sm:min-h-11 hover:text-ink"><ArrowLeft size={14} /> Lead</Link>
      <header className="mt-2 mb-6">
        <h1 className="text-[length:var(--text-page)] font-semibold tracking-tight">{name}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
          <StatusPill status={l.status} />
          {l.eventDate ? <span className="tabular text-ink">{fmtDate(l.eventDate)}</span> : <span>No date</span>}
          {l.venueName && <span>{l.venueName}</span>}
          <span className="font-mono text-xs">{l.recordId}</span>
        </p>
      </header>

      {figures?.contract != null && (
        <section aria-label="Money" className="mb-6 grid grid-cols-3 gap-3 max-sm:gap-2">
          {[["Contract", figures.contract], ["Paid", figures.paid], ["Owing", figures.owing]].map(([k, v]) => (
            <div key={k as string} className="card py-3">
              <p className="text-xs text-muted">{k}</p>
              <p className={`figure mt-0.5 ${k === "Owing" && (v as number) > 0 ? "text-warn" : k === "Owing" ? "text-em" : ""}`}>{v == null ? "—" : fmtMoney(v as number)}</p>
            </div>
          ))}
          <p className="col-span-3 -mt-1 text-xs text-faint">From {figures.source}</p>
        </section>
      )}

      <div className="grid gap-8 lg:grid-cols-[1fr_300px]">
        <section aria-labelledby="tl" className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id="tl" className="text-[length:var(--text-section)] font-semibold">Timeline</h2>
            <nav aria-label="Filter the timeline" className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1">
              {CLIENT_FILTERS.map((x) => (
                <Link key={x.key} href={x.key === "all" ? `/leads/${id}/client` : `/leads/${id}/client?f=${x.key}`} aria-current={filter === x.key ? "page" : undefined}
                  className={`seg-item inline-flex shrink-0 items-center rounded-[var(--radius-control)] px-2.5 py-1 text-[13px] max-sm:min-h-11 ${filter === x.key ? "border border-ink font-semibold" : "border border-transparent text-muted hover:text-ink"}`}>{x.label}</Link>
              ))}
            </nav>
          </div>
          {shown(upcoming).length > 0 && (
            <>
              <h3 className="mb-1 text-xs font-semibold text-faint">Coming up</h3>
              <Items items={shown(upcoming)} />
              <h3 className="mt-5 mb-1 text-xs font-semibold text-faint">So far</h3>
            </>
          )}
          {shown(past).length ? <Items items={shown(past)} /> : <p className="py-4 text-[13px] text-muted">Nothing here yet. <Link href={`/leads/${id}/client`} className="link-action">Show everything</Link></p>}
        </section>

        <aside aria-label="Records" className="min-w-0 space-y-5 text-[13px]">
          <Block title="Inquiries">
            <Row href={`/leads/${l.id}`} main={l.recordId} meta={l.eventDate ? fmtDate(l.eventDate) : "No date"} right={<StatusPill status={l.status} />} />
            {c.others.map((o) => <Row key={o.id} href={`/leads/${o.id}`} main={o.recordId} meta={o.eventDate ? fmtDate(o.eventDate) : "No date"} right={<StatusPill status={o.status} />} />)}
            {c.others.length === 0 && <p className="py-1 text-xs text-faint">No other inquiries with this email or phone.</p>}
          </Block>
          {access.finance && (
            <Block title="Money">
              {c.contract ? <Row main={`Goodshuffle #${c.contract.project}`} meta={c.contract.status ?? ""} right={c.contract.total != null ? fmtMoney(c.contract.total) : "—"} /> : <p className="py-1 text-xs text-faint">No Goodshuffle contract yet.</p>}
              {(c.invoices ?? []).filter((i) => i.status !== "DRAFT").map((i) => <Row key={i.id} main={`Invoice ${i.number ?? ""}`} meta={i.status === "PAID" || i.amountDue === 0 ? "Paid" : `${fmtMoney(i.amountDue ?? 0)} due`} right={i.total != null ? fmtMoney(i.total) : "—"} />)}
              {c.booking && <Row href="/finance/bookings" main="Order list" meta={`Matched by date and name${c.booking.bookedOn ? ` · booked ${fmtDate(c.booking.bookedOn)}` : ""}`} right={fmtMoney(c.booking.total)} />}
            </Block>
          )}
          {(access.ops || access.floral) && (
            <Block title="Event">
              {c.opsEvent?.href ? <Row href={c.opsEvent.href} main="Ops event" meta={fmtDate(c.opsEvent.eventDate)} right={c.opsEvent.gone ? "Removed" : ""} /> : access.ops ? <p className="py-1 text-xs text-faint">No signed event yet.</p> : null}
              {c.floral && <Row href={c.floral.href} main="Florist sheet" meta={`${c.floral.pieces} piece${c.floral.pieces === 1 ? "" : "s"}`} right="" />}
            </Block>
          )}
        </aside>
      </div>
    </div>
  );
}

function Items({ items }: { items: ClientItem[] }) {
  return (
    <ol className="divide-y divide-rule border-y border-rule">
      {items.map((x) => {
        const body = (
          <>
            <span className="w-24 shrink-0 text-xs text-muted tabular max-sm:w-[4.5rem]">{when(x.at)}</span>
            <span className="min-w-0 flex-1">
              <span className={`block text-[13px] font-medium ${x.tone === "em" ? "text-em" : x.tone === "warn" ? "text-warn" : ""}`}>{x.title}</span>
              {x.detail && <span className="block truncate text-xs text-muted">{x.detail}</span>}
              <span className="block text-xs text-faint sm:hidden">{x.source}</span>
            </span>
            <span className="chip shrink-0 max-sm:hidden">{x.source}</span>
          </>
        );
        return (
          <li key={x.id}>
            {x.href ? <Link href={x.href} className="flex min-h-11 items-start gap-3 py-2 hover:bg-surface-2">{body}</Link> : <div className="flex min-h-11 items-start gap-3 py-2">{body}</div>}
          </li>
        );
      })}
    </ol>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-1 text-xs font-semibold text-faint">{title}</h2>
      <div className="divide-y divide-rule border-y border-rule">{children}</div>
    </section>
  );
}

function Row({ href, main, meta, right }: { href?: string; main: string; meta: string; right: React.ReactNode }) {
  const inner = (
    <>
      <span className="min-w-0 flex-1"><span className="block font-medium">{main}</span>{meta && <span className="block truncate text-xs text-muted">{meta}</span>}</span>
      <span className="shrink-0 text-xs tabular">{right}</span>
    </>
  );
  return href ? <Link href={href} className="flex min-h-11 items-center gap-3 py-1.5 hover:bg-surface-2">{inner}</Link> : <div className="flex min-h-11 items-center gap-3 py-1.5">{inner}</div>;
}
