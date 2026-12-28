import { CHECKLIST_STAGE_LABELS } from "@/lib/checklist";
import Link from "next/link";
import { redirect } from "next/navigation";
import { asc } from "drizzle-orm";
import { assignmentRules, users, EVENT_TYPES, SOURCES, ROLES } from "@/db/schema";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { titleCase } from "@/lib/format";
import type { AssignmentConditions } from "@/lib/assignment";
import { ActionForm, ActionButton } from "@/components/action-form";
import { saveSettingsAction, resetSettingsAction, saveRuleAction, deleteRuleAction } from "./actions";
import { PageHeader } from "@/components/page-header";

export const dynamic = "force-dynamic";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function SettingsPage() {
  const { people, rules, page } = await withPage(async (tx) => ({
    people: await tx.select().from(users).orderBy(asc(users.name)),
    rules: await tx.select().from(assignmentRules).orderBy(asc(assignmentRules.priority)),
  }), "settings:manage");
  if (!can(page.session, "settings:manage")) redirect("/");
  const s = page.settings;
  const N = ({ name, value, label, step = "1", w = "w-20" }: { name: string; value: number; label?: string; step?: string; w?: string }) => (
    <label className="block">
      {label && <span className="label">{label}</span>}
      <input name={name} defaultValue={value} inputMode="decimal" step={step} className={`input ${w} tabular`} aria-label={label ?? name} />
    </label>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Owners only"
        title="Settings"
        description="Hours, follow-ups, reminders and assignment"
        actions={<ActionButton action={resetSettingsAction} label="Reset to defaults" confirmText="Reset follow-up and business-hours settings to the defaults?" className="btn-ghost" />}
      />

      <ActionForm action={saveSettingsAction} submitLabel="Save settings" className="space-y-6">

        {/* Follow-ups */}
        <section className="card py-3">
          <h2 className="text-[length:var(--text-section)]">Business hours &amp; follow-ups</h2>
          <div className="mt-3 flex flex-wrap items-end gap-4">
            <input type="hidden" name="businessHours.timezone" value={s.businessHours.timezone} />
            <fieldset>
              <legend className="label">Working days</legend>
              <div className="flex flex-wrap gap-1.5">
                {DAYS.map((d, i) => (
                  <label key={d} className="check-chip">
                    <input type="checkbox" name="businessHours.days" value={i} defaultChecked={s.businessHours.days.includes(i)} /> {d}
                  </label>
                ))}
              </div>
            </fieldset>
            <N name="businessHours.startHour" value={s.businessHours.startHour} label="Opens (hour)" />
            <N name="businessHours.endHour" value={s.businessHours.endHour} label="Closes (hour)" />
            <N name="followUps.firstResponseBusinessHours" value={s.followUps.firstResponseBusinessHours} label="First response (business hrs)" w="w-28" />
            <N name="followUps.afterContactedDays" value={s.followUps.afterContactedDays} label="After contact (days)" w="w-28" />
            <N name="followUps.beforeConsultDays" value={s.followUps.beforeConsultDays} label="Before consult (days)" w="w-28" />
            <N name="followUps.afterProposalDays" value={s.followUps.afterProposalDays} label="After proposal (days)" w="w-28" />
            <N name="followUps.freshInquiryDays" value={s.followUps.freshInquiryDays} label="New inquiry window (days)" w="w-28" />
            <N name="followUps.chaseQuoteDays" value={s.followUps.chaseQuoteDays} label="Chase quotes after (days)" w="w-28" />
            <N name="followUps.staleContactDays" value={s.followUps.staleContactDays} label="At risk after no contact (days)" w="w-28" />
            <N name="followUps.newLeadNoContactHours" value={s.followUps.newLeadNoContactHours} label="New lead untouched (hrs)" w="w-28" />
            <N name="followUps.digestHour" value={s.followUps.digestHour} label="Digest hour" />
          </div>
          <p className="mt-2 text-xs text-muted">Times are {s.businessHours.timezone}. The digest schedule itself is set in the job definition (08:00).</p>
        </section>

        {/* SMS reminders */}
        <section className="card py-3" id="sms">
          <h2 className="text-[length:var(--text-section)]">Reminders: texts</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Texts go out from the office iPhone (Texts to send, or Text reminder on a lead). Placeholders: <code>{"{first_name}"}</code> <code>{"{event}"}</code>{" "}
            <code>{"{event_date}"}</code> <code>{"{venue}"}</code> <code>{"{sender}"}</code>. Every text names the sender and ends with &ldquo;Reply STOP to opt out.&rdquo;
            Leads who inquired more than {Math.round(s.sms.consentDays / 30)} months ago aren&apos;t offered (Canada&apos;s anti-spam law).
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-4">
            <label className="block"><span className="label">Signed as</span><input name="sms.senderName" defaultValue={s.sms.senderName} className="input w-72" /></label>
            <N name="sms.minDaysBetween" value={s.sms.minDaysBetween} label="Days between reminders to a lead" w="w-28" />
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {[...s.sms.templates, { label: "", body: "" }].slice(0, 6).map((t, i) => (
              <div key={i} className="rounded-[var(--radius-control)] border border-edge p-3">
                <label className="block"><span className="label">{t.body ? `Template ${i + 1}` : "Add a template"}</span>
                  <input name={`sms.templates.${i}.label`} defaultValue={t.label} placeholder="Name, e.g. Quote follow-up" className="input" />
                </label>
                <textarea name={`sms.templates.${i}.body`} defaultValue={t.body} rows={3} placeholder="Hi {first_name}, it's {sender}…" className="input mt-2 text-[13px]" aria-label={`Template ${i + 1} text`} />
              </div>
            ))}
          </div>
          <p className="hint">Clear a template&apos;s text to remove it.</p>
        </section>

        {/* Playbook */}
        <section className="card py-3" id="playbook">
          <h2 className="text-[length:var(--text-section)]">Sales playbook</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Drafted first replies, quote follow-ups (day 2, 7 and 14), review requests and anniversary notes on each lead. Every draft can be edited before sending, and nothing goes out without a click.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-4">
            <label className="block"><span className="label">Google review link (used by {"{review_link}"})</span><input name="playbook.reviewUrl" defaultValue={s.playbook.reviewUrl} placeholder="https://g.page/r/…/review" className="input w-96 max-w-full" /></label>
            <N name="playbook.maxEventsPerDay" value={s.playbook.maxEventsPerDay} label="Busy day: events per day" w="w-28" />
          </div>
          <fieldset className="mt-5">
            <legend className="label">Before a lead leaves each stage (one item per line)</legend>
            <div className="mt-1 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(Object.keys(s.playbook.stageChecklist) as (keyof typeof s.playbook.stageChecklist)[]).map((st) => (
                <label key={st} className="block">
                  <span className="text-xs text-muted">{CHECKLIST_STAGE_LABELS[st]}</span>
                  <textarea name={`playbook.stageChecklist.${st}`} rows={3} defaultValue={s.playbook.stageChecklist[st].join("\n")} className="input mt-1 text-[13px]" />
                </label>
              ))}
            </div>
          </fieldset>
        </section>

        {/* Finance */}
        <section className="card py-3" id="finance">
          <h2 className="text-[length:var(--text-section)]">Finance: receivables</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            When a Goodshuffle balance counts as due, and how far ahead Receivables lists events that still have a balance.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-4">
            <N name="forecast.balanceDueDaysBeforeEvent" value={s.forecast.balanceDueDaysBeforeEvent} label="Balance due: days before the event (0 = event day)" w="w-28" />
            <N name="forecast.dueSoonDays" value={s.forecast.dueSoonDays} label="Upcoming balances: days ahead" w="w-28" />
            {/* the forecast tunables have no fields of their own yet: keep their current values on save */}
            <input type="hidden" name="forecast.salesTaxRate" value={s.forecast.salesTaxRate} />
            <input type="hidden" name="forecast.defaultWinRate" value={s.forecast.defaultWinRate} />
            <input type="hidden" name="forecast.costMonths" value={s.forecast.costMonths} />
          </div>
        </section>

        {/* Reminder emails */}
        <section className="card py-3" id="emails">
          <h2 className="text-[length:var(--text-section)]">Reminders: emails</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Sent from the info@ mailbox only when someone reviews one and clicks Send (Reminders page, or Reminder on a lead). Same placeholders as texts.
            Every email ends with the name above, this sign-off and an unsubscribe link.
          </p>
          <label className="mt-3 block max-w-xl"><span className="label">Sign-off (under the name)</span>
            <textarea name="emailReminders.signature" rows={2} defaultValue={s.emailReminders.signature} className="input text-[13px]" />
          </label>
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {[...s.emailReminders.templates, { label: "", subject: "", body: "" }].slice(0, 6).map((t, i) => (
              <div key={i} className="space-y-2 rounded-[var(--radius-control)] border border-edge p-3">
                <label className="block"><span className="label">{t.body ? `Email ${i + 1}` : "Add an email"}</span>
                  <input name={`emailReminders.templates.${i}.label`} defaultValue={t.label} placeholder="Name, e.g. Quote follow-up" className="input" />
                </label>
                <input name={`emailReminders.templates.${i}.subject`} defaultValue={t.subject} placeholder="Subject" className="input text-[13px]" aria-label={`Email ${i + 1} subject`} />
                <textarea name={`emailReminders.templates.${i}.body`} defaultValue={t.body} rows={5} placeholder={"Hi {first_name},\n\n…"} className="input text-[13px]" aria-label={`Email ${i + 1} text`} />
              </div>
            ))}
          </div>
          <p className="hint">Clear an email&apos;s text to remove it.</p>
        </section>

        {/* Planners & partners */}
        <section className="card py-3" id="planners">
          <h2 className="text-[length:var(--text-section)]">Planners &amp; partners</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            People who book Setmore meetings with you but aren&apos;t leads. Their bookings still show under Consultations, marked Planner,
            but never create a lead, change a status or set a follow-up. Use <strong className="font-semibold text-ink">Planner</strong> on a lead or a booking to add someone in one click.
          </p>
          <label className="mt-3 block max-w-xl">
            <span className="label">Emails or company domains, one per line</span>
            <textarea name="setmore.excludeContacts" rows={5} defaultValue={s.setmore.excludeContacts.join("\n")} placeholder={"kate@plannerstudio.ca\n@impresarioevents.ca"} className="input font-mono text-[13px]" />
            <span className="hint">An email matches that person only; <code>@company.ca</code> matches everyone at that company.</span>
          </label>
        </section>

      </ActionForm>

      <section className="card flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h2 className="text-[length:var(--text-section)]">Team &amp; access</h2>
          <p className="text-sm text-muted">People, roles, module access, invites and password resets. Every change is in the audit log.</p>
        </div>
        <span className="flex gap-2"><Link href="/settings/team" className="btn">Team &amp; access</Link><Link href="/settings/audit" className="btn-ghost">Audit log</Link></span>
      </section>

      {/* Assignment rules */}
      <section className="card py-3">
        <h2 className="text-[length:var(--text-section)]">Assignment rules</h2>
        <p className="text-xs text-muted">Checked in priority order (lowest number first); the first matching rule wins. Empty conditions match everything. A rule pointing at someone who isn't receiving leads is skipped.</p>
        <div className="mt-3 space-y-3">
          {[...rules, null].map((r) => {
            const c = (r?.conditions ?? {}) as AssignmentConditions;
            return (
              <div key={r?.id ?? "new"} className="rounded-md border border-edge p-3">
                <ActionForm action={saveRuleAction} submitLabel={r ? "Save rule" : "Add rule"} className="space-y-3 text-sm">
                  {r && <input type="hidden" name="id" value={r.id} />}
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="block"><span className="label">Name</span><input name="name" defaultValue={r?.name ?? ""} required className="input w-72" /></label>
                    <label className="block"><span className="label">Priority</span><input name="priority" defaultValue={r?.priority ?? 100} className="input w-24 tabular" /></label>
                    <label className="block">
                      <span className="label">Assign to</span>
                      <select name="assignTo" defaultValue={r?.assignToUserId ?? "round_robin"} className="input">
                        <option value="round_robin">Round robin</option>
                        {people.filter((u) => !u.removedAt || u.id === r?.assignToUserId).map((u) => <option key={u.id} value={u.id}>{u.name}{u.removedAt ? " (removed)" : ""}</option>)}
                      </select>
                    </label>
                    <label className="flex items-center gap-1 pb-2"><input type="checkbox" name="active" defaultChecked={r ? r.active : true} /> Active</label>
                  </div>
                  <details open={!r}>
                    <summary className="cursor-pointer text-xs text-muted">Conditions{r && Object.keys(c).length ? `: ${Object.keys(c).join(", ")}` : r ? ": none (matches everything)" : ""}</summary>
                    <div className="mt-2 grid gap-3 lg:grid-cols-2">
                      <Checks name="sources" label="Source" options={SOURCES.map((x) => [x, titleCase(x)])} selected={c.sources ?? []} />
                      <Checks name="eventTypes" label="Event type" options={EVENT_TYPES.map((x) => [x, titleCase(x)])} selected={c.eventTypes ?? []} />
                      <div className="flex gap-3">
                        <label className="block"><span className="label">Budget at least</span><input name="budgetMin" defaultValue={c.budgetMin ?? ""} className="input w-28" /></label>
                        <label className="block"><span className="label">Budget at most</span><input name="budgetMax" defaultValue={c.budgetMax ?? ""} className="input w-28" /></label>
                      </div>
                      <label className="block"><span className="label">Venue partner (comma separated, matches source detail or venue)</span><input name="venuePartners" defaultValue={(c.venuePartners ?? []).join(", ")} className="input" /></label>
                      <Checks name="pool" label="Round-robin pool (empty = everyone receiving leads)" options={people.filter((u) => !u.removedAt || (r?.roundRobinPool ?? []).includes(u.id)).map((u) => [u.id, u.removedAt ? `${u.name} (removed)` : u.name])} selected={r?.roundRobinPool ?? []} />
                    </div>
                  </details>
                </ActionForm>
                {r && (
                  <div className="mt-2 text-right">
                    <ActionButton action={deleteRuleAction.bind(null, r.id)} label="Delete rule" confirmText={`Delete “${r.name}”?`} className="btn-ghost text-xs font-semibold text-ink" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function Checks({ name, label, options, selected }: { name: string; label: string; options: [string, string][]; selected: string[] }) {
  return (
    <fieldset>
      <legend className="label">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.length === 0 && <span className="text-xs text-muted">none yet</span>}
        {options.map(([v, l]) => (
          <label key={v} className="check-chip">
            <input type="checkbox" name={name} value={v} defaultChecked={selected.includes(v)} /> {l}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
