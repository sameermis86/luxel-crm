#!/usr/bin/env python3
"""
Turn the Microsoft 365 connector's text read of the master order list (the "Luxel Orders" workbook, sheet "Orders 2026")
into the JSON the CRM's /api/finance/order-book endpoint takes. Raw rows only; pivot sheets are ignored.

  python3 scripts/order-book-from-onedrive.py <connector-output.txt> "<source file name>" [sourceModifiedAt ISO] > payload.json

Rules: skips "Quote" rows and rows without an event date or a positive total; keeps Invoice and Proforma rows.
Prints a summary (counts only, no client details) to stderr.
"""
import datetime, json, sys

def money(s):
    s = (s or "").strip().replace("$", "").replace(",", "")
    if s in ("", "-"): return None
    neg = s.startswith("(") or s.startswith("-")
    try: v = float(s.strip("()-"))
    except ValueError: return None
    return -v if neg else v

def day(s):
    s = (s or "").strip()
    for f in ("%m/%d/%Y", "%d-%b-%y", "%d-%b-%Y", "%m/%d/%y", "%Y-%m-%d"):
        try: return datetime.datetime.strptime(s, f).date().isoformat()
        except ValueError: pass
    return None

def parse(text, sheet="Orders 2026"):
    part = text.split(f"## Sheet: {sheet}", 1)
    if len(part) < 2: raise SystemExit(f"sheet '{sheet}' not found")
    lines = part[1].split("\n")[1:]
    hdr = [h.strip() for h in lines[0].split("\t")]
    col = {}
    for i, h in enumerate(hdr): col.setdefault(h, i)
    # "Deposit" appears twice: the first is an empty legacy column, the amount is in the second (after "Payment")
    deposits = [i for i, h in enumerate(hdr) if h == "Deposit"]
    dep_col = deposits[-1] if deposits else None
    need = ["Invoice Type", "Invoice Number", "Date", "Venue", "Event Date", "Name", "Total", "Calculated HST", "Balance", "Status"]
    missing = [n for n in need if n not in col]
    if missing: raise SystemExit(f"columns missing: {missing}")
    rows, skipped = [], 0
    for n, line in enumerate(lines[1:], start=2):
        if line.startswith("Formulas:") or line.startswith("## ") or line.startswith("Stored values"): break
        if line.startswith("["): continue
        c = line.split("\t") + [""] * len(hdr)
        g = lambda k: c[col[k]].strip()
        ev, tot = day(g("Event Date")), money(g("Total"))
        if g("Invoice Type").lower() == "quote" or not ev or not tot or tot <= 0:
            if any(x.strip() for x in c): skipped += 1
            continue
        rows.append({
            "row": n, "invoiceType": g("Invoice Type") or None, "invoiceNumber": g("Invoice Number") or None,
            "bookedOn": day(g("Date")), "venue": g("Venue") or None, "eventDate": ev, "client": g("Name") or None,
            "total": tot, "net": money(g("Calculated HST")), "balance": money(g("Balance")), "status": g("Status") or None,
            "deposit": money(c[dep_col]) if dep_col is not None else None,
            "finalPayment": money(g("Final Payment")) if "Final Payment" in col else None,
            "paymentMethod": (g("Payment") if "Payment" in col else "") or None,
        })
    return rows, skipped

if __name__ == "__main__":
    if len(sys.argv) < 3: raise SystemExit(__doc__)
    rows, skipped = parse(open(sys.argv[1], encoding="utf-8").read())
    payload = {"sourceFile": sys.argv[2], "skipped": skipped, "rows": rows}
    if len(sys.argv) > 3: payload["sourceModifiedAt"] = sys.argv[3]
    json.dump(payload, sys.stdout)
    years = {}
    for r in rows: years[r["eventDate"][:4]] = years.get(r["eventDate"][:4], 0) + 1
    latest = max((r["bookedOn"] for r in rows if r["bookedOn"]), default=None)
    print(f"rows {len(rows)}, skipped {skipped}, latest booking {latest}, by event year {dict(sorted(years.items()))}", file=sys.stderr)
