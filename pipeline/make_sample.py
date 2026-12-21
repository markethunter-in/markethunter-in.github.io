#!/usr/bin/env python3
"""Generate SYNTHETIC bhavcopy-format files for offline testing. Not real market data."""
import io, sys, zipfile, datetime as dt
from pathlib import Path
import numpy as np
import pandas as pd

out = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/sample_raw")
out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(7)
stocks = {f"STOCK{i:02d}": rng.uniform(200, 3000) for i in range(40)}
indices = {"NIFTY": 24500.0, "BANKNIFTY": 52000.0, "FINNIFTY": 23500.0, "MIDCPNIFTY": 12000.0}
step = {"NIFTY": 50, "BANKNIFTY": 100, "FINNIFTY": 50, "MIDCPNIFTY": 25}
days = [d for d in (dt.date(2026, 11, 20) - dt.timedelta(days=i) for i in range(400)) if d.weekday() < 5][::-1]
exp = dt.date(2026, 12, 30)
state = {k: [v, v] for k, v in {**stocks, **indices}.items()}
for d in days:
    s = d.strftime("%Y%m%d")
    cm, fo = [], []
    for sym in list(stocks) + list(indices):
        prev = state[sym][0]
        o = prev * (1 + rng.normal(0, .006)); c = o * (1 + rng.normal(0, .012))
        h, l = max(o, c) * 1.004, min(o, c) * .996
        state[sym] = [c, prev]
        if sym in stocks:
            cm.append(dict(TckrSymb=sym, SctySrs="EQ", OpnPric=o, HghPric=h, LwPric=l, ClsPric=c,
                           PrvsClsgPric=prev, TtlTradgVol=int(rng.uniform(1e5, 5e6))))
        is_idx = sym in indices
        fo.append(dict(FinInstrmTp="IDF" if is_idx else "STF", TckrSymb=sym, XpryDt=exp, StrkPric=0, OptnTp="",
                       ClsPric=c, OpnIntrst=int(rng.uniform(1e5, 1e7)), ChngInOpnIntrst=int(rng.normal(0, 2e5)),
                       TtlTradgVol=1, UndrlygPric=c, NewBrdLotQty=50, PrvsClsgPric=prev))
        stp = step.get(sym, max(5, round(c * .01 / 5) * 5))
        base = round(c / stp) * stp
        for k in range(-8, 9):
            for opt in ("CE", "PE"):
                fo.append(dict(FinInstrmTp="IDO" if is_idx else "STO", TckrSymb=sym, XpryDt=exp,
                               StrkPric=base + k * stp, OptnTp=opt, ClsPric=max(1, abs(k) * 3),
                               OpnIntrst=int(rng.uniform(1e3, 5e5) * (2 - abs(k) / 9)),
                               ChngInOpnIntrst=int(rng.normal(0, 3e4)), TtlTradgVol=1, UndrlygPric=c,
                               NewBrdLotQty=50, PrvsClsgPric=1))
    for name, rows in (("cm", cm), ("fo", fo)):
        buf = io.StringIO(); pd.DataFrame(rows).to_csv(buf, index=False)
        with zipfile.ZipFile(out / f"{name}_{s}.csv.zip", "w") as z:
            z.writestr(f"BhavCopy_{name}_{s}.csv", buf.getvalue())
print("wrote", len(days), "days to", out)

# ---- reference lists + bulk/block deals (synthetic)
sectors = ["Financial Services", "Information Technology", "Healthcare", "Automobile and Auto Components", "Oil Gas & Consumable Fuels", "Metals & Mining"]
rows = [{"Company Name": f"{s} Ltd", "Industry": sectors[i % len(sectors)], "Symbol": s, "Series": "EQ", "ISIN Code": f"INE{i:06d}"} for i, s in enumerate(stocks)]
pd.DataFrame(rows).to_csv(out / "ref_nifty500.csv", index=False)
pd.DataFrame(rows[:12]).to_csv(out / "ref_nifty50.csv", index=False)
pd.DataFrame(rows[12:20]).to_csv(out / "ref_niftynext50.csv", index=False)
pd.DataFrame(rows[:6]).to_csv(out / "ref_niftybank.csv", index=False)
last = days[-1]
for kind, n in (("bulk", 25), ("block", 6)):
    recs = []
    for _ in range(n):
        sym = rng.choice(list(stocks))
        recs.append({"Date ": (last - dt.timedelta(days=int(rng.integers(0, 4)))).strftime("%d-%b-%Y").upper(), "Symbol ": sym,
                     "Security Name ": sym + " Ltd", "Client Name ": rng.choice(["ALPHA FUND", "BETA CAPITAL", "GAMMA MF", "DELTA TRUST"]),
                     "Buy/Sell ": rng.choice(["BUY", "SELL"]), "Quantity Traded ": int(rng.integers(1e5, 5e6)),
                     "Trade Price / Wght. Avg. Price ": round(float(rng.uniform(100, 2000)), 2), "Remarks ": "-"})
    pd.DataFrame(recs).to_csv(out / f"deal_{kind}_20261218.csv", index=False)
print("wrote reference + deal files")

# ---- delivery files, participant OI files, FII/DII cash snapshot (synthetic)
import json
for d in days:
    s = d.strftime("%Y%m%d")
    rows = [{"SYMBOL": sym, " SERIES": " EQ", " DATE1": " " + d.strftime("%d-%b-%Y"), " PREV_CLOSE": " 100.00", " OPEN_PRICE": " 100.00",
             " HIGH_PRICE": " 101.00", " LOW_PRICE": " 99.00", " LAST_PRICE": " 100.00", " CLOSE_PRICE": " 100.00", " AVG_PRICE": " 100.00",
             " TTL_TRD_QNTY": " 100000", " TURNOVER_LACS": " 100.00", " NO_OF_TRADES": " 100", " DELIV_QTY": " 40000",
             " DELIV_PER": " " + ("-" if rng.random() < 0.02 else f"{rng.uniform(25, 80):.2f}")} for sym in stocks]
    pd.DataFrame(rows).to_csv(out / f"deliv_{s}.csv", index=False)
    hdr = ("Client Type,Future Index Long,Future Index Short,Future Stock Long,Future Stock Short,Option Index Call Long,Option Index Put Long,"
           "Option Index Call Short,Option Index Put Short,Option Stock Call Long,Option Stock Put Long,Option Stock Call Short,Option Stock Put Short,"
           "Total Long Contracts,Total Short Contracts")
    lines = [f"Participant wise Open Interest (no. of contracts) in Equity Derivatives as on {d.strftime('%b %d, %Y')}", hdr]
    for nm in ("Client", "DII", "FII", "Pro"):
        v = [int(rng.integers(5e4, 5e5)) for _ in range(12)]
        lines.append(nm + "," + ",".join(str(x) for x in v) + f",{sum(v[::2])},{sum(v[1::2])}")
    lines.append("TOTAL," + ",".join(["1"] * 14))
    (out / f"fpo_{s}.csv").write_text("\n".join(lines) + "\n")
cash = [{"category": "DII **", "date": last.strftime("%d-%b-%Y"), "buyValue": "12,345.67", "sellValue": "10,100.10", "netValue": "2,245.57"},
        {"category": "FII/FPI *", "date": last.strftime("%d-%b-%Y"), "buyValue": "9,800.00", "sellValue": "11,500.50", "netValue": "-1,700.50"}]
(out / f"fiidii_cash_{last.strftime('%Y%m%d')}.json").write_text(json.dumps(cash))
print("wrote delivery + participant + cash files")
