import { dayWindows } from "@/lib/date-windows";
import Link from "next/link";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { computeDashboard, type Dashboard } from "@/server/dashboard";
import { replySpeed, winLoss } from "@/server/sales-insights";
import { change, dashboardInsights, type Insight } from "@/lib/dashboard-insights";
import { startOfDayInTz, endOfDayExclusiveInTz } from "@/lib/dates";
import { listUsers } from "@/server/leads/queries";
import { dashToParams, parseDashFilter, RANGE_LABELS, type DashFilter } from "@/lib/metrics";
import { fmtDate, titleCase } from "@/lib/format";
import { SOURCES, EVENT_TYPES } from "@/db/schema";
import { PageHeader, BottomAction } from "@/components/page-header";
import { upcomingDates } from "@/server/playbook";
import { dateInTz, addDaysToDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | string[] | undefined>>;
type Action = Dashboard["actions"][number];

const RANGE_PILLS = ["this_month", "last_30", "this_quarter", "ytd", "last_12m"] as const;
const PILL_LABEL: Record<(typeof RANGE_PILLS)[number], string> = { this_month: "Month", last_30: "30 days", this_quarter: "Quarter", ytd: "YTD", last_12m: "12 months" };

export default async function DashboardPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { df, d, users, now, tz, speed, bySpeed, dates, canCreate } = await withPage(async (tx, p) => {
    const tz = p.settings.businessHours.timezone;
    const df = parseDashFilter(sp, p.now, tz);
    const today = dateInTz(p.now, tz);
    const [d, users, speed, wl, dates] = await Promise.all([
      computeDashboard(tx, df, p.wc),
      listUsers(tx),
      replySpeed(tx, startOfDayInTz(df.from, tz), endOfDayExclusiveInTz(df.to, tz)),
      winLoss(tx, new Date(p.now.getTime() - 365 * 86_400_000), p.now),
      upcomingDates(tx, today, addDaysToDate(today, 180), p.settings.playbook.maxEventsPerDay),
    ]);
    return { df, d, users, now: p.now, tz, speed, bySpeed: wl.bySpeed, dates, canCreate: can(p.session, "leads:write") };
  }, "sales:view");

  const one = (v?: string[]) => (v?.length === 1 ? v[0] : "");
  const rangeLabel = df.range && df.range !== "custom" ? RANGE_LABELS[df.range as keyof typeof RANGE_LABELS] : `${fmtDate(df.from)} – ${fmtDate(df.to)}`;
  const filtersOn = [df.owner, df.source, df.event_type].filter((v) => v?.length).length;
  const lead = (k: string) => d.leadNums.find((c) => c.key === k)!;
  const leadsN = lead("leads").value;
  const channels = d.leadNums.filter((c) => c.key.startsWith("ch_") && (c.key !== "ch_other" || c.value > 0));
  const quotesTotal = d.quotes.find((c) => c.key === "quotes")!;
  const stages = d.quotes.filter((c) => c.key.startsWith("q_"));
  const share = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "—");
  const todo = d.actions.filter((a) => a.count > 0 && a.tone !== "quiet");
  const todoCount = todo.reduce((s, a) => s + a.count, 0);
  const quiet = d.actions.filter((a) => a.count > 0 && a.tone === "quiet");
  const priorOf = (k: string) => d.prior.by[k]?.value ?? 0;
  const vsLabel = `vs previous ${d.prior.days} days`;
  const insights = dashboardInsights({
    rangeDays: d.prior.days,
    leads: { value: leadsN, prior: priorOf("leads"), href: lead("leads").href },
    channels: channels.map((c) => ({ label: c.label, value: c.value, prior: priorOf(c.key), href: c.href })),
    speed: { n: speed.n, median: speed.median, in4: speed.in4 },
    bySpeed,
    actions: d.actions.map((a) => {
      // lists come oldest problem first: how long the first one has waited
      const l = a.leads[0];
      const since = a.key === "overdue" ? l?.nextFollowUpAt : a.key === "chase_quotes" ? l?.proposalSentAt : l?.createdAt;
      return { key: a.key, title: a.title, count: a.count, href: a.href, oldestDays: since ? Math.floor((now.getTime() - new Date(since).getTime()) / 86_400_000) : null };
    }),
  });

  const g = (k: string) => d.actions.find((a) => a.key === k && a.count > 0);
  const groups = [
    { key: "reply", title: "Reply first", items: [g("reply_new"), g("stale_new")].filter(Boolean) as Action[] },
    { key: "follow", title: "Follow-ups", items: [g("overdue"), g("due_today")].filter(Boolean) as Action[] },
    { key: "quotes", title: "Quotes and loose ends", items: [g("chase_quotes"), g("no_next_step")].filter(Boolean) as Action[] },
  ].filter((x) => x.items.length);
  const replyN = (g("reply_new")?.count ?? 0) + (g("stale_new")?.count ?? 0);
  const overdueN = g("overdue")?.count ?? 0;
  const todayN = g("due_today")?.count ?? 0;
  const headline = [replyN && `Reply to ${replyN} lead${replyN === 1 ? "" : "s"}`, overdueN && `${overdueN} follow-up${overdueN === 1 ? "" : "s"} overdue`, todayN && `${todayN} due today`].filter(Boolean).join(" · ");
  const soon = dates.filter((x) => x.date <= addDaysToDate(dateInTz(now, tz), 21) && x.booked > 0);
  // busy days (2+ booked or quoted, or full) as windows with the day before and after
  const byDay = new Map(dates.map((x) => [x.date, x]));
  const filling = dayWindows(dates.filter((x) => x.booked + x.quotes >= 2 || x.full).map((x) => x.date), 8).map((w) => ({
    ...w,
    cells: w.days.map((d) => ({ date: d, booked: byDay.get(d)?.booked ?? 0, quotes: byDay.get(d)?.quotes ?? 0, full: !!byDay.get(d)?.full, busy: (byDay.get(d)?.booked ?? 0) + (byDay.get(d)?.quotes ?? 0) >= 2 })),
  }));

  return (
    <div>
      <PageHeader
        title={now.toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: tz })}
        description={headline ? undefined : "Nothing waiting on you."}
      >
        {todo.length > 0 && (
          <nav aria-label="Waiting on you" className="mt-6 grid grid-cols-4 gap-x-3 sm:flex sm:gap-x-10">
            {todo.map((a) => (
              <Link key={a.key} href={`#a-${a.key}`} className="group">
                <span className={`figure block text-[28px] sm:text-[length:var(--text-figure)] ${a.key === "overdue" ? "text-warn" : ""}`}>{a.count}</span>
                <span className="block text-xs leading-snug text-muted group-hover:text-ink sm:text-[13px]">{SHORT[a.key] ?? a.title}</span>
              </Link>
            ))}
          </nav>
        )}
      </PageHeader>

      <div className="grid gap-x-16 gap-y-12 lg:grid-cols-[minmax(0,1fr)_300px]">
        {/* the worklist: who needs a reply, then follow-ups, then loose ends */}
        <div className="space-y-10">
          {groups.length === 0 && (
            <p className="border-t border-rule pt-4 text-sm text-muted">No replies or follow-ups waiting. New inquiries land here first.</p>
          )}
          {groups.flatMap((grp) => grp.items).map((a) => <ActionGroup key={a.key} a={a} now={now} tz={tz} />)}
          {quiet.map((a) => (
            <Link key={a.key} href={a.href} className="flex min-h-11 items-center justify-between gap-3 border-t border-rule text-[13px] text-muted hover:text-ink">
              <span>{SHORT[a.key] ?? a.title}</span>
              <span className="tabular">{a.count}</span>
            </Link>
          ))}
        </div>

        <div className="space-y-10">
          <section aria-labelledby="h-upcoming">
            <div className="mb-1 flex items-baseline justify-between">
              <h2 id="h-upcoming" className="text-[15px]">Coming up</h2>
              <span className="text-xs text-muted">3 weeks</span>
            </div>
            {soon.length === 0 ? (
              <p className="border-t border-rule py-3 text-[13px] text-muted">Nothing booked.</p>
            ) : (
              <ul className="border-t border-rule">
                {soon.map((x) => (
                  <li key={x.date} className="flex gap-3 border-b border-rule py-3 last:border-b-0">
                    <DateCell date={x.date} />
                    <ul className="min-w-0 flex-1 space-y-1 text-[13px]">
                      {x.items.filter((i) => i.kind === "booked").map((i, k) => (
                        <li key={k} className="min-w-0">
                          {i.leadId ? <Link href={`/leads/${i.leadId}`} className="block truncate font-semibold hover:text-accent">{i.label}</Link> : <span className="block truncate font-semibold">{i.label}</span>}
                          <span className="block truncate text-xs text-muted">{i.venue ?? "Venue not set"}</span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/ops" className="link-action -ml-2 mt-1">Event board</Link>
          </section>

          <section aria-labelledby="h-filling">
            <div className="mb-1 flex items-baseline justify-between">
              <h2 id="h-filling" className="text-[15px]">Dates filling up</h2>
              <span className="text-xs text-muted">6 months</span>
            </div>
            {filling.length === 0 ? (
              <p className="border-t border-rule py-3 text-[13px] text-muted">No busy dates yet.</p>
            ) : (
              <ul className="border-t border-rule text-[13px]">
                {filling.map((w) => (
                  <li key={w.start}>
                    <Link href={`/leads?event_from=${w.start}&event_to=${w.end}&sort=event_date`} className="block border-b border-rule py-2 hover:text-accent max-sm:min-h-11">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="font-semibold tabular">{fmtRangeShort(w.start, w.end)}</span>
                        <span className="text-xs text-muted tabular">{w.cells.reduce((t, c) => t + c.booked, 0)} booked{w.cells.some((c) => c.quotes) ? ` · ${w.cells.reduce((t, c) => t + c.quotes, 0)} quoted` : ""}</span>
                      </span>
                      <span className="mt-1 flex flex-wrap gap-1">
                        {w.cells.map((c) => (
                          <span key={c.date} title={`${fmtDayShort(c.date)}: ${c.booked} booked${c.quotes ? `, ${c.quotes} quoted` : ""}${c.full ? " (full)" : ""}`}
                            className={`chip tabular ${c.full ? "bg-warn-soft! text-warn font-semibold" : c.busy ? "text-ink font-semibold" : c.booked + c.quotes ? "" : "text-faint"}`}>
                            {weekdayShort(c.date)} {c.full ? "Full" : c.booked + c.quotes}
                          </span>
                        ))}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="h-pipe">
            <div className="mb-1 flex items-baseline justify-between">
              <h2 id="h-pipe" className="text-[15px]">Pipeline</h2>
              <Link href="/pipeline" className="text-[13px] text-muted hover:text-ink max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">By stage</Link>
            </div>
            <ul className="border-t border-rule text-[13px]">
              {d.pipeline.map((p) => (
                <li key={p.key}>
                  <Link href={p.href} className="flex min-h-10 items-center justify-between border-b border-rule hover:text-accent max-sm:min-h-11">
                    <span>{p.label}</span><span className="font-semibold tabular">{p.value}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      {/* numbers for the period: every figure opens the list that makes it up */}
      <section aria-labelledby="h-numbers" className="mt-20">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="h-numbers" className="font-display text-[24px] font-normal">Numbers</h2>
            <p className="text-[13px] text-muted">Leads from {rangeLabel.toLowerCase()}, as they stand now</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <nav aria-label="Date range" className="seg">
              {RANGE_PILLS.map((r) => (
                <Link key={r} href={`/?${dashToParams({ ...df, range: r })}#h-numbers`} aria-current={df.range === r ? "page" : undefined} className="seg-item">{PILL_LABEL[r]}</Link>
              ))}
            </nav>
            <FilterMenu df={df} users={users} one={one} filtersOn={filtersOn} />
          </div>
        </div>

        {insights.length > 0 && <Insights items={insights} />}

        <div className="grid grid-cols-2 border-t border-rule sm:grid-cols-3 lg:grid-flow-col lg:auto-cols-fr">
          <Kpi c={lead("leads")} sub={`${channels.length} channels`} strong delta={{ ...change(leadsN, priorOf("leads")), title: `${priorOf("leads")} ${vsLabel}`, href: d.prior.by.leads?.href }} />
          {channels.map((c) => <Kpi key={c.key} c={c} sub={`${share(c.value, leadsN)} of leads`} delta={{ ...change(c.value, priorOf(c.key)), title: `${priorOf(c.key)} ${vsLabel}`, href: d.prior.by[c.key]?.href }} />)}
          <Kpi c={lead("needs_follow_up")} sub={`${share(lead("needs_follow_up").value, leadsN)} of leads`} alert />
        </div>
        {quotesTotal.value === 0 ? (
          <p className="border-t border-rule py-3 text-[13px] text-muted">No Goodshuffle quotes for these leads yet.</p>
        ) : (
          <div className="grid grid-cols-2 border-t border-rule sm:grid-cols-4">
            <Kpi c={quotesTotal} sub={`${share(quotesTotal.value, leadsN)} of leads got one`} strong />
            {stages.map((q) => <Kpi key={q.key} c={q} sub={`${q.numerator!.value} of ${q.denominator!.value} quotes`} />)}
          </div>
        )}
        {speed.n > 0 && !insights.some((x) => x.key === "speed") && (
          <p className="border-t border-rule py-3 text-[13px]">
            <span className="text-muted">First reply: </span>
            <span className="font-semibold tabular">{speed.median == null ? "—" : speed.median < 1 ? `${Math.round(speed.median * 60)} min` : `${speed.median.toFixed(1)} h`}</span>
            <span className="text-muted"> typical · {Math.round((speed.in1 / speed.n) * 100)}% within 1 hour · <Link href="/insights" className="underline underline-offset-2">how speed affects wins</Link></span>
          </p>
        )}
        <TableView
          title={`Leads per ${d.bucket}`}
          head={[d.bucket === "month" ? "Month" : "Week of", "Quote Builder", "Contact form", "Goodshuffle", "Other", "Total"]}
          rows={d.trend.map((t) => [
            t.label,
            ...(["quote_builder", "contact_us_form", "goodshuffle", "other"] as const).map((k) => <Link key={k} className="hover:text-accent hover:underline" href={t.hrefs[k]}>{t[k]}</Link>),
            <Link key="t" className="font-semibold hover:text-accent hover:underline" href={t.href}>{t.total}</Link>,
          ])}
        />
      </section>

      {canCreate && <BottomAction href="/leads/new" label="New lead" />}
    </div>
  );
}

const weekdayShort = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { weekday: "short", timeZone: "UTC" });
const mdShort = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
const fmtRangeShort = (a: string, b: string) => `${mdShort(a)} – ${a.slice(5, 7) === b.slice(5, 7) ? String(Number(b.slice(8))) : mdShort(b)}`;
const fmtDayShort = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

function DateCell({ date }: { date: string }) {
  const dt = new Date(date + "T12:00:00Z");
  const f = (o: Intl.DateTimeFormatOptions) => dt.toLocaleDateString("en-CA", { ...o, timeZone: "UTC" });
  return (
    <span className="w-14 shrink-0 leading-tight tabular">
      <span className="block text-xs text-muted">{f({ weekday: "short" })}</span>
      <span className="block font-semibold">{f({ month: "short", day: "numeric" })}</span>
    </span>
  );
}

function Kpi({ c, sub, alert, strong, delta }: { c: Dashboard["leadNums"][number]; sub: string; alert?: boolean; strong?: boolean; delta?: { pct: number | null; label: string; title: string; href?: string } }) {
  return (
    <Link href={c.href} title={c.definition} data-metric={c.key} data-value={c.numerator ? c.numerator.value : c.value} className="block border-b border-rule py-4 pr-4 hover:text-accent">
      <span className="block text-[13px] text-muted">{c.label}</span>
      <span className="mt-0.5 flex items-baseline gap-2">
        <span className={`figure ${strong ? "text-[length:var(--text-figure)]" : "text-[26px]"} ${alert && c.value > 0 ? "text-warn" : ""}`}>{c.display}</span>
        {delta && delta.pct != null && delta.pct !== 0 && <span title={delta.title} className="text-xs text-muted tabular">{delta.label}</span>}
      </span>
      <span className="block truncate text-xs text-muted">{sub}</span>
    </Link>
  );
}

/** Short names for the lists: the number says the rest. */
const SHORT: Record<string, string> = { reply_new: "New inquiries", stale_new: "Never answered", overdue: "Overdue", due_today: "Due today", chase_quotes: "Quotes to chase", no_next_step: "No next step" };
const DRAFT: Record<string, string> = { reply_new: "first_reply", stale_new: "first_reply", overdue: "reminder", due_today: "reminder", chase_quotes: "quote_follow_up" };

function ActionGroup({ a, now, tz }: { a: Action; now: Date; tz: string }) {
  const draft = DRAFT[a.key];
  const warn = a.key === "overdue";
  const verb = draft === "first_reply" ? "Reply" : draft === "quote_follow_up" ? "Chase" : "Check in";
  return (
    <section id={`a-${a.key}`} aria-labelledby={`h-${a.key}`} className="scroll-mt-8">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h2 id={`h-${a.key}`} className="text-[15px]">
          {SHORT[a.key] ?? a.title} <span className={`ml-1 font-normal tabular ${warn ? "text-warn" : "text-muted"}`}>{a.count}</span>
        </h2>
        {a.count > a.leads.length && <Link href={a.href} className="link-action -mr-2">See all</Link>}
      </div>
      <ul className="border-t border-rule">
        {a.leads.map((l) => (
          <li key={l.id} className="group flex items-center gap-2 border-b border-rule">
            <Link href={`/leads/${l.id}`} className="flex min-h-14 min-w-0 flex-1 items-center gap-4 py-2.5 hover:text-accent">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{[l.firstName, l.lastName].filter(Boolean).join(" ") || "No name given"}{l.partnerName && <span className="font-normal text-muted"> &amp; {l.partnerName}</span>}</span>
                <span className="block truncate text-xs text-muted">
                  {l.eventDate ? fmtLong(l.eventDate) : "No date"} · {titleCase(l.eventType)} · {l.ownerName?.split(" ")[0] ?? "Unassigned"}
                </span>
              </span>
              <span className={`shrink-0 text-[13px] tabular ${warn ? "font-semibold text-warn" : "text-muted"}`}>{why(a.why, l, now, tz)}</span>
            </Link>
            {draft && <Link href={`/leads/${l.id}?msg=${draft}#reminder`} className="link-action shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-sm:!hidden">{verb}</Link>}
          </li>
        ))}
      </ul>
    </section>
  );
}

const fmtLong = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function why(kind: Action["why"], l: Action["leads"][number], now: Date, tz: string) {
  const days = (d: Date | string | null) => (d ? Math.floor((now.getTime() - new Date(d).getTime()) / 86_400_000) : null);
  const ago = (d: Date | string | null) => {
    const n = days(d);
    if (n == null) return "";
    if (n < 1) {
      const h = Math.max(1, Math.round((now.getTime() - new Date(d!).getTime()) / 3_600_000));
      return `${h}h`;
    }
    return `${n}d`;
  };
  switch (kind) {
    case "created":
      return ago(l.createdAt);
    case "follow_up":
      if (!l.nextFollowUpAt) return "";
      return new Date(l.nextFollowUpAt) < now
        ? `${ago(l.nextFollowUpAt)} late`
        : `due ${new Date(l.nextFollowUpAt).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", timeZone: tz })}`;
    case "quoted":
      return l.proposalSentAt ? `${ago(l.proposalSentAt)}` : "";
    case "event": {
      if (!l.eventDate) return "no event date";
      const n = Math.round((new Date(l.eventDate + "T12:00:00Z").getTime() - now.getTime()) / 86_400_000);
      return n >= 0 ? `event in ${n}d` : "event passed";
    }
  }
}

function FilterMenu({ df, users, one, filtersOn }: { df: DashFilter; users: { id: string; name: string }[]; one: (v?: string[]) => string; filtersOn: number }) {
  return (
    <details className="relative">
      <summary className={`btn-ghost cursor-pointer list-none [&::-webkit-details-marker]:hidden ${filtersOn ? "text-accent" : ""}`}>
        Filters{filtersOn ? ` (${filtersOn})` : ""}
      </summary>
      <form method="get" className="panel absolute right-0 z-20 mt-1 w-80 max-w-[calc(100vw-2rem)] space-y-3.5 p-4">
        {df.range !== "custom" && <input type="hidden" name="range" value={df.range} />}
        <Sel name="owner" label="Owner" value={one(df.owner)} options={[["me", "Me"], ["unassigned", "Unassigned"], ...users.map((u) => [u.id, u.name] as [string, string])]} />
        <Sel name="source" label="Source" value={one(df.source)} options={SOURCES.map((s) => [s, titleCase(s)])} />
        <Sel name="event_type" label="Event type" value={one(df.event_type)} options={EVENT_TYPES.map((s) => [s, titleCase(s)])} />
        <fieldset>
          <legend className="label">Custom dates</legend>
          <div className="flex gap-2">
            <input type="date" name="from" defaultValue={df.range === "custom" ? df.from : ""} className="input" aria-label="From" />
            <input type="date" name="to" defaultValue={df.range === "custom" ? df.to : ""} className="input" aria-label="To" />
          </div>
          <p className="hint">Leave empty to use the range buttons.</p>
        </fieldset>
        <div className="flex justify-between">
          <Link href="/" className="btn-ghost">Reset</Link>
          <button className="btn-primary">Apply</button>
        </div>
      </form>
    </details>
  );
}

function Sel({ name, label, value, options }: { name: string; label: string; value: string; options: [string, string][] }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <select name={name} defaultValue={value} className="input">
        <option value="">All</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

function TableView({ title, head, rows }: { title: string; head: string[]; rows: React.ReactNode[][] }) {
  if (!rows.length) return null;
  return (
    <details className="mt-6 text-[13px]">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold hover:text-accent sm:min-h-0">{title}</summary>
      <div className="overflow-x-auto">
        <table className="mt-2 w-full">
          <thead><tr className="border-y border-rule">{head.map((h, i) => <th key={h} className={`th ${i ? "text-right" : "pl-0"}`}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => <tr key={i} className="border-b border-rule">{r.map((c, j) => <td key={j} className={`td tabular ${j ? "text-right" : "pl-0"}`}>{c}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** What's changing: up to three findings, each with one next step. Text, not cards. */
function Insights({ items }: { items: Insight[] }) {
  return (
    <ul className="mb-6 border-t border-rule" aria-label="What's changing">
      {items.map((i) => (
        <li key={i.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-rule py-2.5 text-[13px]">
          <span className={`font-semibold ${i.tone === "urgent" ? "text-warn" : ""}`}>{i.title}</span>
          <span className="flex-1 text-muted">{i.body}</span>
          <Link href={i.action.href} className="font-semibold text-accent underline-offset-2 hover:underline">{i.action.label}</Link>
        </li>
      ))}
    </ul>
  );
}
