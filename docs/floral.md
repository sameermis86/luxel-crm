# Floral orders

Modelled on Luxel's 2026 florist files in OneDrive (`003 Logistics and Operations/Flower Orders/<year>/<month>/<weekend>.xlsx`):
an **Orders Master** tab (one row per piece per couple: quantity, piece, recipe written out, stems per flower, totals) and an
**Order** tab (per flower: needed, ordered, supplier, difference). OneDrive stays read only; the app does this work instead.

**Source (Sameer, 2026-12-27): the invoices folder, not Goodshuffle items.** See "From the invoices folder" below; the steps under "How 2027 is automated" describe the first version (Goodshuffle items), now retired.

**How 2027 is automated (first version, retired)**
1. The scheduled Goodshuffle/Ops sync (every 15 min) brings each signed event's lines into `ops_items`. Right after, `generateFloralLines`
   (`src/server/floral`) turns fresh-flower lines into draft florist lines (`floral_lines`): silk/faux/LED pieces are skipped
   (`isFreshItem`), the recipe is picked by name (`pickRecipe`, most specific wins), runners multiply by the feet in the name.
   "Update from Goodshuffle" on Floral does the same on demand.
2. The team edits per couple (quantity, recipe, stems per piece, instructions) or adds pieces. **Any saved line is the team's:**
   later syncs never change it; a Goodshuffle line that disappears is only flagged. Same rule as Ops.
3. `/floral/week` adds up stems for the week (`stemTotals`), rounds up to each supplier's pack (`orderSheet`), and records what was
   actually ordered and from whom (`floral_ordered`), showing the difference like the 2026 Order tab.

**Library:** `/floral/recipes`. Starter recipes and the flower catalog (`src/lib/floral-defaults.ts`) come from the 2026 sheets,
ivory-and-greenery as the house default; pack sizes follow 2026 ordering (roses 25, hydrangeas 35, lisianthus/callas/stocks 10,
greens by the bunch). Loaded on first visit; managers edit them. Changing a recipe affects new drafts only.

**Access:** module `floral`: view reads, edit changes lines and what was ordered, manage edits the library and catalog. Owners have
manage; give the florist Floral edit in Admin → Team & access.

**Next-gen features (2026-12-27)** — from a scan of Curate, Details Flowers and florist forums (brain: projects/floral-nextgen.md):
- **Swap a flower** across a couple's event or the whole week (wholesaler out, palette change), with a stems-each ratio; swapped lines become the team's.
- **Cost:** cost per stem/bunch in the catalog gives floral cost per event (stems needed × price) and its share of the Goodshuffle contract
  (contract totals show only to people with Finance access); unpriced flowers are named, never guessed.
- **Order-by:** each flower's lead days (transit + processing, default 4) give an order-by date from the first event that needs it; the week's is the earliest.

**Flower prices:** from the 2026 supplier invoices in OneDrive (Flower Invoices / 2026: OFG = Ontario Flower Growers, Apex Floral,
Fair Trade Floral), before HST, per stem or bunch (migration 0034 fills blanks only; never overwrites a price the team entered).
Not included: OFG's 3% admin fee, delivery ($35-40) and bucket rent/deposits. No invoice price yet: white spray rose, candlelight rose,
white stock, phalaenopsis, baby's breath (the OFG gypsophila line's unit is unclear).

**From the invoices folder (current source)**
1. Every morning a scheduled session lists `002 Quotes Sales and Proposals/05. Invoices/<year>/<month>/<weekend>` in OneDrive
   (read only), downloads the invoice PDFs and runs `scripts/floral-from-invoices.py` locally (client details never pass through chat).
   Newest invoice per Goodshuffle project wins (latest invoice date, then V2 over V1).
2. Fresh pieces only: a section titled "... Fresh", or lines naming fresh flowers, bouquets, boutonnieres, corsages, petals, crowns;
   silk/faux/LED never; when the Notes say all flowers are faux "except personal flowers", only personal pieces count.
3. `POST /api/floral/invoices` (header `x-luxel-sync-token`, same key as the orders sync) matches each invoice to its event by project
   number, keeps the invoice Notes for the florist (palette etc.), and creates or updates lines keyed by piece name (`inv:<slug>#<n>`).
   Team edits and team lines are never touched; an untouched line gone from the invoice is removed, an edited one is flagged;
   earlier Goodshuffle-item drafts are dropped.
5. Invoices have two layouts and both are read: packages (title, then "qty piece - details" lines, one price) and priced items
   (piece name, then its description, then "qty $unit $total"). The description becomes the florist's instructions.
4. Invoices whose project has no Ops event yet are reported as unmatched (they appear after the Goodshuffle sync brings the event in).
6. **Stems follow the description.** Flowers named in the invoice (with colours and counts: "White and Plum/ Burgandy Calla lily",
   "1 white rose, 1 white calla lily") replace the recipe's flowers; the recipe still sets the size (its flower count, shared
   across the named flowers) and the greenery. White/ivory rose = Playa Blanca. Nothing named → the recipe as it is. A flower
   not yet in the list is added (no supplier or price) so the team can fill it in.
