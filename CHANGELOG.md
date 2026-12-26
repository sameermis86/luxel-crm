# Changelog

Notable changes and the decisions behind them, newest first. Day-to-day history is in git; business context is in the luxel-brain repo (`projects/luxel-app.md`).

## 2026-12-26
- **Leads list, focus first:** "Focus" chips (Needs reply, Overdue, Due today, Quotes to chase, No next step, Never answered) with counts, from the same `nextActions` filters as the dashboard (so counts match; covered by the dashboard acceptance test), one click to filter, active chip highlighted; phone filters fold behind "Search & filters"; table fits a laptop (record number under the name, Consultation + Next follow-up merged into Next step with "Overdue · …" in red, Source only on very wide screens).
- **Dashboard, actionable first:** a "What's changing" strip (up to 3 insights from `src/lib/dashboard-insights.ts`, each with one next step: slow first replies with the win-rate gap when both groups have ≥5 decided leads, the biggest slipping backlog with its oldest wait, lead flow vs the previous period), Next best actions moved above the numbers (3 per group), "vs previous N days" on lead counts (`priorPeriod`, each a LeadFilter covered by the dashboard acceptance test), Quotes collapses to one line when empty, smaller number tiles.
- **Estimator funnel:** anonymous step tracking (`/api/track`, `funnel_events`, migration 0029) and Insights → "Website estimator: where visitors stop".
- **`pnpm deploy:check`** (`scripts/deploy-check.ts`, logic in `src/lib/deploy-check.ts`): is this commit live on production? Read-only; exit 0 only when it is. Why: the Finance push of Dec 26 (b35530e) created no Vercel deployment and was reported as deployed. Node's fetch needs `NODE_USE_ENV_PROXY=1` behind the session proxy (set in the script).
- **Finance:** Receivables page (Wave amounts due and Goodshuffle balances by age, balances due before events, reminder drafts a person sends), data-health strip, year over year, signed but not invoiced; Settings → Finance: receivables. Reverses the earlier "revenue only" choice (owner's decision).
- **CLAUDE.md rules:** Settings save rebuilds from defaults (every tunable needs a field); deploys must be confirmed live.
