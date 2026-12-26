/**
 * "What's changing": up to three plain-language insights for the dashboard, each with one next step.
 * Pure: every number comes from the dashboard (LeadFilter counts) or the reply-speed / win-loss queries.
 * Small samples are never turned into claims (MIN_DECIDED).
 */

export interface Insight {
  key: string;
  tone: "urgent" | "watch" | "good";
  title: string;
  body: string;
  action: { label: string; href: string };
}

export interface InsightInput {
  rangeDays: number;
  leads: { value: number; prior: number; href: string };
  channels: { label: string; value: number; prior: number; href: string }[];
  speed: { n: number; median: number | null; in4: number };
  bySpeed: { key: string; won: number; lost: number }[];
  actions: { key: string; title: string; count: number; href: string; oldestDays?: number | null }[];
}

export const MIN_DECIDED = 5;
const FAST = ["Within 1 hour", "1–4 hours"];
const SLOW = ["4–24 hours", "Over a day"];

export const hours = (h: number) => (h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`);
const pct = (n: number) => `${Math.round(n * 100)}%`;

export function change(value: number, prior: number): { pct: number | null; label: string } {
  if (!prior) return { pct: null, label: value ? "new this period" : "no change" };
  const p = (value - prior) / prior;
  if (Math.abs(p) < 0.005) return { pct: 0, label: "same as before" };
  return { pct: p, label: `${p > 0 ? "+" : "−"}${Math.round(Math.abs(p) * 100)}%` };
}

export function dashboardInsights(i: InsightInput): Insight[] {
  const out: Insight[] = [];
  const reply = i.actions.find((a) => a.key === "reply_new");

  // 1. reply speed: the clearest lever on win rate
  if (i.speed.n >= MIN_DECIDED && i.speed.median != null && i.speed.median > 4) {
    const sum = (keys: string[]) => i.bySpeed.filter((r) => keys.includes(r.key)).reduce((s, r) => ({ won: s.won + r.won, lost: s.lost + r.lost }), { won: 0, lost: 0 });
    const fast = sum(FAST), slow = sum(SLOW);
    const fastN = fast.won + fast.lost, slowN = slow.won + slow.lost;
    const body =
      fastN >= MIN_DECIDED && slowN >= MIN_DECIDED
        ? `Leads answered within 4 hours win ${pct(fast.won / fastN)}; later ones ${pct(slow.won / slowN)} (last 12 months).`
        : i.speed.in4 === 0
          ? "None of these inquiries got a reply within 4 hours."
          : `Only ${pct(i.speed.in4 / i.speed.n)} of inquiries got a reply within 4 hours.`;
    out.push({
      key: "speed",
      tone: "urgent",
      title: `First replies take ${hours(i.speed.median)} (typical)`,
      body,
      action: reply && reply.count ? { label: `Reply to ${reply.count} new ${reply.count === 1 ? "inquiry" : "inquiries"}`, href: reply.href } : { label: "How speed affects wins", href: "/insights" },
    });
  }

  // 2. the biggest backlog among work that's slipping
  const backlog = i.actions.filter((a) => ["overdue", "chase_quotes", "stale_new"].includes(a.key) && a.count > 0).sort((a, b) => b.count - a.count)[0];
  if (backlog) {
    out.push({
      key: "backlog",
      tone: backlog.count >= 10 ? "urgent" : "watch",
      title: `${backlog.count} ${backlog.title.toLowerCase()}`,
      body:
        (backlog.oldestDays ? `The oldest has waited ${backlog.oldestDays} days. ` : "") +
        (backlog.key === "chase_quotes" ? "A short check-in often settles a quote." : backlog.key === "stale_new" ? "Reach out once, or mark them lost so the list stays honest." : "Clearing these keeps leads from going cold."),
      action: { label: "Open the list", href: backlog.href },
    });
  }

  // 3. lead flow vs the previous period, and the channel that moved most (only with something to compare against)
  if (i.leads.prior > 0) {
    const c = change(i.leads.value, i.leads.prior);
    const mover = [...i.channels].map((ch) => ({ ...ch, d: ch.value - ch.prior })).sort((a, b) => Math.abs(b.d) - Math.abs(a.d))[0];
    const up = c.pct != null && c.pct > 0;
    out.push({
      key: "flow",
      tone: up || c.pct === 0 ? "good" : c.pct! < -0.15 ? "watch" : "good",
      title: c.pct === 0 ? `${i.leads.value} leads, level with the previous ${i.rangeDays} days` : `${i.leads.value} leads, ${c.label} vs the previous ${i.rangeDays} days`,
      body: mover && mover.d !== 0 ? `${mover.label} moved most: ${mover.value} vs ${mover.prior}.` : `Every channel is level with the previous ${i.rangeDays} days.`,
      action: { label: mover && mover.d !== 0 ? `See ${mover.label} leads` : "See these leads", href: mover && mover.d !== 0 ? mover.href : i.leads.href },
    });
  }
  return out.slice(0, 3);
}
