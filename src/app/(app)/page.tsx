import Link from "next/link";
import { withPage } from "@/server/page";
import { computeDashboard, type Dashboard } from "@/server/dashboard";
import { replySpeed, winLoss } from "@/server/sales-insights";
import { change, dashboardInsights, type Insight } from "@/lib/dashboard-insights";
import { startOfDayInTz, endOfDayExclusiveInTz } from "@/lib/dates";
import { listUsers } from "@/server/leads/queries";
import { dashToParams, parseDashFilter, RANGE_LABELS, type DashFilter } from "@/lib/metrics";
import { fmtDate, titleCase } from "@/lib/format";
import { SOURCES, EVENT_TYPES } from "@/db/schema";
import { TrendChart } from "@/components/dashboard-charts";
import { C } from "@/lib/chart-colors";
import { PageHeader } from "@/components/page-header";
import { ArrowRight, SlidersHorizontal } from "lucide-react";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | string[] | undefined>>;
type Action = Dashboard["actions"][number];

const RANGE_PILLS = ["this_month", "last_30", "this_quarter", "ytd", "last_12m"] as const;
const PILL_LABEL: Record<(typeof RANGE_PILLS)[number], string> = { this_month: "Month", last_30: "30 days", this_quarter: "Quarter", ytd: "YTD", last_12m: "12 months" };

export default async function DashboardPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { df, d, users, now, tz, speed, bySpeed } = await withPage(async (tx, p) => {
    const tz = p.settings.businessHours.timezone;
    const df = parseDashFilter(sp, p.now, tz);
    const [d, users, speed, wl] = await Promise.all([
      computeDashboard(tx, df, p.wc),
      listUsers(tx),
      replySpeed(tx, startOfDayInTz(df.from, tz), endOfDayExclusiveInTz(df.to, tz)),
      winLoss(tx, new Date(p.now.getTime() - 365 * 86_400_000), p.now),
    ]);
    return { df, d, users, now: p.now, tz, speed, bySpeed: wl.bySpeed };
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
  const pipeMax = Math.max(1, ...d.pipeline.map((p) => p.value));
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

  return (
    <div>
      <PageHeader
        eyebrow={now.toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: tz })}
        title={todoCount ? <>{todoCount} lead{todoCount === 1 ? "" : "s"} need you today</> : "You're all caught up"}
        description={todoCount ? "Start with new inquiries and overdue follow-ups; the numbers below cover leads that came in " + rangeLabel.toLowerCase() + "." : `Here's how leads that came in ${rangeLabel.toLowerCase()} are doing.`}
        actions={
          <>
            <nav aria-label="Date range" className="seg">
              {RANGE_PILLS.map((r) => (
                <Link key={r} href={`/?${dashToParams({ ...df, range: r })}`} aria-current={df.range === r ? "page" : undefined} className="seg-item">
                  {PILL_LABEL[r]}
                </Link>
              ))}
            </nav>
            <FilterMenu df={df} users={users} one={one} filtersOn={filtersOn} />
          </>
        }
      />

      <div className="space-y-6">
      {insights.length > 0 && <Insights items={insights} />}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* Next best actions */}
        <section className="card" aria-labelledby="actions-h">
          <div className="flex items-baseline justify-between border-b border-edge px-5 pt-4 pb-3">
            <h2 id="actions-h" className="text-[19px]">Next best actions</h2>
            <Link href="/follow-ups" className="inline-flex items-center gap-1 text-sm text-muted transition-colors hover:text-ink">My follow-ups <ArrowRight size={14} /></Link>
          </div>
          {todo.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-muted">Nothing waiting. New inquiries and due follow-ups will show up here.</p>
          ) : (
            <ol className="divide-y divide-edge">
              {todo.map((a) => <ActionGroup key={a.key} a={a} now={now} tz={tz} />)}
            </ol>
          )}
          {quiet.map((a) => (
            <Link key={a.key} href={a.href} className="flex items-center justify-between gap-3 border-t border-edge bg-paper/50 px-4 py-2.5 text-sm hover:bg-paper">
              <span><span className="font-medium">{a.title}</span> <span className="text-muted">· {a.hint}</span></span>
              <span className="tabular text-muted">{a.count} →</span>
            </Link>
          ))}
        </section>

        <div className="space-y-5">
          {/* Live pipeline */}
          <section className="card p-5" aria-labelledby="pipe-h">
            <div className="flex items-baseline justify-between">
              <h2 id="pipe-h" className="text-[19px]">Open pipeline</h2>
              <span className="text-xs text-muted">right now</span>
            </div>
            <ul className="mt-3 space-y-2.5">
              {d.pipeline.map((p) => (
                <li key={p.key}>
                  <Link href={p.href} className="group block">
                    <div className="flex justify-between text-sm"><span className="text-ink/85 group-hover:text-ink">{p.label}</span><span className="tabular">{p.value}</span></div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-paper-2"><div className="h-1.5 rounded-full transition-[width] duration-500" style={{ width: `${p.value ? Math.max(2, (p.value / pipeMax) * 100) : 0}%`, background: C.leads }} /></div>
                  </Link>
                </li>
              ))}
            </ul>
          </section>

        </div>
      </div>

      {/* Leads: total = sum of the channels */}
      <section className="card overflow-hidden" aria-labelledby="leads-h">
        <SectionHead id="leads-h" title="Leads" note={`came in · ${rangeLabel.toLowerCase()}`} />
        <div className="grid grid-cols-2 border-t border-edge sm:grid-cols-3 lg:grid-flow-col lg:auto-cols-fr lg:divide-x lg:divide-edge max-lg:[&>*]:border-b max-lg:[&>*]:border-edge">
          <Kpi c={lead("leads")} sub={`across ${channels.length} channels`} strong delta={{ ...change(leadsN, priorOf("leads")), title: `${priorOf("leads")} ${vsLabel}`, href: d.prior.by.leads?.href }} />
          {channels.map((c) => <Kpi key={c.key} c={c} sub={`${share(c.value, leadsN)} of leads`} swatch={C[c.key as keyof typeof C]} delta={{ ...change(c.value, priorOf(c.key)), title: `${priorOf(c.key)} ${vsLabel}`, href: d.prior.by[c.key]?.href }} />)}
          <Kpi c={lead("needs_follow_up")} sub={`${share(lead("needs_follow_up").value, leadsN)} of leads`} alert />
        </div>
        {speed.n > 0 && !insights.some((x) => x.key === "speed") && (
          <p className="border-t border-edge px-5 py-2.5 text-sm">
            <span className="text-muted">Time to first reply: </span>
            <span className="font-medium tabular">{speed.median == null ? "—" : speed.median < 1 ? `${Math.round(speed.median * 60)} min` : `${speed.median.toFixed(1)} h`}</span>
            <span className="text-muted"> typical · {Math.round((speed.in1 / speed.n) * 100)}% within 1 hour · {Math.round((speed.in4 / speed.n) * 100)}% within 4 hours · <a href="/insights" className="underline">how speed affects wins</a></span>
          </p>
        )}
      </section>

      {quotesTotal.value === 0 ? (
        <p className="card px-5 py-3 text-sm text-muted">
          <span className="font-medium text-ink">Quotes:</span> none of these leads has a Goodshuffle quote yet. Quote stages show here once Goodshuffle syncs.
        </p>
      ) : (
      <section className="card overflow-hidden" aria-labelledby="quotes-h">
        <SectionHead id="quotes-h" title="Quotes" note={`Goodshuffle stage of those leads · ${share(quotesTotal.value, leadsN)} of leads got a quote`} />
        <div className="grid grid-cols-2 border-t border-edge sm:grid-cols-4 sm:divide-x sm:divide-edge max-sm:[&>*]:border-b max-sm:[&>*]:border-edge">
          <Kpi c={quotesTotal} sub={stages.map((q) => q.numerator!.value).join(" + ")} strong />
          {stages.map((q) => (
            <Kpi key={q.key} c={q} sub={`${q.numerator!.value} of ${q.denominator!.value} quotes`} swatch={C[q.key as keyof typeof C]} />
          ))}
        </div>
        {quotesTotal.value > 0 && (
          <div className="flex h-2 border-t border-edge" aria-hidden>
            {stages.map((q) => q.numerator!.value > 0 && <div key={q.key} style={{ width: `${(q.numerator!.value / quotesTotal.value) * 100}%`, background: C[q.key as keyof typeof C] }} className="border-r-2 border-card last:border-r-0" />)}
          </div>
        )}
      </section>
      )}

      {/* Trend */}
      <section className="card p-5" aria-labelledby="trend-h">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="trend-h" className="text-[19px]">Leads per {d.bucket}</h2>
          <span className="text-xs text-muted">by channel</span>
        </div>
        <TrendChart data={d.trend} />
        <TableView
          head={[d.bucket === "month" ? "Month" : "Week of", "Quote Builder", "Contact form", "Goodshuffle", "Other", "Total"]}
          rows={d.trend.map((t) => [
            t.label,
            ...(["quote_builder", "contact_us_form", "goodshuffle", "other"] as const).map((k) => <Link key={k} className="underline" href={t.hrefs[k]}>{t[k]}</Link>),
            <Link key="t" className="underline" href={t.href}>{t.total}</Link>,
          ])}
        />
      </section>
      </div>
    </div>
  );
}

const TONE = { urgent: "bg-bloom", normal: "bg-amber", quiet: "bg-muted" } as const;

function SectionHead({ id, title, note }: { id: string; title: string; note: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 px-5 pt-4 pb-3">
      <h2 id={id} className="text-[19px]">{title}</h2>
      <span className="text-xs text-muted">{note}</span>
    </div>
  );
}

function Kpi({ c, sub, alert, strong, swatch, delta }: { c: Dashboard["leadNums"][number]; sub: string; alert?: boolean; strong?: boolean; swatch?: string; delta?: { pct: number | null; label: string; title: string; href?: string } }) {
  return (
    <Link
      href={c.href}
      title={c.definition}
      data-metric={c.key}
      data-value={c.numerator ? c.numerator.value : c.value}
      className={`group relative block px-5 py-3.5 transition-colors duration-150 hover:bg-card-2 ${strong ? "bg-card-2/60" : ""}`}
    >
      <div className="flex items-center gap-1.5 text-[13px] text-muted">
        {swatch && <span className="inline-block h-2 w-2 rounded-[3px]" style={{ background: swatch }} aria-hidden />}
        {c.label}
        <ArrowRight size={13} className="ml-auto -translate-x-1 text-faint opacity-0 transition-all duration-150 group-hover:translate-x-0 group-hover:opacity-100" aria-hidden />
      </div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className={`font-display leading-none tabular ${strong ? "text-[32px]" : "text-[26px]"} ${alert && c.value > 0 ? "text-bloom" : ""}`}>{c.display}</span>
        {delta && delta.pct != null && delta.pct !== 0 && (
          <span title={delta.title} className={`text-xs font-medium tabular ${delta.pct > 0 ? "text-stem-strong" : "text-bloom"}`}>{delta.label}</span>
        )}
      </div>
      <div className="mt-1.5 truncate text-xs text-muted">{sub}</div>
    </Link>
  );
}

function ActionGroup({ a, now, tz }: { a: Action; now: Date; tz: string }) {
  return (
    <li className="px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${TONE[a.tone]}`} aria-hidden />
          <h3 className="truncate font-sans text-[15px] font-medium tracking-normal">{a.title}</h3>
          <span className="rounded-full bg-paper-2 px-2 py-px text-xs font-medium text-ink/70 tabular">{a.count}</span>
        </div>
        <Link href={a.href} className="inline-flex shrink-0 items-center gap-1 text-sm text-muted transition-colors hover:text-ink">{a.count > a.leads.length ? `All ${a.count}` : "Open list"} <ArrowRight size={14} /></Link>
      </div>
      <p className="mt-0.5 pl-4 text-xs text-muted">{a.hint}</p>
      <ul className="mt-2.5 space-y-0.5 pl-4">
        {a.leads.map((l) => (
          <li key={l.id}>
            <Link href={`/leads/${l.id}`} className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-2 transition-colors duration-150 hover:bg-card-2">
              <Initials name={l.ownerName} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">
                  {[l.firstName, l.lastName].filter(Boolean).join(" ") || "(no name)"}
                  {l.partnerName && <span className="text-muted"> &amp; {l.partnerName}</span>}
                </span>
                <span className="block truncate text-xs text-muted">
                  {titleCase(l.eventType)}{l.eventDate ? ` · ${fmtDate(l.eventDate)}` : " · date TBD"} · {l.recordId}
                </span>
              </span>
              <span className={`shrink-0 text-xs tabular ${a.tone === "urgent" ? "text-bloom" : "text-muted"}`}>{why(a.why, l, now, tz)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </li>
  );
}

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
      return `waiting ${ago(l.createdAt)}`;
    case "follow_up":
      if (!l.nextFollowUpAt) return "";
      return new Date(l.nextFollowUpAt) < now
        ? `${ago(l.nextFollowUpAt)} overdue`
        : `due ${new Date(l.nextFollowUpAt).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", timeZone: tz })}`;
    case "quoted":
      return l.proposalSentAt ? `quoted ${ago(l.proposalSentAt)} ago` : "";
    case "event": {
      if (!l.eventDate) return "no event date";
      const n = Math.round((new Date(l.eventDate + "T12:00:00Z").getTime() - now.getTime()) / 86_400_000);
      return n >= 0 ? `event in ${n}d` : "event passed";
    }
  }
}

function Initials({ name }: { name: string | null }) {
  const t = name ? name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase() : "—";
  return (
    <span title={name ? `Owner: ${name}` : "Unassigned"} className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-medium ${name ? "bg-stem-soft text-stem" : "border border-dashed border-edge text-muted"}`}>
      {t}
    </span>
  );
}

function FilterMenu({ df, users, one, filtersOn }: { df: DashFilter; users: { id: string; name: string }[]; one: (v?: string[]) => string; filtersOn: number }) {
  return (
    <details className="relative">
      <summary className="btn cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <SlidersHorizontal size={15} strokeWidth={1.75} /> Filters{filtersOn ? <span className="grid h-5 min-w-5 place-items-center rounded-full bg-ink px-1 text-[11px] text-white">{filtersOn}</span> : null}
      </summary>
      <form method="get" className="absolute right-0 z-20 mt-2 w-80 max-w-[calc(100vw-2rem)] space-y-3.5 rounded-xl border border-edge bg-card p-4 shadow-lg">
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
          <p className="mt-1 text-[11px] text-muted">Leave empty to use the range buttons.</p>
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

function TableView({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  if (!rows.length) return null;
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-xs text-muted hover:text-ink">View as table</summary>
      <table className="mt-2 w-full">
        <thead><tr>{head.map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-edge">
          {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="td tabular">{c}</td>)}</tr>)}
        </tbody>
      </table>
    </details>
  );
}

const INSIGHT_TONE = { urgent: "bg-bloom", watch: "bg-amber", good: "bg-stem" } as const;

/** "What's changing": up to three insights, each with one next step. */
function Insights({ items }: { items: Insight[] }) {
  return (
    <section aria-labelledby="insights-h">
      <h2 id="insights-h" className="sr-only">What's changing</h2>
      <ul className={`grid gap-3 ${items.length === 3 ? "md:grid-cols-3" : items.length === 2 ? "md:grid-cols-2" : ""}`}>
        {items.map((i) => (
          <li key={i.key} className="card flex flex-col p-4">
            <p className="flex items-start gap-2 text-[15px] font-medium leading-snug">
              <span className={`mt-1.5 size-2 shrink-0 rounded-full ${INSIGHT_TONE[i.tone]}`} aria-hidden />
              <span>{i.title}<span className="sr-only"> ({i.tone === "urgent" ? "act now" : i.tone === "watch" ? "keep an eye on it" : "going well"})</span></span>
            </p>
            <p className="mt-1 flex-1 pl-4 text-sm text-muted">{i.body}</p>
            <Link href={i.action.href} className="mt-3 ml-4 inline-flex w-fit items-center gap-1 text-sm font-medium text-ink underline-offset-4 hover:underline">
              {i.action.label} <ArrowRight size={14} aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
