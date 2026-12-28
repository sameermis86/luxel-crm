import Link from "next/link";
import { eq } from "drizzle-orm";
import { savedViews, SOURCES, STATUSES, EVENT_TYPES } from "@/db/schema";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { listLeads, listUsers } from "@/server/leads/queries";
import { parseLeadFilter, parseListParams, filterToParams, describeFilter, FILTER_KEYS, type LeadFilter } from "@/lib/lead-filters";
import { STATUS_LABELS } from "@/lib/status";
import { titleCase } from "@/lib/format";
import { LeadsTable } from "./leads-table";
import { FiltersToggle } from "./filters-toggle";
import { nextActions, parseDashFilter } from "@/lib/metrics";
import { PageHeader } from "@/components/page-header";
import { Search } from "lucide-react";
import { BottomAction } from "@/components/page-header";
import { dateLoads } from "@/server/playbook";
import { ConsultationsPanel, type ConsultPanelData } from "./consultations";
import { countLeads } from "@/server/leads/queries";
import { getSetmoreState, listAppointments, planConsultStatuses, setmoreConfigured } from "@/server/integrations/setmore";
import { isExcludedContact } from "@/lib/setmore";
import { leadsHref } from "@/lib/lead-filters";
import { SaveViewForm, DeleteViewButton } from "./saved-views";

export const maxDuration = 60; // "Sync now" on the Consultations panel runs the Setmore sync

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | string[] | undefined>>;

const FORM_KEYS = new Set(["q", "status", "source", "event_type", "owner", "created_from", "created_to", "awaiting"]);

export default async function LeadsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const filter = parseLeadFilter(sp);
  const params = parseListParams(sp);
  const data = await withPage(async (tx, p) => {
    const [{ rows, total }, users, views] = await Promise.all([
      listLeads(tx, filter, p.wc, params),
      listUsers(tx),
      tx.select().from(savedViews).where(eq(savedViews.userId, p.session.userId)),
    ]);
    const configured = setmoreConfigured();
    const day = 86_400_000;
    const upcomingFilter: LeadFilter = { consult: "upcoming" };
    const isOwner = can(p.session, "settings:manage");
    const [upcoming, recent, upcomingTotal, sm, statusPlan] = configured
      ? await Promise.all([
          listAppointments(tx, p.now, new Date(p.now.getTime() + 30 * day), "asc", 6),
          listAppointments(tx, new Date(p.now.getTime() - 14 * day), p.now, "desc", 6),
          countLeads(tx, upcomingFilter, p.wc),
          getSetmoreState(p.session.orgId),
          isOwner ? planConsultStatuses(tx, p.now, p.settings.setmore.excludeContacts) : Promise.resolve([]),
        ])
      : [[], [], 0, {}, []];
    const exclude = p.settings.setmore.excludeContacts;
    const ser = (a: (typeof upcoming)[number]) => ({
      id: a.id, startsAt: a.startsAt.toISOString(), status: a.status, customerName: a.customerName, serviceName: a.serviceName, staffName: a.staffName,
      leadId: a.leadId, recordId: a.recordId, leadStatus: a.leadStatus,
      email: isOwner ? a.email : null, // owners need it to mark a planner
      planner: isExcludedContact(a.emailNormalized, exclude),
    });
    const consult: ConsultPanelData = {
      configured,
      lastRunAt: (sm as { lastRunAt?: string }).lastRunAt ?? null,
      lastError: (sm as { lastError?: string | null }).lastError ?? null,
      upcoming: upcoming.map(ser),
      upcomingTotal,
      recent: recent.map(ser),
      upcomingHref: leadsHref(upcomingFilter),
      statusPlan: isOwner ? statusPlan : null,
      isOwner,
    };
    // focus chips: the dashboard's next-best-action lists, same filters, so the counts match
    const tz = p.settings.businessHours.timezone;
    const focus = (await Promise.all(
      nextActions(parseDashFilter({}, p.now, tz), p.now, tz, p.settings.followUps).map(async (a) => ({
        key: a.key, label: FOCUS_LABEL[a.key] ?? a.title, tone: a.tone, href: leadsHref(a.filter, a.sort), query: filterToParams(a.filter).toString(), count: await countLeads(tx, a.filter, p.wc),
      })),
    )).filter((f) => f.count > 0);
    const dateLoad = await dateLoads(tx, rows.map((r) => r.eventDate).filter((d): d is string => !!d), p.settings.playbook.maxEventsPerDay);
    return { rows, total, users, views, consult, focus, dateLoad };
  }, "sales:view");
  const { rows, total, users, views, consult, page, focus, dateLoad } = data;
  const query = filterToParams(filter).toString();
  const pages = Math.max(1, Math.ceil(total / params.per));
  const single = (v: string[] | undefined) => (v?.length === 1 ? v[0] : "");
  const multi = (v: string[] | undefined) => (v && v.length > 1 ? v : null);
  const linkWith = (over: Record<string, string>) => {
    const s = new URLSearchParams(query);
    s.set("sort", params.sort);
    s.set("dir", params.dir);
    for (const [k, v] of Object.entries(over)) s.set(k, v);
    return `/leads?${s}`;
  };
  const summary = describeFilter(filter);

  const activeFilters = Object.keys(filter).filter((k) => filter[k as keyof LeadFilter] !== undefined).length;
  return (
    <div>
      <PageHeader
        title="Leads"
        description={
          <>
            <span className="tabular font-semibold text-ink" data-testid="lead-count">{total.toLocaleString()}</span> lead{total === 1 ? "" : "s"}
            {summary.length ? <> · {summary.join(" · ")}</> : null}
          </>
        }
        actions={
          <>
            <a className="link-action text-muted" href={`/api/leads/export?${query}`}>Export</a>
            <Link className="btn-primary max-sm:hidden" href="/leads/new">New lead</Link>
          </>
        }
      />

      {/* today's work, as sentences that are also filters (same lists and counts as Home) */}
      {focus.length > 0 && (
        <nav aria-label="Today's work" className="-mx-4 mb-6 flex gap-x-6 overflow-x-auto border-b border-rule px-4 text-[13px] md:mx-0 md:flex-wrap md:px-0">
          {focus.map((f) => {
            const on = f.query === query;
            return (
              <Link
                key={f.key}
                href={on ? "/leads" : f.href}
                aria-current={on ? "page" : undefined}
                className={`-mb-px flex min-h-11 shrink-0 items-center gap-1.5 border-b-2 md:min-h-10 ${on ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}
              >
                <span className={`font-semibold tabular ${f.key === "overdue" ? "text-warn" : "text-ink"}`}>{f.count}</span>
                {FOCUS_LABEL[f.key] ?? f.label}
              </Link>
            );
          })}
        </nav>
      )}

      <FiltersToggle active={activeFilters}>
      <form method="get" action="/leads" className="mb-3 flex flex-wrap items-center gap-2">
        {FILTER_KEYS.filter((k) => !FORM_KEYS.has(k)).map((k) => {
          const v = filter[k as keyof LeadFilter];
          if (v === undefined) return null;
          return <input key={k} type="hidden" name={k} value={Array.isArray(v) ? v.join(",") : v === true ? "1" : String(v)} />;
        })}
        <label className="relative min-w-[220px] flex-[2_1_260px]">
          <span className="sr-only">Search</span>
          <Search size={15} strokeWidth={1.5} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" aria-hidden />
          <input id="q" name="q" defaultValue={filter.q ?? ""} placeholder="Search leads" className="input pl-8" />
        </label>
        <Select name="status" label="Stage" value={single(filter.status)} multi={multi(filter.status)} options={STATUSES.map((s) => [s, STATUS_LABELS[s]])} />
        <Select name="owner" label="Owner" value={single(filter.owner)} multi={multi(filter.owner)} options={[["me", "Me"], ["unassigned", "Unassigned"], ...users.map((u) => [u.id, u.name] as [string, string])]} />
        <Select name="source" label="Source" value={single(filter.source)} multi={multi(filter.source)} options={SOURCES.map((s) => [s, titleCase(s)])} />
        <Select name="event_type" label="Event" value={single(filter.event_type)} multi={multi(filter.event_type)} options={EVENT_TYPES.map((s) => [s, titleCase(s)])} />
        <details className="relative" open={!!(filter.created_from || filter.created_to || filter.awaiting) || undefined}>
          <summary className="btn-ghost cursor-pointer list-none [&::-webkit-details-marker]:hidden">More filters</summary>
          <div className="panel absolute right-0 z-20 mt-1 w-72 max-w-[calc(100vw-2rem)] space-y-3 p-4">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label" htmlFor="created_from">Inquired from</label>
                <input id="created_from" type="date" name="created_from" defaultValue={filter.created_from ?? ""} className="input" />
              </div>
              <div>
                <label className="label" htmlFor="created_to">Inquired to</label>
                <input id="created_to" type="date" name="created_to" defaultValue={filter.created_to ?? ""} className="input" />
              </div>
            </div>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" name="awaiting" value="1" defaultChecked={!!filter.awaiting} /> Only leads awaiting follow-up
            </label>
          </div>
        </details>
        <div className="ml-auto flex items-center gap-1">
          {activeFilters > 0 && <Link href="/leads" className="btn-ghost">Clear</Link>}
          <button className="btn-ghost text-accent">Apply</button>
        </div>
      </form>
      </FiltersToggle>

      {views.length > 0 && (
        <p className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
          <span className="text-muted">Saved views:</span>
          {views.map((v) => (
            <span key={v.id} className="inline-flex items-center gap-1.5">
              <Link href={`/leads?${v.query}`} className={`underline-offset-2 hover:underline ${v.query === query ? "font-semibold text-accent" : ""}`}>{v.name}</Link>
              <DeleteViewButton id={v.id} />
            </span>
          ))}
        </p>
      )}

      <LeadsTable
        rows={rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), nextFollowUpAt: r.nextFollowUpAt?.toISOString() ?? null, lastContactedAt: r.lastContactedAt?.toISOString() ?? null, nextConsultAt: r.nextConsultAt ? new Date(r.nextConsultAt).toISOString() : null }))}
        sort={params.sort}
        dir={params.dir}
        query={query}
        users={users.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name }))}
        canBulk={can(page.session, "leads:bulk")}
        canUndoWin={can(page.session, "settings:manage")}
        total={total}
        nowIso={page.now.toISOString()}
        dateLoad={dateLoad}
      />

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13px]">
        <SaveViewForm query={query} />
        <div className="flex items-center gap-1">
          <span className="mr-2 text-muted tabular">Page {params.page} of {pages}</span>
          {params.page > 1 && <Link className="btn-ghost" href={linkWith({ page: String(params.page - 1) })}>Previous</Link>}
          {params.page < pages && <Link className="btn" href={linkWith({ page: String(params.page + 1) })}>Next</Link>}
        </div>
      </div>

      <div className="mt-10"><ConsultationsPanel data={consult} /></div>

      <BottomAction href="/leads/new" label="New lead" />
    </div>
  );
}

function Select({ name, label, value, multi, options }: { name: string; label: string; value: string; multi: string[] | null; options: [string, string][] }) {
  if (multi) {
    // a multi-value filter from a dashboard click: keep it as-is
    return (
      <span className="flex-[1_1_128px]">
        <input type="hidden" name={name} value={multi.join(",")} />
        <span className="input flex items-center truncate border-accent text-ink" title={multi.join(", ")}>{label}: {multi.length} selected</span>
      </span>
    );
  }
  return (
    <label className="flex-[1_1_128px]">
      <span className="sr-only">{label}</span>
      <select id={name} name={name} defaultValue={value} className={`input ${value ? "border-accent font-semibold text-ink" : "input-quiet text-muted"}`}>
        <option value="">{label}: all</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
    </label>
  );
}

/** Short chip labels for the next-best-action lists. */
const FOCUS_LABEL: Record<string, string> = {
  reply_new: "to reply to",
  overdue: "overdue follow-ups",
  due_today: "due today",
  chase_quotes: "quotes to chase",
  no_next_step: "with no next step",
  stale_new: "never answered",
};
