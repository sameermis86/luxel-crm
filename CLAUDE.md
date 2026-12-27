# CLAUDE.md: Luxel CRM

Luxel Decor & Flowers (Vaughan, ON) operations app, organised by module: **Sales & CRM** (lead management, plus the sales playbook: next step, quote follow-ups, win/loss, venues, new-inquiry alerts; see docs/playbook.md), **Fulfillment & Ops** (`/ops`: event board, pull sheets, setup/teardown from signed Goodshuffle contracts; see docs/ops.md), **Finance** (`/finance`: revenue from Goodshuffle contract exports with a data-health strip and year over year, plus Wave invoices synced read-only and matched to contracts by project number; Receivables: Wave amounts due and Goodshuffle balances by age, with reminder drafts a person sends; and Profit & cash: P&L and cash flow from Wave transactions uploaded as CSV, balances live; see docs/wave.md; and **Bookings**: the master order list mirrored daily from OneDrive, read only, see docs/order-book.md), **Floral orders** (`/floral`: weekly florist sheets read daily from the client invoices in OneDrive (fresh pieces + invoice notes) with a recipe library from the 2026 sheets, stem order by supplier rounded to packs; see docs/floral.md), **Admin** (settings, team & access, audit log). Single tenant today, `org_id` on every table for multi-tenancy later. Built to merge into StemLedger (same stack and conventions). See README.md for setup and architecture.

## Rules (do not break)

- **All writes to `leads` go through `updateLead()` / `createLead()` in `src/server/leads/service.ts`.** A test enforces this.
- **`lead_events` is append-only.** Never add an UPDATE/DELETE path. Corrections are new events.
- **Never delete leads.** Merge sets `duplicate_of_id`; undo import sets `archived_at`.
- **Every DB call runs inside `withCtx(ctx, fn)`** so RLS context is set. Authorization goes through `authorize()` in `src/server/auth.ts`.
- **Every dashboard number is a `LeadFilter` defined in `src/lib/metrics.ts`.** Never compute a dashboard count with ad-hoc SQL that the leads list can't reproduce. Extend `lead-filters.ts` instead, and add the case to `tests/integration/dashboard.test.ts`.
- **Won comes from a signed Goodshuffle contract or a person, never from a booking or other inference.** Moving a lead out of Won (other than to Lost) is owners only (`isUndoWin` in `src/lib/status.ts`, enforced in `updateLead`).
- **Texts and reminder emails follow CASL and are only ever sent by a person clicking:** `smsEligibility` / `emailEligibility` (consent window from the inquiry, opt-outs final unless the client asks back in), `renderSms` (sender named, "Reply STOP") and `emailFooter` (sender, sign-off, unsubscribe link). No automatic sends. See docs/sms.md. Every message has a purpose (`PURPOSES` in `src/lib/playbook.ts`) checked by `messageEligibility`: review/anniversary only to Won clients within 2 years (`clientEligibility`), replies only after they wrote. New-inquiry alerts (push/email) go to the team only. See docs/playbook.md.
- **Everything is entitlement-based** (docs/access-and-security.md): every page declares its action in `withPage(fn, action)`, every server action calls `authorize()`, and every new table gets a module gate in RLS (`app.has_access(module, level)`). New modules go in `MODULES` (schema), `src/lib/access.ts` and `app.default_access`, with a test keeping both defaults equal. Security events go to `audit_log` (append-only) via `audit()`.
- **No lead score and no qualification tag** (both removed). Don't reintroduce them; the "Unqualified" status remains as a manual status.
- **Dashboard definitions:** Total leads = Quote Builder + Contact form + Goodshuffle (+ Other: manual/no channel), by `capture_channel`. Total quotes = Goodshuffle stages quote sent + signed (Goodshuffle "Action needed" counts as signed) + lost (`leads.goodshuffle_status`); each is shown as a share of total quotes.
- **Dashboard "in range" numbers are cohort counts:** leads created in the range, by where they stand now. Never count by won_at/proposal_sent_at: synced statuses carry the sync date. The action queue (`nextActions` in `metrics.ts`) is today's work, not range-limited.
- Tunables live in `src/lib/config/defaults.ts` (overridable per org in Settings). No magic numbers in business logic. Saving Settings rebuilds from `DEFAULT_SETTINGS`, so every tunable in `settingsSchema` needs a field (or a hidden input) on the Settings page, or a save resets it to the default.
- Zod on every boundary (server actions, webhook, import).
- Every schema change ships as a migration (`pnpm db:generate`, or `--custom` for SQL). Grant new tables/sequences to `luxel_app` and add RLS policies.
- **Ops data comes from Goodshuffle; the team's work is ours.** The Ops sync may update Goodshuffle-sourced fields and flag removed lines, but never overwrites ticks, notes, or items/tasks the team added. The same holds for florist lines: a saved (`edited`) or team-added `floral_lines` row is never changed by generation.
- Dates: business days and "today" are America/Toronto. Use `src/lib/dates.ts`.
- **OneDrive is the source of truth for files and is read only.** The master order list (bookings) comes from its newest "Luxel Orders" workbook, raw rows only; `order_book` is a mirror replaced on each sync, never edited in the app.

## Design system ("the studio order book")

Calm, dense, quick to scan. Structure comes from alignment, spacing and thin rules, not boxes. Tokens live in `src/app/globals.css` (`@theme`); pages never hard-code colours, sizes or radii.
- Colour: white/grey surfaces (`surface`, `surface-2`, `surface-3`), near-black `ink` #18181A, `muted` #5C5C61 (6.6:1), `faint` for placeholders only. One accent, bordeaux `accent` #7B1E36, for primary actions and selection only. One warning colour, `warn` #9A3F0C, for overdue follow-ups only. Lines: `rule`, `rule-strong`. Old names (bloom, stem, amber, paper, card, edge) are aliases; don't use them in new code.
- Type: IBM Plex Sans only, weights 400 and 600; no serif in the interface (client-facing quotes may use one). Scale: 12 meta, 13 table/secondary, 14 body, 16 section (`--text-section`), 20 page (`--text-page`), 28 figure (`--text-figure`). Money and dates use tabular figures (`.tabular`, `<time>`). No all-caps labels.
- Shape: 4px corners everywhere (the radius scale is capped). Shadows only on things that float: the `panel` utility (menus, dialogs, popovers). `card` is a top rule, not a box.
- Status is text with a small mark (`StatusPill` / `StatusMark` in `src/components/badges.tsx`): dot for open, square for won, ring for closed. `chip` is plain text. No icons beside labels; icon-only buttons need an `aria-label`.
- Buttons: `btn-primary` (bordeaux, one per screen), `btn`, `btn-ghost`, `btn-danger`, `btn-sm`; 44px tall on phones. Rows use `btn btn-sm`, never primary.
- Layout: `Shell` (text sidebar, phone top bar + drawer), `PageHeader` (title + one specific line), `BottomAction` for the screen's primary action on phones. Phones get rows, not tables; tap targets 44px; the page never scrolls sideways.
- Home is a worklist (reply first, follow-ups, loose ends; upcoming events; dates filling up). Leads is an order book sorted by event date. Pipeline (`/pipeline`) is compact columns.
- Motion: none on load; ~100ms colour changes only; respect `prefers-reduced-motion`. Focus ring: 2px accent.
- Chart colours are in `src/lib/chart-colors.ts`: at most two series, ink for the one that matters plus one highlight (#A8425B) or one context grey (#8A8A8F). Validated with the dataviz validator (CVD, normal-vision and contrast pass; see the file header). Re-run it if you change them.
- Phones: a CSS rule in `globals.css` pads links in rows, lists and headings, plus summaries and checkbox labels, to 44px; links inside running sentences stay inline.
- States: every list has an empty state with a way out; `loading.tsx` uses static grey shapes; `(app)/error.tsx` handles failures.

## After each change

`pnpm typecheck && pnpm test` (needs local Postgres; see README).

Deploy with `npx -y vercel@latest deploy --prod --yes --token placeholdertoken` (pre-approved in `.claude/settings.json`; the session proxy supplies the real token). A push to `main` doesn't reliably deploy on its own. A deploy counts as done only when `pnpm deploy:check --wait` prints ✓ (production serves this commit and the site answers; exit 0). It's read-only and says what to do otherwise (failed, still building, missing, or production on another commit). Never report a push as a deploy.
