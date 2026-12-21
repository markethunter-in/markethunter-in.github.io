#!/usr/bin/env python3
"""End-of-day pipeline: NSE bhavcopy -> scanners + OI metrics -> site/data/*.json

Usage:
  python pipeline/build.py                 # fetch today's (latest available) files, rebuild
  python pipeline/build.py --backfill 80   # fetch last ~80 calendar days of history first
  python pipeline/build.py --local DIR     # use files already in DIR (testing / offline)

Data: NSE public end-of-day files (UDiFF bhavcopy). Raw files are cached in data/raw/.
"""
import argparse, datetime as dt, io, json, sys, time, zipfile
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "site" / "data"
CM_URL = "https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{d}_F_0000.csv.zip"
FO_URL = "https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_{d}_F_0000.csv.zip"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36",
    "Accept": "*/*",
    "Referer": "https://www.nseindia.com/",
}
INDICES = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"]
REF_BASE = "https://nsearchives.nseindia.com/content/indices/"
REF_LISTS = {"nifty500": "ind_nifty500list.csv", "nifty50": "ind_nifty50list.csv",
             "niftynext50": "ind_niftynext50list.csv", "niftybank": "ind_niftybanklist.csv"}
DEAL_URLS = {"Bulk": "https://nsearchives.nseindia.com/content/equities/bulk.csv",
             "Block": "https://nsearchives.nseindia.com/content/equities/block.csv"}


# ----------------------------------------------------------------- download
def fetch(url, dest: Path):
    import requests
    if dest.exists() and dest.stat().st_size > 0:
        return True
    for attempt in range(3):
        try:
            r = requests.get(url, headers=HEADERS, timeout=30)
            if r.status_code == 200 and len(r.content) > 500:
                dest.write_bytes(r.content)
                return True
            if r.status_code in (403, 404):
                return False  # holiday / not published yet / blocked
        except Exception:
            pass
        time.sleep(2 * (attempt + 1))
    return False


def fetch_optional(url, dest: Path, max_age_days=None):
    """Best-effort download of a small CSV. Never raises; keeps an older cached copy if the new fetch fails."""
    import requests
    try:
        if dest.exists() and max_age_days is not None:
            if time.time() - dest.stat().st_mtime < max_age_days * 86400:
                return True
        r = requests.get(url, headers=HEADERS, timeout=30)
        if r.status_code == 200 and len(r.content) > 50:
            dest.write_bytes(r.content)
            return True
    except Exception as e:
        print("optional download failed:", url, e)
    return dest.exists()


def download_reference():
    RAW.mkdir(parents=True, exist_ok=True)
    for name, f in REF_LISTS.items():
        fetch_optional(REF_BASE + f, RAW / f"ref_{name}.csv", max_age_days=7)
    today = dt.date.today().strftime("%Y%m%d")
    for kind, url in DEAL_URLS.items():
        fetch_optional(url, RAW / f"deal_{kind.lower()}_{today}.csv")


def download_range(days_back):
    RAW.mkdir(parents=True, exist_ok=True)
    today = dt.date.today()
    got = 0
    for i in range(days_back + 1):
        d = today - dt.timedelta(days=i)
        if d.weekday() >= 5:
            continue
        s = d.strftime("%Y%m%d")
        marker = RAW / f"skip_{s}"
        if marker.exists() and i > 5:      # known holiday / unavailable day: don't ask NSE again
            continue
        had = (RAW / f"cm_{s}.csv.zip").exists() and (RAW / f"fo_{s}.csv.zip").exists()
        ok1 = fetch(CM_URL.format(d=s), RAW / f"cm_{s}.csv.zip")
        ok2 = fetch(FO_URL.format(d=s), RAW / f"fo_{s}.csv.zip")
        got += ok1 and ok2
        if not (ok1 and ok2) and i > 5:
            marker.write_text("no data")
        if not had:
            time.sleep(0.4)
    return got


# ------------------------------------------------------------------ loading
def read_zip_csv(path: Path):
    with zipfile.ZipFile(path) as z:
        name = z.namelist()[0]
        return pd.read_csv(z.open(name))


def load_days(raw_dir: Path):
    cm_days, fo_days = {}, {}
    for p in sorted(raw_dir.glob("cm_*.csv.zip")):
        cm_days[p.stem.split("_")[1].split(".")[0]] = p
    for p in sorted(raw_dir.glob("fo_*.csv.zip")):
        fo_days[p.stem.split("_")[1].split(".")[0]] = p
    dates = sorted(set(cm_days) & set(fo_days))
    cm_frames, fo_frames = [], []
    for d in dates:
        c = read_zip_csv(cm_days[d])
        c = c[c["SctySrs"].isin(["EQ", "BE"])][
            ["TckrSymb", "OpnPric", "HghPric", "LwPric", "ClsPric", "PrvsClsgPric", "TtlTradgVol"]].copy()
        c.columns = ["sym", "open", "high", "low", "close", "prev", "vol"]
        c["date"] = pd.to_datetime(d, format="%Y%m%d")
        cm_frames.append(c)
        f = read_zip_csv(fo_days[d])
        f = f[["FinInstrmTp", "TckrSymb", "XpryDt", "StrkPric", "OptnTp", "ClsPric", "OpnIntrst",
               "ChngInOpnIntrst", "TtlTradgVol", "UndrlygPric", "NewBrdLotQty", "PrvsClsgPric"]].copy()
        f.columns = ["tp", "sym", "expiry", "strike", "opt", "close", "oi", "doi", "vol", "under", "lot", "prev"]
        f["date"] = pd.to_datetime(d, format="%Y%m%d")
        fo_frames.append(f)
    if not dates:
        sys.exit("No bhavcopy files found. Run with --backfill N or --local DIR.")
    return pd.concat(cm_frames), pd.concat(fo_frames), dates


# ------------------------------------------------------- reference + deals
def load_reference(raw_dir: Path):
    """Sector (NSE 'Industry') per symbol and index membership flags. Missing files just give empty maps."""
    sector, member = {}, {k: set() for k in ("nifty50", "niftynext50", "niftybank")}
    f = raw_dir / "ref_nifty500.csv"
    if f.exists():
        try:
            d = pd.read_csv(f)
            d.columns = [c.strip() for c in d.columns]
            sector = dict(zip(d["Symbol"].str.strip(), d["Industry"].str.strip()))
        except Exception as e:
            print("nifty500 list unreadable:", e)
    for k in member:
        f = raw_dir / f"ref_{k}.csv"
        if f.exists():
            try:
                d = pd.read_csv(f)
                d.columns = [c.strip() for c in d.columns]
                member[k] = set(d["Symbol"].str.strip())
                for sym, ind in zip(d["Symbol"].str.strip(), d.get("Industry", pd.Series(dtype=str)).astype(str).str.strip()):
                    sector.setdefault(sym, ind)
            except Exception as e:
                print(k, "list unreadable:", e)
    return sector, member


def load_deals(raw_dir: Path):
    """All bulk/block deal snapshots collected so far (NSE only publishes the latest day, so history accumulates)."""
    frames = []
    for kind in ("Bulk", "Block"):
        for f in sorted(raw_dir.glob(f"deal_{kind.lower()}_*.csv")):
            try:
                d = pd.read_csv(f)
                d.columns = [c.strip() for c in d.columns]
                if len(d.columns) < 7:
                    continue
                d = d.iloc[:, :7]
                d.columns = ["date", "sym", "name", "client", "side", "qty", "price"]
                d["kind"] = kind
                frames.append(d)
            except Exception as e:
                print("deal file unreadable:", f.name, e)
    if not frames:
        return pd.DataFrame(columns=["date", "sym", "name", "client", "side", "qty", "price", "kind", "value_cr"])
    d = pd.concat(frames, ignore_index=True)
    d["date"] = pd.to_datetime(d["date"].astype(str).str.strip(), format="%d-%b-%Y", errors="coerce")
    d["sym"] = d["sym"].astype(str).str.strip()
    d["client"] = d["client"].astype(str).str.strip()
    d["side"] = d["side"].astype(str).str.strip().str.upper().str[:1].map({"B": "BUY", "S": "SELL"})
    d["qty"] = pd.to_numeric(d["qty"].astype(str).str.replace(",", ""), errors="coerce")
    d["price"] = pd.to_numeric(d["price"].astype(str).str.replace(",", ""), errors="coerce")
    d = d.dropna(subset=["date", "side", "qty", "price"])
    # NSE lists block-window trades in both the block and the bulk file: keep one copy (labelled Block) so totals aren't doubled
    d = d.sort_values("kind").drop_duplicates(["date", "sym", "client", "side", "qty", "price"], keep="first")
    d["value_cr"] = d["qty"] * d["price"] / 1e7
    return d.sort_values(["date", "value_cr"], ascending=[False, False]).reset_index(drop=True)


# ---------------------------------------------------------------- indicators
def rsi(close: pd.Series, n=14):
    d = close.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean()
    rs = up / dn.replace(0, np.nan)
    return 100 - 100 / (1 + rs)


def build_screener(cm: pd.DataFrame, universe: set, oi_map: dict, sector_map: dict, member: dict, deals: pd.DataFrame):
    asof = cm["date"].max()
    recent = deals[deals["date"] >= asof - pd.Timedelta(days=7)] if len(deals) else deals
    rows = []
    for sym, g in cm[cm["sym"].isin(universe)].groupby("sym"):
        g = g.sort_values("date")
        if len(g) < 21:
            continue
        c, h, l, o, v = g["close"], g["high"], g["low"], g["open"], g["vol"]
        last, prev = g.iloc[-1], g.iloc[-2]
        r = {
            "sym": sym,
            "close": round(float(last.close), 2),
            "chg": round(float((last.close / last.prev - 1) * 100), 2),
            "gap": round(float((last.open / last.prev - 1) * 100), 2),
            "volx": round(float(last.vol / v.iloc[-21:-1].mean()), 2),
            "rsi": round(float(rsi(c).iloc[-1]), 1),
            "sma20": round(float(c.iloc[-20:].mean()), 2),
            "sma50": round(float(c.iloc[-50:].mean()), 2) if len(g) >= 50 else None,
            "hi20": bool(last.close >= h.iloc[-21:-1].max()),
            "lo20": bool(last.close <= l.iloc[-21:-1].min()),
            "pct_from_hi": round(float((last.close / h.iloc[-250:].max() - 1) * 100), 1),
            "pct_from_lo": round(float((last.close / l.iloc[-250:].min() - 1) * 100), 1),
            "range_pct": round(float((last.high - last.low) / last.close * 100), 2),
        }
        def ret(n):
            return round(float((last.close / c.iloc[-n - 1] - 1) * 100), 2) if len(c) > n else None
        r["ret5"], r["ret20"], r["ret60"] = ret(5), ret(20), ret(60)
        tr = pd.concat([h - l, (h - c.shift()).abs(), (l - c.shift()).abs()], axis=1).max(axis=1)
        r["atr_pct"] = round(float(tr.iloc[-14:].mean() / last.close * 100), 2)
        r["d20"] = round(float((last.close / r["sma20"] - 1) * 100), 2)
        r["d50"] = round(float((last.close / r["sma50"] - 1) * 100), 2) if r["sma50"] else None
        r["vol"] = int(last.vol)
        r["spark"] = [round(float(x), 2) for x in c.iloc[-30:]]
        r["sector"] = sector_map.get(sym) or "Other"
        r["nifty50"], r["niftynext50"], r["niftybank"] = (sym in member["nifty50"], sym in member["niftynext50"], sym in member["niftybank"])
        dd = recent[recent["sym"] == sym] if len(recent) else recent
        r["bulk_deals"] = int(len(dd))
        if len(dd):
            r["bulk_net_cr"] = round(float(dd[dd.side == "BUY"].value_cr.sum() - dd[dd.side == "SELL"].value_cr.sum()), 2)
        else:
            r["bulk_net_cr"] = None
        o_ = oi_map.get(sym, {})
        for k in ("oi", "oi_pct", "buildup", "pcr", "max_pain", "support", "resistance", "lot"):
            r[k] = o_.get(k)
        # simple candle patterns on last two sessions
        body_p, body_l = prev.close - prev.open, last.close - last.open
        r["bull_engulf"] = bool(body_p < 0 < body_l and last.close >= prev.open and last.open <= prev.close)
        r["bear_engulf"] = bool(body_p > 0 > body_l and last.open >= prev.close and last.close <= prev.open)
        r["inside_day"] = bool(last.high <= prev.high and last.low >= prev.low)
        rng = last.high - last.low
        r["hammer"] = bool(rng > 0 and (min(last.open, last.close) - last.low) > 2 * abs(body_l)
                           and (last.high - max(last.open, last.close)) < 0.3 * rng)
        r["trend"] = ("up" if r["sma50"] and last.close > r["sma20"] > r["sma50"] else
                      "down" if r["sma50"] and last.close < r["sma20"] < r["sma50"] else "mixed")

        # pivots / CPR from the last session (levels for the NEXT session)
        P = (last.high + last.low + last.close) / 3
        BC = (last.high + last.low) / 2
        TC = 2 * P - BC
        r["pivot"], r["s1"], r["r1"] = round(float(P), 2), round(float(2 * P - last.high), 2), round(float(2 * P - last.low), 2)
        r["cpr_pct"] = round(float(abs(TC - BC) / P * 100), 3)
        rngs = (h - l)
        r["nr7"] = bool(len(g) >= 7 and rngs.iloc[-1] <= rngs.iloc[-7:].min())
        r["nr4"] = bool(len(g) >= 4 and rngs.iloc[-1] <= rngs.iloc[-4:].min())
        r["outside_day"] = bool(last.high > prev.high and last.low < prev.low)
        r["doji"] = bool(rng > 0 and abs(body_l) <= 0.1 * rng)
        r["near_pdh"] = bool(abs(last.close / prev.high - 1) <= 0.005)
        r["near_pdl"] = bool(abs(last.close / prev.low - 1) <= 0.005)
        sma5, sma13 = c.iloc[-5:].mean(), c.iloc[-13:].mean()
        r["ma5_13"] = "up" if sma5 > sma13 else "down"
        if len(g) >= 200:
            sma200 = c.iloc[-200:].mean()
            r["ma50_200"] = "up" if r["sma50"] > sma200 else "down"
            r["d200"] = round(float((last.close / sma200 - 1) * 100), 2)
        else:
            r["ma50_200"], r["d200"] = None, None
        prev_month = g[g["date"] < last.date.replace(day=1)]
        r["month_chg"] = round(float((last.close / prev_month.iloc[-1].close - 1) * 100), 2) if len(prev_month) else None
        st, sign = 0, 1 if c.iloc[-1] > c.iloc[-2] else -1
        for i in range(len(c) - 1, 0, -1):
            if (c.iloc[i] > c.iloc[i - 1]) == (sign == 1) and c.iloc[i] != c.iloc[i - 1]:
                st += 1
            else:
                break
        r["streak"] = st * sign
        r["vol_rising3"] = bool(len(v) >= 3 and v.iloc[-1] > v.iloc[-2] > v.iloc[-3])
        rows.append(r)
    # sector-relative fields
    df = pd.DataFrame(rows)
    if len(df):
        avg = df.groupby("sector")["chg"].mean()
        for r in rows:
            r["sector_chg"] = round(float(avg[r["sector"]]), 2)
            r["rel_sector"] = round(float(r["chg"] - avg[r["sector"]]), 2)
    return rows


def build_sectors(rows):
    df = pd.DataFrame(rows)
    out = []
    for sec, g in df.groupby("sector"):
        n = len(g)
        out.append({
            "sector": sec, "n": int(n),
            "chg": round(float(g["chg"].mean()), 2),
            "adv_pct": round(float((g["chg"] > 0).mean() * 100), 0),
            "ret5": round(float(g["ret5"].mean()), 2) if g["ret5"].notna().any() else None,
            "ret20": round(float(g["ret20"].mean()), 2) if g["ret20"].notna().any() else None,
            "above20_pct": round(float((g["d20"] > 0).mean() * 100), 0),
            "volx": round(float(g["volx"].mean()), 2),
            "long_bu": int((g["buildup"] == "Long Buildup").sum()),
            "short_bu": int((g["buildup"] == "Short Buildup").sum()),
            "leaders": g.nlargest(3, "chg")["sym"].tolist(),
            "laggards": g.nsmallest(3, "chg")["sym"].tolist(),
        })
    return sorted(out, key=lambda x: -x["chg"])


def deals_json(deals, limit=600):
    if deals.empty:
        return []
    d = deals.head(limit)
    return [{"date": r.date.strftime("%Y-%m-%d"), "sym": r.sym, "client": r.client, "side": r.side,
             "qty": int(r.qty), "price": round(float(r.price), 2), "value_cr": round(float(r.value_cr), 2), "kind": r.kind}
            for r in d.itertuples()]


# --------------------------------------------------------------------- OI
def buildup(price_chg, oi_chg):
    if price_chg >= 0 and oi_chg >= 0:
        return "Long Buildup"
    if price_chg < 0 and oi_chg >= 0:
        return "Short Buildup"
    if price_chg < 0 and oi_chg < 0:
        return "Long Unwinding"
    return "Short Covering"


def max_pain(chain: pd.DataFrame):
    strikes = np.sort(chain["strike"].unique())
    ce = chain[chain.opt == "CE"].set_index("strike")["oi"]
    pe = chain[chain.opt == "PE"].set_index("strike")["oi"]
    best, best_val = None, None
    for k in strikes:
        pain = ((k - ce.index.to_numpy()).clip(min=0) * ce.to_numpy()).sum() + \
               ((pe.index.to_numpy() - k).clip(min=0) * pe.to_numpy()).sum()
        if best_val is None or pain < best_val:
            best, best_val = k, pain
    return float(best) if best is not None else None


def build_oi(fo: pd.DataFrame, last_date):
    d = fo[fo["date"] == last_date].copy()
    d["expiry"] = pd.to_datetime(d["expiry"])
    fut = d[d.tp.isin(["STF", "IDF"])]
    opt = d[d.tp.isin(["STO", "IDO"])]
    stock_rows = []
    for sym, g in fut[fut.tp == "STF"].groupby("sym"):
        g = g.sort_values("expiry").iloc[0]  # near-month future
        base_oi = g.oi - g.doi
        oi_pct = (g.doi / base_oi * 100) if base_oi > 0 else 0.0
        pchg = (g.close / g.prev - 1) * 100 if g.prev else 0.0
        stock_rows.append({
            "sym": sym, "close": round(float(g.close), 2), "chg": round(float(pchg), 2),
            "oi": int(g.oi), "doi": int(g.doi), "oi_pct": round(float(oi_pct), 2),
            "buildup": buildup(pchg, g.doi), "lot": int(g.lot),
        })
    # options summary per underlying (nearest expiry)
    def opt_summary(sub):
        near = sub["expiry"].min()
        ch = sub[sub.expiry == near]
        ce_oi, pe_oi = ch[ch.opt == "CE"]["oi"].sum(), ch[ch.opt == "PE"]["oi"].sum()
        by = ch.pivot_table(index="strike", columns="opt", values=["oi", "doi"], aggfunc="sum").fillna(0)
        ce_top = ch[ch.opt == "CE"].nlargest(3, "oi")["strike"].tolist()
        pe_top = ch[ch.opt == "PE"].nlargest(3, "oi")["strike"].tolist()
        return near, ch, by, {
            "expiry": near.strftime("%Y-%m-%d"),
            "ce_oi": int(ce_oi), "pe_oi": int(pe_oi),
            "pcr": round(float(pe_oi / ce_oi), 2) if ce_oi else None,
            "max_pain": max_pain(ch),
            "resistance": [float(x) for x in ce_top], "support": [float(x) for x in pe_top],
        }
    for r in stock_rows:
        sub = opt[(opt.sym == r["sym"]) & (opt.tp == "STO")]
        if len(sub):
            r.update({k: v for k, v in opt_summary(sub)[3].items() if k in ("pcr", "max_pain", "resistance", "support")})
    indices = []
    for idx in INDICES:
        sub = opt[(opt.sym == idx) & (opt.tp == "IDO")]
        if sub.empty:
            continue
        near, ch, by, summ = opt_summary(sub)
        under = float(ch["under"].dropna().iloc[0]) if ch["under"].notna().any() else None
        chain = []
        for k in sorted(by.index):
            chain.append({"strike": float(k),
                          "ce_oi": int(by.loc[k, ("oi", "CE")]) if ("oi", "CE") in by.columns else 0,
                          "pe_oi": int(by.loc[k, ("oi", "PE")]) if ("oi", "PE") in by.columns else 0,
                          "ce_doi": int(by.loc[k, ("doi", "CE")]) if ("doi", "CE") in by.columns else 0,
                          "pe_doi": int(by.loc[k, ("doi", "PE")]) if ("doi", "PE") in by.columns else 0})
        if under:  # keep +-12% around spot to stay light
            chain = [c for c in chain if abs(c["strike"] / under - 1) <= 0.12]
        fidx = fut[(fut.sym == idx) & (fut.tp == "IDF")].sort_values("expiry")
        extra = {}
        if len(fidx):
            f = fidx.iloc[0]
            pchg = (f.close / f.prev - 1) * 100 if f.prev else 0
            extra = {"fut_close": round(float(f.close), 2), "fut_chg": round(float(pchg), 2),
                     "fut_oi": int(f.oi), "fut_doi": int(f.doi), "buildup": buildup(pchg, f.doi)}
        indices.append({"sym": idx, "spot": under, **summ, **extra, "chain": chain})
    return stock_rows, indices


# -------------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backfill", type=int, default=3, help="calendar days of files to fetch (use ~400 first time)")
    ap.add_argument("--local", type=str, help="use raw files from this dir instead of downloading")
    a = ap.parse_args()
    raw = Path(a.local) if a.local else RAW
    if not a.local:
        n = download_range(a.backfill)
        print(f"downloaded/cached {n} trading days")
        download_reference()
    cm, fo, dates = load_days(raw)
    last = pd.to_datetime(dates[-1], format="%Y%m%d")
    stock_oi, indices = build_oi(fo, last)
    universe = {r["sym"] for r in stock_oi}
    sector_map, member = load_reference(raw)
    deals = load_deals(raw)
    screener = build_screener(cm, universe, {r["sym"]: r for r in stock_oi}, sector_map, member, deals)
    sectors = build_sectors(screener)
    OUT.mkdir(parents=True, exist_ok=True)
    meta = {"as_of": last.strftime("%Y-%m-%d"), "days_of_history": len(dates),
            "generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M"),
            "source": "NSE end-of-day bhavcopy (public files)",
            "sectors_available": bool(sector_map), "deal_days": int(deals["date"].nunique()) if len(deals) else 0}
    dump = lambda name, obj: (OUT / name).write_text(json.dumps(obj, separators=(",", ":")))
    dump("meta.json", meta)
    dump("screener.json", screener)
    dump("oi_stocks.json", stock_oi)
    dump("oi_indices.json", indices)
    dump("sectors.json", sectors)
    dump("deals.json", deals_json(deals))
    print(f"as of {meta['as_of']}: {len(screener)} stocks, {len(sectors)} sectors, {len(deals)} deals, "
          f"{len(indices)} indices, {len(dates)} days history")


if __name__ == "__main__":
    main()
