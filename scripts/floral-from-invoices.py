#!/usr/bin/env python3
"""
Read Luxel's Goodshuffle invoice PDFs (OneDrive: 002 Quotes Sales and Proposals / 05. Invoices / <year> / <month> / <weekend>)
and output the fresh-flower pieces per event as JSON for POST /api/floral/invoices.

  python3 scripts/floral-from-invoices.py <pdf> [<pdf> ...] > floral-invoices.json
  (each argument may be "path::original file name" when the saved file has a generated name)

Per project (Goodshuffle number) only the newest invoice is kept (latest invoice date, then the higher version in the name).
A piece is fresh when its section says "Fresh", or the line names fresh flowers / bouquets / boutonnieres / corsages, and it
is not silk/faux/LED. When the invoice notes say all flowers are faux "except personal flowers", only personal pieces count.
Prints counts only (no client details) to stderr.
"""
import datetime, json, re, subprocess, sys

HDR = "Description Qty Unit Total"
PRICE1 = re.compile(r"^(\d+(?:\.\d+)?) -?\$[\d,]+\.\d\d$")
PRICE2 = re.compile(r"^(\d+(?:\.\d+)?) -?\$[\d,]+\.\d\d -?\$[\d,]+\.\d\d$")
INLINE = re.compile(r"^(.*\D)\s(\d+(?:\.\d+)?) -?\$[\d,]+\.\d\d -?\$[\d,]+\.\d\d$")
FLOWER_NAMES = re.compile(r"\b(roses?|spray roses?|calla|lil(y|ies)|hydrangeas?|peon(y|ies)|lisianthus|ranunculus|orchids?|phalaenopsis|greenery|eucalyptus|ruscus|salal|snapdragons?|baby'?s breath|gypsophila|carnations?|mums?|tulips?|anemones?|dahlias?|stock|delphinium|amaranthus|pampas)\b", re.I)
ITEM = re.compile(r"^(\.{2,}\s*)?(\d+(?:\.\d+)?)(\s*\*\s*\d+(?:\.\d+)?)?\s+(.+)$")
INLINE_PRICE = re.compile(r"\s+\d+(\.\d+)? \$[\d,]+\.\d\d \$[\d,]+\.\d\d$")
FRESH_WORDS = re.compile(r"fresh|bouquet|boutonn?i[eè]re|corsage|flower girl|petals|flower crown|floral crown|toss", re.I)
PERSONAL = re.compile(r"bouquet|boutonn?i[eè]re|corsage|flower girl|crown|toss", re.I)
NOT_FRESH = re.compile(r"\b(silk|faux|artificial|led|acrylic|delivery|pick ?up|setup|set up)\b", re.I)


def text_of(path):
    return subprocess.run(["pdftotext", "-raw", "-l", "2", path, "-"], capture_output=True, text=True, check=True).stdout


FOOTER = re.compile(r"(\(#\d+\) \d+ of \d+$)|(^\d{1,2}/\d{1,2}/\d{4} \d{1,2}:\d\d [AP]M E[SD]T)|Trowers|^LUXEL DECOR AND FLOWERS$|^Memo: Invoice|^Make checks payable|^Phone: \(|luxeldecor\.com$|^Vaughan, ON", re.I)
END = {"Logistics", "Totals", "Payments", "Payment Schedule", "Terms and Conditions"}


def parse(text, file_name):
    project = (re.search(r"Invoice #(\d+)", text) or [None, None])[1]
    raw = [l.strip() for l in text.split("\n")]
    # page headers/footers (print time, page x of y, Luxel's own address) are not part of any section
    lines = [l for l in raw if not FOOTER.search(l)]
    inv = re.search(r"Invoice Date ([A-Z][a-z]{2} \d{1,2}, \d{4})", text)
    invoice_date = datetime.datetime.strptime(inv[1], "%b %d, %Y").date().isoformat() if inv else None
    ev = re.search(r"(\d{1,2})/(\d{1,2})/(\d{4}) - ", text)
    event_date = f"{ev[3]}-{int(ev[1]):02d}-{int(ev[2]):02d}" if ev else None
    notes = ""
    if "Notes" in raw and "Event Information" in raw:
        a, b = raw.index("Notes"), raw.index("Event Information")
        if a < b: notes = " ".join(l for l in raw[a + 1:b] if l)
    faux_except_personal = bool(re.search(r"(all|everything)[^.]{0,40}(faux|silk)[^.]{0,60}except[^.]{0,20}personal", notes, re.I))
    all_faux = bool(re.search(r"(all|everything)[^.]{0,40}(faux|silk)", notes, re.I)) and not faux_except_personal

    pieces, seen = [], {}

    def add(name, desc, qty, section, package_fresh):
        name, desc = name.strip(), (desc or "").strip()
        t = f"{name} - {desc}" if desc else name
        if qty <= 0 or NOT_FRESH.search(name) or re.search(r"\bempty\b", t, re.I): return
        if re.search(r"\b(silk|faux|artificial)\b", desc, re.I) and not re.search(r"\bfresh\b", desc, re.I): return
        fresh = package_fresh or bool(FRESH_WORDS.search(t)) or bool(FLOWER_NAMES.search(t))
        if faux_except_personal and not (PERSONAL.search(t) or re.search(r"\bfresh\b", t, re.I)): fresh = False
        if all_faux and not re.search(r"\bfresh\b", t, re.I): fresh = False
        if not fresh: return
        if re.match(r"^(ft|feet|foot)\b", name, re.I):  # "40 ft fresh floral arrangement": the qty column is the length
            name, qty = f"{qty:g} {name}", 1
        if not desc and " - " in name: name, _, desc = name.partition(" - ")
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "piece"
        seen[slug] = seen.get(slug, 0) + 1
        pieces.append({"key": f"{slug}#{seen[slug]}", "section": (section or name)[:300], "qty": qty, "piece": name[:200], "instructions": desc[:1000] or None, "text": t[:400]})

    def package(chunk):
        """Title line, then items that start with a quantity (continuation lines join the item); one price for the lot."""
        if not chunk: return
        title, items = INLINE_PRICE.sub("", chunk[0]), []
        for l in chunk[1:]:
            m = ITEM.match(l)
            if m: items.append([float(m[2]), m[4]])
            elif items: items[-1][1] += " " + l
        fresh = bool(re.search(r"\bfresh\b", title, re.I)) and not NOT_FRESH.search(title)
        for q, t in items: add(t, None, q, title, fresh)

    i = 0
    while i < len(lines):
        if lines[i] != HDR:
            i += 1
            continue
        i += 1
        pending = []
        while i < len(lines) and lines[i] != HDR and lines[i] not in END:
            l = lines[i]
            i += 1
            if not l: continue
            if PRICE2.match(l):  # "8 $20.00 $160.00" closes a priced item: name, then its description
                if pending: add(pending[0], " ".join(pending[1:]), float(PRICE2.match(l)[1]), None, False)
                pending = []
            elif PRICE1.match(l):  # "1 $1,065.00" closes a package
                package(pending); pending = []
            elif (m := INLINE.match(l)):  # "Set of 3 vases with floating candles 4 $20.00 $80.00"
                if pending: package(pending); pending = []
                add(m[1], None, float(m[2]), None, False)
            else:
                pending.append(l)
        package(pending)
    return {"project": project, "invoiceDate": invoice_date, "eventDate": event_date, "file": file_name, "notes": notes[:1000] or None, "pieces": pieces}


def version_rank(name):
    m = re.search(r"(?:^|[^a-z0-9])v(\d+)(?:[^0-9]|$)", name, re.I)
    return int(m[1]) if m else 1


if __name__ == "__main__":
    if len(sys.argv) < 2: raise SystemExit(__doc__)
    best = {}
    skipped = 0
    for arg in sys.argv[1:]:
        path, _, name = arg.partition("::")
        name = name or path.rsplit("/", 1)[-1]
        if not path.lower().endswith(".pdf") and not name.lower().endswith(".pdf"):
            skipped += 1
            continue
        try:
            inv = parse(text_of(path), name)
        except Exception as e:
            print(f"could not read one file: {type(e).__name__}", file=sys.stderr); skipped += 1; continue
        if not inv["project"]:
            skipped += 1
            continue
        k = inv["project"]
        rank = (inv["invoiceDate"] or "", version_rank(name))
        if k not in best or rank > best[k][0]: best[k] = (rank, inv)
    out = [v[1] for v in best.values()]
    json.dump({"invoices": out}, sys.stdout)
    print(f"invoices {len(out)}, with fresh pieces {sum(1 for o in out if o['pieces'])}, pieces {sum(len(o['pieces']) for o in out)}, skipped files {skipped}", file=sys.stderr)
