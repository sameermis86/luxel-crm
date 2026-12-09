/**
 * The weekly sales summary as plain text, from the counts-only report (server/reports/weekly-sales).
 * Format agreed with Sameer (Dec 2026): headline, new leads, pipeline moves, contracts, team activity,
 * where we stand, next week, then anything worth checking. For the two owners, Monday 8:00 Toronto.
 */
type Report = {
  week: { start: string; end: string };
  newLeads: { total: number; previousWeek: number; byChannel: Record<string, number> };
  firstContact: { contacted: number; ofNew: number; medianHours: number | null };
  statusChanges: { thisWeek: Record<string, number> };
  goodshuffle: { stageChanges: Record<string, number>; newlySignedContracts: number; newlySignedValue: number };
  lostReasons: Record<string, number>;
  consultations: { heldThisWeek: number; bookedNextWeek: number };
  activity: { kind: string; direction: string; n: number }[];
  now: { openPipeline: Record<string, number>; overdueFollowUps: number };
};

const CHANNEL: Record<string, string> = { quote_builder: "Quote Builder", contact_us_form: "Contact form", goodshuffle: "Goodshuffle", other: "other" };
const day = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
const cad = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function renderWeeklySummary(r: Report): { subject: string; text: string } {
  const s = r.statusChanges.thisWeek;
  const g = r.goodshuffle.stageChanges;
  const signed = (g.signed ?? 0) + (g.action_needed ?? 0);
  const act = (kind: string, dir: string) => r.activity.find((a) => a.kind === kind && a.direction === dir)?.n ?? 0;
  const open = r.now.openPipeline;
  const openTotal = Object.values(open).reduce((a, b) => a + b, 0);
  const channels = Object.entries(r.newLeads.byChannel).map(([k, n]) => [CHANNEL[k] ?? k, n] as const).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${k} ${n}`).join(", ");
  const lostNoReason = (r.lostReasons["not given"] ?? 0) + (r.lostReasons.other ?? 0);
  const range = `${day(r.week.start)} – ${day(r.week.end)}`;

  const notes: string[] = [];
  if ((s.won ?? 0) !== signed && signed > 0) notes.push(`Won ${s.won ?? 0} in the app vs ${signed} signed in Goodshuffle: some leads were already Won, or haven't matched a Goodshuffle project yet.`);
  if (signed > r.goodshuffle.newlySignedContracts) notes.push(`Signed value only counts contracts in Finance (${plural(r.goodshuffle.newlySignedContracts, "contract")}); import the Goodshuffle export to include the rest.`);
  if (lostNoReason && (s.lost ?? 0) > 0) notes.push(`${plural(lostNoReason, "lost lead")} without a specific reason: add one when marking Lost.`);
  if (act("call", "outbound") + act("text", "outbound") === 0) notes.push("No calls or texts logged in the app this week (only emails are captured automatically).");
  if (r.firstContact.ofNew > r.firstContact.contacted) notes.push(`${r.firstContact.ofNew - r.firstContact.contacted} of this week's new leads haven't been contacted yet.`);

  const lines = [
    `Luxel: weekly sales summary, ${range}`,
    "",
    `HEADLINE: ${plural(r.newLeads.total, "new lead")}, ${r.firstContact.contacted} contacted${r.firstContact.medianHours != null ? ` (median ${r.firstContact.medianHours} h to first contact)` : ""}. ${signed} signed in Goodshuffle, ${g.quote_sent ?? 0} quotes sent, ${g.lost ?? 0} lost.`,
    "",
    `NEW LEADS: ${r.newLeads.total}${channels ? ` (${channels})` : ""}`,
    "",
    "PIPELINE MOVES",
    `- Contacted ${s.contacted ?? 0} > consult booked ${s.consult_scheduled ?? 0} > consult held ${s.consult_held ?? 0} > quote sent ${s.proposal_sent ?? 0} > won ${s.won ?? 0} · lost ${s.lost ?? 0}${s.not_reachable ? ` · not reachable ${s.not_reachable}` : ""}`,
    `- Consultations: ${r.consultations.heldThisWeek} held, ${r.consultations.bookedNextWeek} booked for next week`,
    "",
    "CONTRACTS",
    `- Goodshuffle: ${signed} signed, ${g.quote_sent ?? 0} quotes sent, ${g.lost ?? 0} lost`,
    `- Signed value in Finance: ${cad(r.goodshuffle.newlySignedValue)} (${plural(r.goodshuffle.newlySignedContracts, "contract")})`,
    "",
    `TEAM ACTIVITY: ${act("email", "outbound")} emails sent, ${act("email", "inbound")} received · ${act("call", "outbound")} calls · ${act("text", "outbound")} texts · ${act("meeting", "outbound")} meetings logged`,
    "",
    `WHERE WE STAND: ${openTotal} open leads (contacted ${open.contacted ?? 0}, consult booked ${open.consult_scheduled ?? 0}, consult held ${open.consult_held ?? 0}, quote sent ${open.proposal_sent ?? 0}${open.new ? `, new ${open.new}` : ""}). ${plural(r.now.overdueFollowUps, "follow-up")} overdue.`,
    "",
    "NEXT WEEK",
    `- ${plural(r.consultations.bookedNextWeek, "consultation")} booked`,
    `- Chase the ${plural(open.proposal_sent ?? 0, "quote")} that are out`,
    ...(r.now.overdueFollowUps ? [`- Clear the ${plural(r.now.overdueFollowUps, "overdue follow-up")}`] : []),
    ...(notes.length ? ["", "WORTH CHECKING", ...notes.map((n) => `- ${n}`)] : []),
    "",
    "Counts only; details are in the app: https://luxel-crm.vercel.app",
  ];
  return { subject: `Luxel weekly sales: ${range} · ${plural(r.newLeads.total, "new lead")}, ${signed} signed`, text: lines.join("\n") };
}
