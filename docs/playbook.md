# Sales playbook

Nine features that help the team answer fast, follow up on time, and keep booked clients close. Nothing here
sends anything to a client by itself: every client message is a draft a person reviews and sends with a click.

## Next step on every lead (`nextStep` in `src/lib/playbook.ts`)

One rule-based answer to "what should we do with this lead now?", shown as a banner on the lead page and used by
the Quotes page, the follow-ups page and alerts. In order:

1. Closed (Lost, Unqualified, Not reachable): nothing.
2. The client wrote and we haven't answered: **Reply** (now).
3. Won: **Review ask** 2–60 days after the event; **Anniversary note** from 3 days before to 14 days after the
   anniversary, while under 2 years from booking, once a year. Otherwise "Booked".
4. Consultation booked in Setmore: open the **prep sheet**.
5. Never contacted: **First reply** (now).
6. Quote out: **follow-ups on day 2, 7 and 14** after the quote (`QUOTE_STEPS`), then "Decide: keep or close"
   after 21 days with no answer. In between: "Waiting on the client".
7. Otherwise: the follow-up date, if any.

Facts come from `contactFacts()` (`src/server/playbook.ts`): last outbound (text, call, sent email), last inbound
email, follow-ups since the quote, review/anniversary already sent (`payload.purpose` on the logged event), next
Setmore appointment.

## Messages with a purpose

The lead page's Message panel has a tab per purpose that applies: first reply, reply, quote follow-up, reminder,
review, anniversary. Templates per purpose (email and text) are in `settings.playbook` (defaults in
`src/lib/config/defaults.ts`). `{review_link}` fills from Settings → Sales playbook.

CASL (`messageEligibility`), per purpose:

| Purpose | Who | Window |
| --- | --- | --- |
| first reply, quote follow-up, reminder | not Won | 6 months from the inquiry (`emailEligibility` / `smsEligibility`) |
| reply | anyone who wrote to us | they asked; still blocked by an opt-out |
| review, anniversary | Won only (`clientEligibility`) | 2 years from booking or the event |

Opt-outs are final for every purpose. Replies to an email are threaded (`In-Reply-To`/`References` from the last
inbound message).

## Fast first reply alerts (`src/server/alerts.ts`)

When a fresh inquiry arrives (Wix form, Quote Builder; not imports; under `followUps.newLeadAlertHours` old),
`newInquiryAlert` sends a web push to the owner (or everyone accepting leads), an in-app notification, and an
email from info@ to anyone a push didn't reach. Internal only. It includes the date check and links to the
drafted first reply. It never throws.

Push uses VAPID keys derived from `SESSION_SECRET` (no extra secret; rotating it means turning alerts on again).
Each person turns it on per device in My account. iPhone: Add to Home Screen first.

Dashboard: "Time to first reply" (median from inquiry to our first contact, `replySpeed`).

## Quotes, lost reasons, win/loss

- `/quotes`: every open quote, its follow-up step, and what needs doing today. Lost quotes without a reason can
  be given one.
- `/insights`: win rate by first-reply speed, source, budget, event type, venue, and why we lose. Cohort of leads
  that inquired in the period and are now Won or Lost.

## Forecast (`/finance/forecast`)

Next 12 months by event month: signed contracts plus open quotes × the quote win rate of the last 12 months
(fallback `forecast.defaultWinRate` with fewer than 10 decided quotes), before sales tax. Costs from the uploaded
Wave transactions (last `forecast.costMonths` months). Cash adds each month's profit to today's bank balance.

## Can we take this date? (`dateCheck`)

Booked events (Ops board, plus Won leads not on it yet) and open quotes on the day and either side. Busy when
booked ≥ `playbook.maxEventsPerDay` (default 3). Shown on the lead page, the prep sheet and the alert.

## Venues & partners (`/venues`)

Every venue we've had an inquiry for, grouped by `venueKey()` (drops "the", "banquet hall", "centre" etc.), with
win rate, upcoming and past events, and team notes (load-in, contact; `venue_notes`, audited).
Names `venueKey()` can't join (same place, different name) are merged by hand on the venue page: `venue_merges`
maps one key into another (chains follow through, loops are refused), leads themselves are not changed, notes
move over when the target has none, and Undo deletes the merge. Audited as venue.merged / venue.unmerged.
Everything that groups by venue uses `venueResolver()` (list, venue page, win/loss, prep sheet). Partners: referral
sources by leads and bookings.

## Prep sheet (`/leads/[id]/prep`)

One printable page before a consultation: event, the date check, venue history, the timeline so far, and the
questions to cover.
