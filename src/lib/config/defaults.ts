import { z } from "zod";
import { EVENT_TYPES, SOURCES } from "@/db/schema";

/**
 * Every tunable number in the CRM lives here. Owners can override any of these
 * per org in Settings (stored in org_settings.settings, deep-merged over these).
 */


export const businessHoursSchema = z.object({
  timezone: z.string(),
  /** 0 = Sunday … 6 = Saturday */
  days: z.array(z.number().int().min(0).max(6)),
  startHour: z.number().min(0).max(23),
  endHour: z.number().min(1).max(24),
});

export const followUpSchema = z.object({
  firstResponseBusinessHours: z.number(),
  afterContactedDays: z.number(),
  beforeConsultDays: z.number(),
  afterProposalDays: z.number(),
  newLeadNoContactHours: z.number(),
  digestHour: z.number(),
  /** dashboard action queue: an uncontacted inquiry counts as "new" for this many days */
  freshInquiryDays: z.number().int().min(1).default(14),
  /** dashboard action queue: chase a quote with no decision after this many days */
  chaseQuoteDays: z.number().int().min(1).default(7),
  /** Copilot: an open lead with no contact for this many days is flagged at risk */
  staleContactDays: z.number().int().min(1).default(14),
  /** new-inquiry alerts only for submissions this recent (a sync catching up on old ones stays quiet) */
  newLeadAlertHours: z.number().min(1).default(6),
});

export const utmRuleSchema = z.object({
  /** lower-case; "*" = any. Matched against utm_source / utm_medium */
  source: z.string(),
  medium: z.string(),
  result: z.enum(SOURCES),
});

export const opsSchema = z.object({
  /** setup steps added for every decor area of an event ("{area}" is replaced) */
  setupSteps: z.array(z.string()).default([]),
  /** teardown steps added for every decor area of an event */
  teardownSteps: z.array(z.string()).default([]),
  /** signed events stay on the Ops board this many days after the event (for teardown and returns) */
  keepDaysAfter: z.number().int().min(0).default(14),
});

export const setmoreSchema = z.object({
  /**
   * A lead created from a booking of one of these services (case-insensitive "contains") is at
   * Proposal sent. Bookings never make a lead Won: only a signed Goodshuffle contract (Signed / Action Needed), the master order list or a person does.
   */
  proposalServices: z.array(z.string()).default([]),
  /**
   * Planners & partners: emails ("kate@planner.ca") or whole domains ("@planner.ca"). Their bookings
   * show in the Consultations panel but never create a lead, move a status or set a follow-up.
   */
  excludeContacts: z.array(z.string()).default([]),
});

export const mailboxSchema = z.object({
  /** first mailbox sync reads this many days back */
  backfillDays: z.number().int().min(1).default(700),
  /** messages read per folder per sync (a large backlog is worked through over several syncs) */
  batchSize: z.number().int().min(50).default(1500),
  /** an email sent this long after a follow-up's due time still counts as doing it (hours) */
  followUpGraceHours: z.number().min(0).default(12),
});

function DEFAULT_SMS() {
  return {
    senderName: "Luxel Decor & Flowers",
    consentDays: 183,
    minDaysBetween: 3,
    templates: [
      { label: "Check in", body: "Hi {first_name}, it's {sender}. Just checking in on your {event}{event_date}. Do you have any questions we can help with?" },
      { label: "Quote follow-up", body: "Hi {first_name}, it's {sender}. Did you get a chance to look at the quote for your {event}{event_date}? Happy to walk you through it or adjust anything." },
      { label: "Book a consultation", body: "Hi {first_name}, it's {sender}. We'd love to show you ideas for your {event}{venue}. Would a quick call or a studio visit this week work for you?" },
      { label: "Last check", body: "Hi {first_name}, it's {sender}. We haven't heard back, so we'll close your file for now. If your {event} plans are still on, just reply and we'll pick it up." },
    ],
  };
}

function DEFAULT_EMAIL_REMINDERS() {
  return {
    signature: "Luxel Decor & Flowers\nVaughan, Ontario · luxeldecor.com · info@luxeldecor.com",
    templates: [
      { label: "Check in", subject: "Your {event}{event_date}", body: "Hi {first_name},\n\nJust checking in on your {event}{event_date}{venue}. Is there anything we can help with, or any questions about our decor and florals?\n\nWe'd love to help bring your ideas to life." },
      { label: "Quote follow-up", subject: "Your quote from Luxel Decor", body: "Hi {first_name},\n\nDid you get a chance to look at the quote for your {event}{event_date}? We're happy to walk you through it, adjust anything, or put together a few options.\n\nJust reply to this email and we'll take it from there." },
      { label: "Book a consultation", subject: "Ideas for your {event}", body: "Hi {first_name},\n\nWe'd love to show you ideas for your {event}{venue}. Would a quick call or a visit to our Vaughan studio work for you this week or next?\n\nReply with a time that suits you and we'll confirm." },
      { label: "Last check", subject: "Closing your file for now", body: "Hi {first_name},\n\nWe haven't heard back, so we'll close your file for now. If your {event} plans are still on, just reply and we'll pick it right back up.\n\nWishing you all the best." },
    ],
  };
}

export const smsTemplateSchema = z.object({ label: z.string().trim().min(1).max(60), body: z.string().trim().min(1).max(640) });
export const smsSchema = z.object({
  /** who the text says it's from (CASL: identify the sender), e.g. "Mansi from Luxel Decor" */
  senderName: z.string().trim().min(1).max(80).default("Luxel Decor & Flowers"),
  /** CASL implied consent from an inquiry lasts 6 months: no texts to leads who inquired longer ago */
  consentDays: z.number().int().min(1).max(730).default(183),
  /** at most one text per lead in this many days */
  minDaysBetween: z.number().int().min(0).default(3),
  /** placeholders: {first_name} {event} {event_date} {venue} {sender}. "Reply STOP to opt out." is added if missing */
  templates: z.array(smsTemplateSchema).min(1),
});

export const emailTemplateSchema = z.object({ label: z.string().trim().min(1).max(60), subject: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(5000) });
export const emailRemindersSchema = z.object({
  /** sign-off under every reminder email (CASL: who it's from and how to reach you) */
  signature: z.string().trim().min(1).max(500),
  /** placeholders as for texts: {first_name} {event} {event_date} {venue} {sender}. An unsubscribe link is always added */
  templates: z.array(emailTemplateSchema).min(1),
});


function DEFAULT_PLAYBOOK() {
  return {
    reviewUrl: "",
    maxEventsPerDay: 3,
    stageChecklist: {
      new: ["Replied to the inquiry", "Date, venue and guest count noted"],
      contacted: ["Budget range discussed", "Consultation offered"],
      consult_scheduled: ["Consultation booked", "Inspiration photos requested"],
      consult_held: ["Design direction agreed", "Quote built in Goodshuffle"],
      proposal_sent: ["Quote walked through with the client", "Deposit and payment terms explained"],
    },
    email: {
      first_reply: [
        { label: "Wedding", subject: "Your wedding{event_date} with Luxel Decor", body: "Hi {first_name},\n\nThank you for reaching out, and congratulations! We'd love to help with the decor and florals for your wedding{event_date}{venue}.\n\nThe best next step is a short consultation (call or a visit to our Vaughan studio) so we can hear your vision and show you ideas. Would one of these work: a weekday evening this week, or Saturday morning?\n\nIf you have a Pinterest board or a few photos you love, feel free to send them over." },
        { label: "Event", subject: "Your {event}{event_date} with Luxel Decor", body: "Hi {first_name},\n\nThanks for getting in touch about your {event}{event_date}{venue}. We'd be glad to help.\n\nCould you share the guest count, the look you have in mind, and roughly the budget you're working with? Then we can put together ideas and a quote, or set up a quick call if that's easier." },
      ],
      quote_follow_up: [
        { label: "Follow-up 1 (day 2)", subject: "Your quote from Luxel Decor", body: "Hi {first_name},\n\nI wanted to make sure the quote for your {event}{event_date} came through. Do you have any questions, or anything you'd like us to adjust? We're happy to walk you through it on a quick call." },
        { label: "Follow-up 2 (day 7)", subject: "Ideas for your {event}{event_date}", body: "Hi {first_name},\n\nJust checking in on your {event}{event_date}{venue}. If it helps, we can put together a couple of options at different price points, or swap pieces to match your theme.\n\nWould a short call this week work?" },
        { label: "Follow-up 3 (day 14)", subject: "Holding your date", body: "Hi {first_name},\n\nWe're still holding your date{event_date} for now, but dates in our busy season go quickly. Would you like us to keep it, or have your plans changed?\n\nEither way, just reply and let us know." },
      ],
      review: [
        { label: "Thank you + review", subject: "Thank you from Luxel Decor", body: "Hi {first_name},\n\nThank you for letting us be part of your {event}{venue}. We loved creating it with you.\n\nIf you have a minute, a short Google review would mean a lot to our small team: {review_link}\n\nWe'd also love any photos you'd like to share." },
      ],
      anniversary: [
        { label: "Anniversary", subject: "Happy anniversary from Luxel", body: "Hi {first_name},\n\nHappy anniversary! We still remember your {event}{venue} and hope the year has been wonderful.\n\nIf friends or family are planning something, we'd be honoured if you passed our name along." },
      ],
    },
    sms: {
      first_reply: [
        { label: "First reply", body: "Hi {first_name}, it's {sender}. Thanks for your inquiry about your {event}{event_date}! We'd love to help. When's a good time for a quick call?" },
      ],
      quote_follow_up: [
        { label: "Follow-up 1", body: "Hi {first_name}, it's {sender}. Just making sure the quote for your {event}{event_date} came through. Any questions?" },
        { label: "Follow-up 2", body: "Hi {first_name}, it's {sender}. Happy to adjust your quote or show a couple of options. Would a quick call this week work?" },
        { label: "Follow-up 3", body: "Hi {first_name}, it's {sender}. We're holding your date{event_date} for now. Would you like us to keep it?" },
      ],
      review: [{ label: "Review", body: "Hi {first_name}, it's {sender}. Thank you again for having us at your {event}! A quick Google review would mean so much: {review_link}" }],
      anniversary: [{ label: "Anniversary", body: "Hi {first_name}, it's {sender}. Happy anniversary! Hope the year has been wonderful." }],
    },
  };
}

const purposeTemplates = <T extends z.ZodTypeAny>(t: T) =>
  z.object({ first_reply: z.array(t).min(1), quote_follow_up: z.array(t).min(1), review: z.array(t).min(1), anniversary: z.array(t).min(1) });

/** Drafted messages for each step of the playbook (src/lib/playbook.ts). Sent only by a person. */
export const playbookSchema = z.object({
  /** Google review link used by {review_link} */
  reviewUrl: z.string().trim().max(500).default(""),
  /** "Can we take this date?": warn when this many events are already booked that day */
  maxEventsPerDay: z.number().int().min(1).max(50).default(3),
  /** What should be true before a lead leaves each open stage (one line each; ticked per lead on Pipeline and in Copilot) */
  stageChecklist: z.object({
    new: z.array(z.string().trim().min(1).max(120)).max(8),
    contacted: z.array(z.string().trim().min(1).max(120)).max(8),
    consult_scheduled: z.array(z.string().trim().min(1).max(120)).max(8),
    consult_held: z.array(z.string().trim().min(1).max(120)).max(8),
    proposal_sent: z.array(z.string().trim().min(1).max(120)).max(8),
  }).default({
    new: ["Replied to the inquiry", "Date, venue and guest count noted"],
    contacted: ["Budget range discussed", "Consultation offered"],
    consult_scheduled: ["Consultation booked", "Inspiration photos requested"],
    consult_held: ["Design direction agreed", "Quote built in Goodshuffle"],
    proposal_sent: ["Quote walked through with the client", "Deposit and payment terms explained"],
  }),
  email: purposeTemplates(emailTemplateSchema),
  sms: purposeTemplates(smsTemplateSchema),
});

/** Finance → Forecast. */
export const forecastSchema = z.object({
  /** Goodshuffle contract totals include sales tax: divide by (1 + this) for revenue */
  salesTaxRate: z.number().min(0).max(0.5).default(0.13),
  /** open quotes are weighted by the win rate of the last 12 months; this is used until 10 quotes are decided */
  defaultWinRate: z.number().min(0).max(1).default(0.3),
  /** months of uploaded Wave transactions used for the cost run-rate */
  costMonths: z.number().int().min(1).max(24).default(6),
  /** Receivables: a Goodshuffle balance is due this many days before the event (0 = on the event date) */
  balanceDueDaysBeforeEvent: z.number().int().min(0).max(120).default(0),
  /** Receivables: "balance due before the event" lists events this many days ahead */
  dueSoonDays: z.number().int().min(1).max(180).default(30),
});

export const settingsSchema = z.object({
  businessHours: businessHoursSchema,
  sms: smsSchema.default(DEFAULT_SMS()),
  emailReminders: emailRemindersSchema.default(DEFAULT_EMAIL_REMINDERS()),
  playbook: playbookSchema.default(DEFAULT_PLAYBOOK()),
  forecast: forecastSchema.default({ salesTaxRate: 0.13, defaultWinRate: 0.3, costMonths: 6, balanceDueDaysBeforeEvent: 0, dueSoonDays: 30 }),
  mailbox: mailboxSchema.default({ backfillDays: 700, batchSize: 1500, followUpGraceHours: 12 }),
  setmore: setmoreSchema.default({ proposalServices: ["existing booking", "quote review"], excludeContacts: [] }),
  ops: opsSchema.default({ setupSteps: [], teardownSteps: [], keepDaysAfter: 14 }),
  followUps: followUpSchema,
  utmRules: z.array(utmRuleSchema),
  referrerRules: z.array(z.object({ domain: z.string(), result: z.enum(SOURCES) })),
});

export type Settings = z.infer<typeof settingsSchema>;

/** GTA + Golden Horseshoe, including the neighbourhood / former-municipality names people actually type. */
export const DEFAULT_SERVICE_AREA = [
  "Toronto", "North York", "Scarborough", "Etobicoke", "East York", "York", "Downtown Toronto",
  "Vaughan", "Woodbridge", "Maple", "Concord", "Kleinburg", "Thornhill",
  "Markham", "Unionville", "Richmond Hill", "Mississauga", "Brampton", "Bolton",
  "Oakville", "Burlington", "Hamilton", "Stoney Creek", "Ancaster", "Dundas", "Grimsby",
  "Pickering", "Ajax", "Whitby", "Oshawa", "Clarington", "Bowmanville", "Uxbridge",
  "Newmarket", "Aurora", "King City", "King", "Nobleton", "Stouffville", "Whitchurch-Stouffville",
  "East Gwillimbury", "Georgina", "Caledon", "Milton", "Halton Hills", "Georgetown",
  "Niagara", "Niagara Falls", "Niagara-on-the-Lake", "St. Catharines", "Welland", "Lincoln",
  "Kitchener", "Waterloo", "Kitchener-Waterloo", "Cambridge", "Guelph", "Barrie", "Innisfil",
];

export const DEFAULT_SETTINGS: Settings = {
  sms: DEFAULT_SMS(),
  emailReminders: DEFAULT_EMAIL_REMINDERS(),
  playbook: DEFAULT_PLAYBOOK(),
  forecast: { salesTaxRate: 0.13, defaultWinRate: 0.3, costMonths: 6, balanceDueDaysBeforeEvent: 0, dueSoonDays: 30 },
  mailbox: { backfillDays: 700, batchSize: 1500, followUpGraceHours: 12 },
  setmore: { proposalServices: ["existing booking", "quote review"], excludeContacts: [] },

  ops: {
    setupSteps: ["Pull and check {area} items", "Load {area} onto the truck", "Set up {area}", "Photo of {area} when finished"],
    teardownSteps: ["Strike {area}", "Count and pack {area} items", "Load {area} back onto the truck", "Note anything damaged or missing ({area})"],
    keepDaysAfter: 14,
  },
  businessHours: { timezone: "America/Toronto", days: [1, 2, 3, 4, 5], startHour: 9, endHour: 17 },
  followUps: {
    firstResponseBusinessHours: 2,
    afterContactedDays: 2,
    beforeConsultDays: 1,
    afterProposalDays: 3,
    newLeadNoContactHours: 24,
    digestHour: 8,
    freshInquiryDays: 14,
    chaseQuoteDays: 7,
    staleContactDays: 14,
    newLeadAlertHours: 6,
  },
  utmRules: [
    { source: "google", medium: "cpc", result: "google_ads" },
    { source: "google", medium: "ppc", result: "google_ads" },
    { source: "google", medium: "paid", result: "google_ads" },
    { source: "adwords", medium: "*", result: "google_ads" },
    { source: "gbp", medium: "*", result: "google_business_profile" },
    { source: "google", medium: "organic_gbp", result: "google_business_profile" },
    { source: "google_business_profile", medium: "*", result: "google_business_profile" },
    { source: "gmb", medium: "*", result: "google_business_profile" },
    { source: "google", medium: "organic", result: "organic_search" },
    { source: "bing", medium: "organic", result: "organic_search" },
    { source: "instagram", medium: "*", result: "instagram" },
    { source: "ig", medium: "*", result: "instagram" },
    { source: "facebook", medium: "*", result: "facebook" },
    { source: "fb", medium: "*", result: "facebook" },
    { source: "meta", medium: "*", result: "facebook" },
    { source: "newsletter", medium: "*", result: "email" },
    { source: "*", medium: "email", result: "email" },
    { source: "*", medium: "referral", result: "referral" },
    { source: "venue", medium: "*", result: "venue_partner" },
    { source: "*", medium: "venue_partner", result: "venue_partner" },
    { source: "weddingshow", medium: "*", result: "wedding_show" },
    { source: "wedding_show", medium: "*", result: "wedding_show" },
  ],
  referrerRules: [
    { domain: "google.", result: "organic_search" },
    { domain: "bing.com", result: "organic_search" },
    { domain: "duckduckgo.com", result: "organic_search" },
    { domain: "yahoo.com", result: "organic_search" },
    { domain: "instagram.com", result: "instagram" },
    { domain: "l.instagram.com", result: "instagram" },
    { domain: "facebook.com", result: "facebook" },
    { domain: "fb.com", result: "facebook" },
    { domain: "m.facebook.com", result: "facebook" },
    { domain: "l.facebook.com", result: "facebook" },
  ],
};

type DeepPartial<T> = { [K in keyof T]?: T[K] extends (infer U)[] ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K] };
export type SettingsOverrides = DeepPartial<Settings>;

/** Deep-merge org overrides over defaults. Arrays replace wholesale. */
export function resolveSettings(overrides: unknown): Settings {
  const merge = (base: any, over: any): any => {
    if (over === undefined || over === null) return base;
    if (Array.isArray(base) || typeof base !== "object") return over;
    const out: any = { ...base };
    for (const k of Object.keys(over)) out[k] = merge(base[k], over[k]);
    return out;
  };
  const merged = merge(DEFAULT_SETTINGS, overrides ?? {});
  const parsed = settingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}
