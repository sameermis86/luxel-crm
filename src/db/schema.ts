import { sql } from "drizzle-orm";
import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  numeric,
  date,
  timestamp,
  boolean,
  jsonb,
  index,
  uniqueIndex,
  primaryKey,
  real,
  bigserial,
} from "drizzle-orm/pg-core";

/* -------------------------------------------------------------------------- */
/* Enums                                                                      */
/* -------------------------------------------------------------------------- */

export const EVENT_TYPES = ["wedding", "corporate", "social", "rental_only", "other"] as const;
export const TIERS = ["effortless", "elegant", "elevated", "custom"] as const;
export const SOURCES = [
  "quote_builder",
  "contact_us_form",
  "instagram",
  "facebook",
  "google_ads",
  "google_business_profile",
  "organic_search",
  "referral",
  "venue_partner",
  "wedding_show",
  "phone",
  "email",
  "walk_in",
  "goodshuffle",
  "other",
] as const;
export const STATUSES = [
  "new",
  "contacted",
  "consult_scheduled",
  "consult_held",
  "proposal_sent",
  "won",
  "lost",
  "unqualified",
  "on_hold",
  /** couldn't reach them after their inquiry (different from Lost: a quote that was declined) */
  "not_reachable",
] as const;
export const ROLES = ["owner", "manager", "staff"] as const;
export const ACTOR_KINDS = ["user", "system", "webhook", "import"] as const;
export const EVENT_KINDS = [
  "created",
  "field_changed",
  "status_changed",
  "assigned",
  "scored", // historical only: scoring was removed (no new events)
  "qualified", // historical only: qualification was removed
  "note_added",
  "call_logged",
  "email_logged",
  "meeting_logged",
  "text_logged", // SMS sent from the office phone (one-tap, logged on "Mark as sent")
  "follow_up_set",
  "follow_up_done",
  "merged",
  "imported",
  "converted",
  "returning_inquiry",
  "archived",
  "checklist_ticked", // a stage exit item ticked or unticked (Pipeline / Copilot)
] as const;
export const LOST_REASONS = ["price", "date_unavailable", "went_with_competitor", "no_response", "out_of_scope", "other"] as const;
export const DUP_STATUS = ["open", "merged", "dismissed"] as const;
export const CONFIDENCE = ["high", "medium"] as const;

export const eventTypeEnum = pgEnum("event_type", EVENT_TYPES);
export const tierEnum = pgEnum("tier", TIERS);
export const sourceEnum = pgEnum("lead_source", SOURCES);
export const statusEnum = pgEnum("lead_status", STATUSES);
export const roleEnum = pgEnum("user_role", ROLES);
export const actorKindEnum = pgEnum("actor_kind", ACTOR_KINDS);
export const eventKindEnum = pgEnum("lead_event_type", EVENT_KINDS);
export const lostReasonEnum = pgEnum("lost_reason", LOST_REASONS);
export const dupStatusEnum = pgEnum("duplicate_status", DUP_STATUS);
export const confidenceEnum = pgEnum("match_confidence", CONFIDENCE);

export type EventType = (typeof EVENT_TYPES)[number];
export type Tier = (typeof TIERS)[number];
export type Source = (typeof SOURCES)[number];
export type Status = (typeof STATUSES)[number];
export type Role = (typeof ROLES)[number];
export type ActorKind = (typeof ACTOR_KINDS)[number];
export type EventKind = (typeof EVENT_KINDS)[number];
export type LostReason = (typeof LOST_REASONS)[number];

const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => numeric(name, { precision: 12, scale: 2, mode: "number" });

/* -------------------------------------------------------------------------- */
/* Tenancy + users                                                            */
/* -------------------------------------------------------------------------- */

export const orgs = pgTable("orgs", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("America/Toronto"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    authUserId: uuid("auth_user_id"), // Supabase auth.users.id
    name: text("name").notNull(),
    email: text("email").notNull(),
    role: roleEnum("role").notNull().default("staff"),
    active: boolean("active").notNull().default(true),
    acceptsLeads: boolean("accepts_leads").notNull().default(false),
    /** sessions that started before this are no longer valid ("sign out everywhere", password change) */
    sessionsValidAfter: ts("sessions_valid_after"),
    /** removed from the team (Admin → Team & access): can't sign in, hidden from lists; kept so history still names them */
    removedAt: ts("removed_at"),
    removedBy: uuid("removed_by"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_org_email_uq").on(t.orgId, t.email)],
);

/** Per-org tunables (scoring weights, qualification thresholds, service area, business hours). */
export const orgSettings = pgTable("org_settings", {
  orgId: uuid("org_id").primaryKey().references(() => orgs.id),
  settings: jsonb("settings").notNull().default({}),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
});

/* -------------------------------------------------------------------------- */
/* Imports                                                                    */
/* -------------------------------------------------------------------------- */

export const importBatches = pgTable("import_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  fileName: text("file_name").notNull(),
  source: sourceEnum("source"),
  preset: text("preset"),
  rowCount: integer("row_count").notNull().default(0),
  created: integer("created").notNull().default(0),
  merged: integer("merged").notNull().default(0),
  duplicatesSkipped: integer("duplicates_skipped").notNull().default(0),
  errors: jsonb("errors").notNull().default([]),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  undoneAt: ts("undone_at"),
  undoneBy: uuid("undone_by").references(() => users.id),
});

/* -------------------------------------------------------------------------- */
/* Leads                                                                      */
/* -------------------------------------------------------------------------- */

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    recordId: text("record_id")
      .notNull()
      .unique()
      .default(sql`'LX-' || lpad(nextval('lead_record_seq')::text, 6, '0')`),
    orgId: uuid("org_id").notNull().references(() => orgs.id),

    firstName: text("first_name"),
    lastName: text("last_name"),
    partnerName: text("partner_name"),
    email: text("email"),
    emailNormalized: text("email_normalized"),
    phone: text("phone"),
    phoneE164: text("phone_e164"),

    eventType: eventTypeEnum("event_type").notNull().default("other"),
    eventDate: date("event_date"),
    /** they asked not to be texted (replied STOP): no more SMS reminders */
    smsOptOutAt: ts("sms_opt_out_at"),
    /** they unsubscribed from reminder emails (link in the email, or marked by hand) */
    emailOptOutAt: ts("email_opt_out_at"),
    venueName: text("venue_name"),
    venueCity: text("venue_city"),
    guestCount: integer("guest_count"),
    budgetMin: money("budget_min"),
    budgetMax: money("budget_max"),
    estimateTotal: money("estimate_total"), // from the Quote Builder
    servicesRequested: text("services_requested").array().notNull().default(sql`'{}'::text[]`),
    tierInterest: tierEnum("tier_interest"),
    message: text("message"),

    source: sourceEnum("source").notNull().default("other"), // origin: what brought them
    captureChannel: sourceEnum("capture_channel"), // how they reached us (form/channel)
    sourceDetail: text("source_detail"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    landingPage: text("landing_page"),
    referrerUrl: text("referrer_url"),

    status: statusEnum("status").notNull().default("new"),
    lostReason: lostReasonEnum("lost_reason"),
    lostReasonDetail: text("lost_reason_detail"),
    unqualifiedReason: text("unqualified_reason"),

    /** Goodshuffle project stage (new / quote_sent / action_needed / signed / lost) and project number */
    goodshuffleStatus: text("goodshuffle_status"),
    goodshuffleProject: text("goodshuffle_project"),

    ownerId: uuid("owner_id").references(() => users.id),
    nextFollowUpAt: ts("next_follow_up_at"),
    lastContactedAt: ts("last_contacted_at"),
    firstReplyAt: ts("first_reply_at"),

    quoteValue: money("quote_value"), // value of the proposal sent (revenue itself is tracked in the proposals tool)

    // stage entry timestamps (first time the lead entered each stage) + furthest funnel stage
    contactedAt: ts("contacted_at"),
    consultScheduledAt: ts("consult_scheduled_at"),
    consultHeldAt: ts("consult_held_at"),
    proposalSentAt: ts("proposal_sent_at"),
    wonAt: ts("won_at"),
    lostAt: ts("lost_at"),
    furthestStage: integer("furthest_stage").notNull().default(0),

    duplicateOfId: uuid("duplicate_of_id"),
    returningInquiry: boolean("returning_inquiry").notNull().default(false),
    importBatchId: uuid("import_batch_id").references(() => importBatches.id),
    archivedAt: ts("archived_at"),

    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    createdBy: uuid("created_by").references(() => users.id),
  },
  (t) => [
    index("leads_org_created_idx").on(t.orgId, t.createdAt),
    index("leads_email_norm_idx").on(t.orgId, t.emailNormalized),
    index("leads_phone_idx").on(t.orgId, t.phoneE164),
    index("leads_owner_idx").on(t.orgId, t.ownerId),
    index("leads_status_idx").on(t.orgId, t.status),
    index("leads_follow_up_idx").on(t.orgId, t.nextFollowUpAt),
    index("leads_name_trgm_idx").using(
      "gin",
      sql`(lower(coalesce(${t.firstName},'') || ' ' || coalesce(${t.lastName},''))) gin_trgm_ops`,
    ),
  ],
);

/**
 * Append-only audit trail. The app role only has SELECT + INSERT, and a trigger
 * rejects UPDATE/DELETE for everyone (including the table owner).
 */
export const leadEvents = pgTable(
  "lead_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** insertion order, for a stable timeline when several events share a timestamp */
    seq: bigserial("seq", { mode: "number" }).notNull(),
    leadId: uuid("lead_id").notNull().references(() => leads.id),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    at: ts("at").notNull().defaultNow(),
    actorId: uuid("actor_id").references(() => users.id),
    actorKind: actorKindEnum("actor_kind").notNull(),
    type: eventKindEnum("type").notNull(),
    field: text("field"),
    oldValue: text("old_value"),
    newValue: text("new_value"),
    payload: jsonb("payload"),
  },
  (t) => [index("lead_events_lead_idx").on(t.leadId, t.at), index("lead_events_org_type_idx").on(t.orgId, t.type, t.at)],
);

/** Idempotency ledger for webhook submissions. */
export const intakeSubmissions = pgTable(
  "intake_submissions",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    submissionId: text("submission_id").notNull(),
    form: text("form").notNull(),
    leadId: uuid("lead_id").references(() => leads.id),
    receivedAt: ts("received_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.submissionId] })],
);

export const followUps = pgTable(
  "follow_ups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    leadId: uuid("lead_id").notNull().references(() => leads.id),
    dueAt: ts("due_at").notNull(),
    ownerId: uuid("owner_id").references(() => users.id),
    note: text("note"),
    doneAt: ts("done_at"),
    doneBy: uuid("done_by").references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("follow_ups_owner_due_idx").on(t.orgId, t.ownerId, t.dueAt), index("follow_ups_lead_idx").on(t.leadId)],
);

export const assignmentRules = pgTable("assignment_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  name: text("name").notNull(),
  priority: integer("priority").notNull(),
  conditions: jsonb("conditions").notNull().default({}),
  assignToUserId: uuid("assign_to_user_id").references(() => users.id),
  /** null + assignToUserId null = round robin across everyone who accepts leads */
  roundRobinPool: uuid("round_robin_pool").array(),
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const duplicateCandidates = pgTable(
  "duplicate_candidates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    leadA: uuid("lead_a").notNull().references(() => leads.id),
    leadB: uuid("lead_b").notNull().references(() => leads.id),
    matchReasons: text("match_reasons").array().notNull(),
    confidence: confidenceEnum("confidence").notNull(),
    similarity: real("similarity"),
    status: dupStatusEnum("status").notNull().default("open"),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    resolvedAt: ts("resolved_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("dup_pair_uq").on(t.leadA, t.leadB)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    leadId: uuid("lead_id").references(() => leads.id),
    readAt: ts("read_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt)],
);

export const savedViews = pgTable("saved_views", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  userId: uuid("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  query: text("query").notNull(), // URL query string of the leads list
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Small key/value store for integrations (e.g. the Wix sync cursor). */
export const integrationState = pgTable(
  "integration_state",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    key: text("key").notNull(),
    value: jsonb("value").notNull().default({}),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] })],
);

/**
 * Short-lived API access tokens cached between sync runs (e.g. Setmore's 2-hour token), so each run doesn't mint a
 * new one. Only the system role can read or write it (RLS); long-lived secrets stay in Vercel env vars.
 */
export const integrationTokens = pgTable(
  "integration_tokens",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    key: text("key").notNull(),
    token: text("token").notNull(),
    expiresAt: ts("expires_at").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] })],
);

/** Bookings pulled from a scheduler (Setmore). Read-only copy; matched to a lead by email/phone. */
export const appointments = pgTable(
  "appointments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    source: text("source").notNull(), // "setmore"
    externalId: text("external_id").notNull(),
    leadId: uuid("lead_id").references(() => leads.id),
    customerExternalId: text("customer_external_id"),
    customerName: text("customer_name"),
    email: text("email"),
    emailNormalized: text("email_normalized"),
    phoneE164: text("phone_e164"),
    serviceName: text("service_name"),
    staffName: text("staff_name"),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at"),
    status: text("status").notNull(), // confirmed | cancelled
    label: text("label"),
    notes: text("notes"),
    syncedAt: ts("synced_at").notNull().defaultNow(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("appointments_org_source_ext").on(t.orgId, t.source, t.externalId),
    index("appointments_org_starts").on(t.orgId, t.startsAt),
    index("appointments_lead").on(t.leadId),
  ],
);
export type Appointment = typeof appointments.$inferSelect;

/* ----------------------------- Fulfillment & Ops ----------------------------- */

/** A signed Goodshuffle project on the Ops board (one per project number). */
export const opsEvents = pgTable(
  "ops_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    project: text("project").notNull(), // Goodshuffle project number
    gsUid: text("gs_uid"),
    gsStatus: text("gs_status").notNull(), // signed | action_needed
    leadId: uuid("lead_id").references(() => leads.id),
    name: text("name").notNull(),
    client: text("client"),
    venue: text("venue"),
    eventDate: date("event_date", { mode: "string" }).notNull(),
    timeText: text("time_text"),
    salesLead: text("sales_lead"),
    notesInternal: text("notes_internal"),
    notesClient: text("notes_client"),
    links: jsonb("links").notNull().default({}),
    /** fingerprint of the calendar entry last applied (unchanged entries are skipped) */
    rawHash: text("raw_hash"),
    /** no longer in Goodshuffle's signed calendars (cancelled or moved back) */
    goneAt: ts("gone_at"),
    syncedAt: ts("synced_at").notNull().defaultNow(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ops_events_org_project").on(t.orgId, t.project), index("ops_events_org_date").on(t.orgId, t.eventDate)],
);

/** Pull sheet lines: Goodshuffle packages (fromGs) and the components the team adds under them. */
export const opsItems = pgTable(
  "ops_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    eventId: uuid("event_id").notNull().references(() => opsEvents.id),
    parentId: uuid("parent_id"),
    area: text("area").notNull(),
    name: text("name").notNull(),
    qty: numeric("qty", { mode: "number" }).notNull().default(1),
    logistics: boolean("logistics").notNull().default(false),
    fromGs: boolean("from_gs").notNull().default(false),
    /** a Goodshuffle line that disappeared from the project */
    removedAt: ts("removed_at"),
    pulledAt: ts("pulled_at"),
    pulledBy: uuid("pulled_by").references(() => users.id),
    loadedAt: ts("loaded_at"),
    loadedBy: uuid("loaded_by").references(() => users.id),
    returnedAt: ts("returned_at"),
    returnedBy: uuid("returned_by").references(() => users.id),
    returnedQty: numeric("returned_qty", { mode: "number" }),
    notes: text("notes"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("ops_items_event").on(t.eventId)],
);

/** Setup / teardown checklist for an event (generated from the template, plus the team's own). */
export const opsTasks = pgTable(
  "ops_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    eventId: uuid("event_id").notNull().references(() => opsEvents.id),
    phase: text("phase").notNull(), // setup | teardown
    area: text("area").notNull(),
    title: text("title").notNull(),
    auto: boolean("auto").notNull().default(false),
    sort: integer("sort").notNull().default(0),
    doneAt: ts("done_at"),
    doneBy: uuid("done_by").references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("ops_tasks_event").on(t.eventId), uniqueIndex("ops_tasks_auto_unique").on(t.eventId, t.phase, t.area, t.title)],
);
export type OpsEvent = typeof opsEvents.$inferSelect;
export type OpsItemRow = typeof opsItems.$inferSelect;
export type OpsTask = typeof opsTasks.$inferSelect;

export type Lead = typeof leads.$inferSelect;
export type NewLead = typeof leads.$inferInsert;
export type LeadEvent = typeof leadEvents.$inferSelect;
export type User = typeof users.$inferSelect;
export type AssignmentRule = typeof assignmentRules.$inferSelect;
export type FollowUp = typeof followUps.$inferSelect;

/* ----------------------------- Access & security ----------------------------- */

/** Modules of the app. Each user has a level per module (missing row = the role's default, see src/lib/access.ts). */
export const MODULES = ["sales", "ops", "floral", "finance", "admin"] as const;
export type Module = (typeof MODULES)[number];
export const ACCESS_LEVELS = ["none", "view", "edit", "manage"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export const userAccess = pgTable(
  "user_access",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    module: text("module", { enum: MODULES }).notNull(),
    level: text("level", { enum: ACCESS_LEVELS }).notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.userId, t.module] })],
);

/** Security-relevant actions (sign-ins, password/2-step changes, access changes). Append-only. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    at: ts("at").notNull().defaultNow(),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    action: text("action").notNull(), // e.g. auth.sign_in, auth.password_changed, access.changed
    target: text("target"), // e.g. user:<id>
    metadata: jsonb("metadata"),
    ip: text("ip"),
  },
  (t) => [index("audit_log_org_at_idx").on(t.orgId, t.at)],
);
export type AuditEntry = typeof auditLog.$inferSelect;

/* ----------------------------- Finance ----------------------------- */

/** One signed contract per Goodshuffle project, from a Goodshuffle export (re-importing updates it). */
export const financeContracts = pgTable(
  "finance_contracts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    project: text("project").notNull(), // Goodshuffle project number
    leadId: uuid("lead_id").references(() => leads.id),
    name: text("name"),
    client: text("client"),
    eventDate: date("event_date"),
    status: text("status"), // as exported (e.g. Signed, Completed)
    total: money("total"), // contract total incl. tax as exported
    paid: money("paid"),
    balance: money("balance"), // as exported; else total - paid
    currency: text("currency").notNull().default("CAD"),
    importId: uuid("import_id"),
    raw: jsonb("raw"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("finance_contracts_org_project_uq").on(t.orgId, t.project), index("finance_contracts_event_idx").on(t.orgId, t.eventDate)],
);
export type FinanceContract = typeof financeContracts.$inferSelect;

export const financeImports = pgTable("finance_imports", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  filename: text("filename"),
  rows: integer("rows").notNull().default(0),
  created: integer("created").notNull().default(0),
  updated: integer("updated").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  mapping: jsonb("mapping"),
  importedBy: uuid("imported_by").references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Read-only copy of Wave (accounting) invoices, matched to a Goodshuffle contract by project number. */
/**
 * The master order list (OneDrive: 002 Quotes Sales and Proposals / 01. ... / "Luxel Orders" workbook, sheet "Orders 2026").
 * Read-only mirror: each sync replaces the whole set with the newest file's raw rows. Never edited in the app.
 */
/* ------------------------------ Floral orders ------------------------------ */

/** Flower catalog: what the florist orders, from whom, and in what pack size (roses by 25, hydrangeas by 35, greens by the bunch). */
export const floralFlowers = pgTable(
  "floral_flowers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    name: text("name").notNull(),
    supplier: text("supplier"),
    packSize: numeric("pack_size", { mode: "number" }).notNull().default(1),
    unit: text("unit").notNull().default("stem"), // stem | bunch
    costPerUnit: numeric("cost_per_unit", { mode: "number" }), // what Luxel pays per stem or bunch (blank until the team fills it)
    leadDays: integer("lead_days").notNull().default(4), // order this many days before the event (transit + processing)
    active: boolean("active").notNull().default(true),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("floral_flowers_org_name").on(t.orgId, t.name)],
);

/**
 * Recipe library: one arrangement type (e.g. "Low centerpiece, Effortless") with stems per unit. `match` holds lower-case words that
 * a Goodshuffle line name must all contain for this recipe to be used; `perFoot` recipes multiply by the feet in the item name.
 */
export const floralRecipes = pgTable(
  "floral_recipes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    name: text("name").notNull(),
    category: text("category").notNull(), // table | bouquet | personal | ceremony | lobby | other
    description: text("description"),
    match: text("match").array().notNull().default(sql`'{}'::text[]`),
    priority: integer("priority").notNull().default(0),
    perFoot: boolean("per_foot").notNull().default(false),
    stems: jsonb("stems").$type<Record<string, number>>().notNull().default({}), // flower name -> stems per unit
    active: boolean("active").notNull().default(true),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("floral_recipes_org_name").on(t.orgId, t.name)],
);

/**
 * A florist line for one event (the "Orders Master" rows). Lines made from Goodshuffle carry `opsItemId`; the team's edits are theirs:
 * once `edited` is set, regeneration never changes quantity, recipe or stems again (it only flags a removed Goodshuffle line).
 */
export const floralLines = pgTable(
  "floral_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    eventId: uuid("event_id").notNull().references(() => opsEvents.id),
    opsItemId: uuid("ops_item_id").references(() => opsItems.id),
    area: text("area"),
    name: text("name").notNull(),
    quantity: numeric("quantity", { mode: "number" }).notNull().default(1),
    recipeId: uuid("recipe_id").references(() => floralRecipes.id),
    stems: jsonb("stems").$type<Record<string, number>>().notNull().default({}), // flower name -> stems per unit (copied from the recipe)
    instructions: text("instructions"),
    source: text("source").notNull().default("auto"), // invoice | team (auto: legacy Goodshuffle-item drafts)
    sourceKey: text("source_key"), // invoice piece key ("inv:<block>-<item>") so re-syncs update the same line
    edited: boolean("edited").notNull().default(false),
    removedAt: ts("removed_at"),
    updatedBy: uuid("updated_by").references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("floral_lines_event").on(t.orgId, t.eventId), uniqueIndex("floral_lines_ops_item").on(t.opsItemId), uniqueIndex("floral_lines_source_key").on(t.eventId, t.sourceKey)],
);

/** What the client's invoice says about flowers (its Notes: palette, "faux except personal flowers"…) and which file it came from. */
export const floralEventNotes = pgTable("floral_event_notes", {
  eventId: uuid("event_id").primaryKey().references(() => opsEvents.id),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  notes: text("notes"),
  sourceFile: text("source_file"),
  invoiceDate: date("invoice_date", { mode: "string" }),
  syncedAt: ts("synced_at").notNull().defaultNow(),
});

/** What the team actually ordered for a weekend, per flower (the "Ordered? / From whom?" columns). */
export const floralOrdered = pgTable(
  "floral_ordered",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    weekStart: date("week_start", { mode: "string" }).notNull(),
    flower: text("flower").notNull(),
    ordered: numeric("ordered", { mode: "number" }),
    supplier: text("supplier"),
    note: text("note"),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.weekStart, t.flower] })],
);

export const orderBook = pgTable(
  "order_book",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    row: integer("row").notNull(), // row order in the source sheet
    invoiceType: text("invoice_type"), // Invoice / Proforma
    invoiceNumber: text("invoice_number"),
    bookedOn: date("booked_on"),
    venue: text("venue"),
    eventDate: date("event_date").notNull(),
    client: text("client"),
    total: money("total").notNull(), // incl. HST
    net: money("net"), // before HST
    balance: money("balance"),
    status: text("status"),
    deposit: money("deposit"), // deposit received, as recorded in the master list
    finalPayment: money("final_payment"),
    paymentMethod: text("payment_method"), // E-transfer / Cheque / Cash / blank
    syncId: uuid("sync_id").notNull(),
  },
  (t) => [index("order_book_event_idx").on(t.orgId, t.eventDate)],
);
export type OrderBookRow = typeof orderBook.$inferSelect;

export const orderBookSyncs = pgTable("order_book_syncs", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  sourceFile: text("source_file").notNull(),
  sourceModifiedAt: ts("source_modified_at"),
  latestBookedOn: date("latest_booked_on"),
  rows: integer("rows").notNull(),
  skipped: integer("skipped").notNull().default(0),
  /** what the Won check did after this sync (src/server/won.ts): counts and record ids */
  wonCheck: jsonb("won_check"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const waveInvoices = pgTable(
  "wave_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    waveId: text("wave_id").notNull(),
    businessId: text("business_id").notNull(),
    invoiceNumber: text("invoice_number"),
    status: text("status").notNull(), // Wave: DRAFT, SAVED, SENT, VIEWED, UNPAID, PARTIAL, PAID, OVERDUE
    title: text("title"),
    poNumber: text("po_number"),
    invoiceDate: date("invoice_date"),
    dueDate: date("due_date"),
    customerName: text("customer_name"),
    total: money("total"),
    amountDue: money("amount_due"),
    currency: text("currency"),
    viewUrl: text("view_url"),
    project: text("project"), // Goodshuffle project number found on the invoice
    contractId: uuid("contract_id").references(() => financeContracts.id, { onDelete: "set null" }),
    /** line items as Wave reports them: amount, income/liability account, sales taxes (null: not read yet) */
    items: jsonb("items").$type<WaveItem[] | null>(),
    taxTotal: money("tax_total"),
    waveModifiedAt: ts("wave_modified_at"),
    syncedAt: ts("synced_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("wave_invoices_org_wave_uq").on(t.orgId, t.waveId), index("wave_invoices_contract_idx").on(t.contractId)],
);
export type WaveInvoice = typeof waveInvoices.$inferSelect;
export interface WaveItem {
  description: string | null;
  quantity: number | null;
  subtotal: number | null;
  account: { name: string; type: string | null; subtype: string | null } | null;
  taxes: { name: string; amount: number | null }[];
}

/** Read-only copy of Wave's chart of accounts with current balances (refreshed every sync). */
export const waveAccounts = pgTable(
  "wave_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    waveId: text("wave_id").notNull(),
    businessId: text("business_id").notNull(),
    name: text("name").notNull(),
    displayId: text("display_id"),
    type: text("type").notNull(), // ASSET, LIABILITY, EQUITY, INCOME, EXPENSE
    subtype: text("subtype"), // e.g. CASH_AND_BANK, COST_OF_GOODS_SOLD, OPERATING_EXPENSE
    normalBalance: text("normal_balance"), // DEBIT / CREDIT
    archived: boolean("archived").notNull().default(false),
    balance: money("balance"), // in the business currency
    syncedAt: ts("synced_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("wave_accounts_org_wave_uq").on(t.orgId, t.waveId)],
);
export type WaveAccount = typeof waveAccounts.$inferSelect;

/** One balance per Wave account per day (Toronto date), kept at the day's last sync: balance history from the API. */
export const waveBalanceSnapshots = pgTable(
  "wave_balance_snapshots",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    waveId: text("wave_id").notNull(),
    day: date("day").notNull(),
    name: text("name").notNull(),
    type: text("type").notNull(),
    subtype: text("subtype"),
    balance: money("balance"),
    takenAt: ts("taken_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.waveId, t.day] }), index("wave_snapshots_day_idx").on(t.orgId, t.day)],
);

/**
 * Wave transactions uploaded as CSV (Wave's API can't list transactions). One upload = one import; finishing an
 * upload replaces older lines for the same dates, so lines from "staging" imports are never read.
 */
export const waveLedgerImports = pgTable("wave_ledger_imports", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id),
  filename: text("filename"),
  format: text("format").notNull(), // general_ledger | transactions
  dateFrom: date("date_from").notNull(),
  dateTo: date("date_to").notNull(),
  status: text("status").notNull().default("staging"), // staging | done
  amountOnly: boolean("amount_only").notNull().default(false), // one signed amount column: sign checked on finish
  lines: integer("lines").notNull().default(0),
  /** starting balances by account name (general ledger report only) */
  openings: jsonb("openings").$type<Record<string, number>>(),
  summary: jsonb("summary").$type<Record<string, unknown>>(),
  importedBy: uuid("imported_by").references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
});
export type WaveLedgerImport = typeof waveLedgerImports.$inferSelect;

export const waveLedgerLines = pgTable(
  "wave_ledger_lines",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    importId: uuid("import_id").notNull().references(() => waveLedgerImports.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    account: text("account").notNull(),
    waveId: text("wave_id"), // matched Wave account, when the name matches
    type: text("type"), // ASSET, LIABILITY, EQUITY, INCOME, EXPENSE (null: unknown account)
    subtype: text("subtype"),
    description: text("description"),
    txn: text("txn"),
    debit: money("debit").notNull().default(0),
    credit: money("credit").notNull().default(0),
  },
  (t) => [index("wave_ledger_lines_day_idx").on(t.orgId, t.day), index("wave_ledger_lines_import_idx").on(t.importId)],
);

/** Venues the team merged by hand: every name grouped under from_key counts as into_key. Undo deletes the row. */
export const venueMerges = pgTable(
  "venue_merges",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    fromKey: text("from_key").notNull(),
    intoKey: text("into_key").notNull(),
    fromName: text("from_name").notNull(),
    mergedBy: uuid("merged_by").references(() => users.id),
    mergedAt: ts("merged_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.fromKey] }), index("venue_merges_into_idx").on(t.orgId, t.intoKey)],
);

/** What the team knows about a venue (load-in, contacts, rules), keyed by venueKey() of its name. */
export const venueNotes = pgTable(
  "venue_notes",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    key: text("key").notNull(),
    name: text("name").notNull(),
    address: text("address"),
    contact: text("contact"),
    loadIn: text("load_in"),
    notes: text("notes"),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] })],
);

/** Web push subscriptions (phone / browser) for instant new-inquiry alerts. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    label: text("label"),
    createdAt: ts("created_at").notNull().defaultNow(),
    lastOkAt: ts("last_ok_at"),
  },
  (t) => [uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint), index("push_subscriptions_user_idx").on(t.userId)],
);

/**
 * Anonymous funnel events from public tools (the website estimator): no names, emails or IP addresses.
 * One row per visit (`session`, a random id the browser makes), event and step, so repeats are ignored and a
 * visit can only ever add a handful of rows. Written by /api/track as the system; read on Insights (sales: view).
 */
export const funnelEvents = pgTable(
  "funnel_events",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    tool: text("tool").notNull(), // "estimator"
    session: text("session").notNull(),
    event: text("event").notNull(), // tool_started | step_viewed | value_delivered | lead_captured | cta_clicked
    step: text("step").notNull().default(""), // step or button name, "" when none
    context: text("context"), // event category the visitor picked (e.g. "weddings"), never personal data
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.tool, t.session, t.event, t.step] }), index("funnel_events_created_idx").on(t.orgId, t.tool, t.createdAt)],
);

/** Stage exit checklist: which items the team has ticked for a lead at a stage (items come from Settings). */
export const stageChecks = pgTable(
  "stage_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id),
    leadId: uuid("lead_id").notNull().references(() => leads.id),
    stage: text("stage").notNull(),
    item: text("item").notNull(),
    checkedBy: uuid("checked_by").references(() => users.id),
    checkedAt: ts("checked_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("stage_checks_uq").on(t.leadId, t.stage, t.item), index("stage_checks_lead").on(t.leadId)],
);
