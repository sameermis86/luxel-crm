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
CLOSE = re.compile(r"^\d+(\.\d+)? \$[\d,]+\.\d\d( \$[\d,]+\.\d\d)?$")
ITEM = re.compile(r"^(\.{2,}\s*)?(\d+(?:\.\d+)?)(\s*\*\s*\d+(?:\.\d+)?)?\s+(.+)$")
INLINE_PRICE = re.compile(r"\s+\d+(\.\d+)? \$[\d,]+\.\d\d \$[\d,]+\.\d\d$")
FRESH_WORDS = re.compile(r"fresh|bouquet|boutonn?i[eè]re|corsage|flower girl|petals|flower crown|floral crown|toss", re.I)
PERSONAL = re.compile(r"bouquet|boutonn?i[eè]re|corsage|flower girl|crown|toss", re.I)
NOT_FRESH = re.compile(r"\b(silk|faux|artificial|led|acrylic)\b", re.I)


def text_of(path):
    return subprocess.run(["pdftotext", "-raw", "-l", "2", path, "-"], capture_output=True, text=True, check=True).stdout


def parse(text, file_name):
    lines = [l.strip() for l in text.split("\n")]
    project = (re.search(r"Invoice #(\d+)", text) or [None, None])[1]
    inv = re.search(r"Invoice Date ([A-Z][a-z]{2} \d{1,2}, \d{4})", text)
    invoice_date = datetime.datetime.strptime(inv[1], "%b %d, %Y").date().isoformat() if inv else None
    ev = re.search(r"(\d{1,2})/(\d{1,2})/(\d{4}) - ", text)
    event_date = f"{ev[3]}-{int(ev[1]):02d}-{int(ev[2]):02d}" if ev else None
    notes = ""
    if "Notes" in lines and "Event Information" in lines:
        a, b = lines.index("Notes"), lines.index("Event Information")
        if a < b: notes = " ".join(l for l in lines[a + 1:b] if l)
    faux_except_personal = bool(re.search(r"(all|everything)[^.]{0,40}(faux|silk)[^.]{0,60}except[^.]{0,20}personal", notes, re.I))
    all_faux = bool(re.search(r"(all|everything)[^.]{0,40}(faux|silk)", notes, re.I)) and not faux_except_personal

    pieces, block = [], 0
    i = 0
    while i < len(lines):
        if lines[i] != HDR:
            i += 1
            continue
        block += 1
        i += 1
        if i >= len(lines): break
        title = INLINE_PRICE.sub("", lines[i])
        i += 1
        items = []
        while i < len(lines) and lines[i] != HDR and not CLOSE.match(lines[i]) and f"(#{project})" not in lines[i]:
            l = lines[i]
            if l:
                m = ITEM.match(l)
                if m: items.append({"qty": float(m[2]), "text": m[4].strip(), "sub": bool(m[1])})
                elif items: items[-1]["text"] += " " + l
            i += 1
        section_fresh = bool(re.search(r"\bfresh\b", title, re.I)) and not NOT_FRESH.search(title)
        for n, it in enumerate(items):
            t = it["text"]
            if NOT_FRESH.search(t): continue
            fresh = section_fresh or bool(FRESH_WORDS.search(t))
            if faux_except_personal and not (PERSONAL.search(t) or re.search(r"\bfresh\b", t, re.I)): fresh = False
            if all_faux and not re.search(r"\bfresh\b", t, re.I): fresh = False
            if not fresh: continue
            piece, _, rest = t.partition(" - ")
            qty = it["qty"]
            if qty <= 0: continue
            pieces.append({"key": f"{block}-{n + 1}", "section": title, "qty": qty, "piece": piece.strip()[:200], "instructions": rest.strip()[:1000] or None, "text": t[:400]})
    return {"project": project, "invoiceDate": invoice_date, "eventDate": event_date, "file": file_name, "notes": notes[:1000] or None, "pieces": pieces}


def version_rank(name):
    m = re.search(r"\bV(\d+)\b", name, re.I)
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
