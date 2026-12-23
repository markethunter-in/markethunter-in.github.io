#!/usr/bin/env python3
"""MarketHunter mutual fund pipeline.

Downloads official NAV history from AMFI India (portal.amfiindia.com, at most 90 days per request),
keeps Growth-option schemes only (IDCW / dividend options pay money out, so their NAV alone gives wrong returns),
and writes one small JSON file per scheme plus an index, for the browser to analyse.

No other data source is used. Usage:
    python pipeline/mf.py --years 10
    python pipeline/mf.py --sample          # offline test with a generated file in AMFI's format
"""
import argparse
import datetime as dt
import gzip
import json
import re
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import requests

BASE = "https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx"
RAW = Path("data/raw/mf")
OUT = Path("site/data/mf")
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"}
WINDOW_DAYS = 85           # AMFI allows at most 90 days per request
RECENT_DAYS = 8            # the newest days are re-downloaded on every run (late NAV postings)
EPOCH = dt.date(1970, 1, 1)

CAT = re.compile(r"^(open|close|closed|interval)\s*ended\s*schemes?\s*\(\s*(.*?)\s*\)\s*$", re.I)
PAYOUT = re.compile(r"idcw|dividend|pay-?out|re-?invest|bonus|unclaimed|segregated", re.I)
OPTION_WORDS = re.compile(r"\b(daily|weekly|fortnightly|monthly|quarterly|half[- ]?yearly|annual|yearly)\b", re.I)


def is_growth(name: str, option: str) -> bool:
    o = (option or "").strip().lower()
    if PAYOUT.search(name or "") or PAYOUT.search(o):
        return False
    if o:
        return "growth" in o
    if re.search(r"growth", name or "", re.I):
        return True
    return not OPTION_WORDS.search(name or "")      # ETFs and index funds with no option word


def parse_date(s: str):
    for f in ("%d-%b-%Y", "%d-%m-%Y", "%Y-%m-%d", "%d/%m/%Y"):
        try:
            return dt.datetime.strptime(s.strip(), f).date()
        except ValueError:
            pass
    return None


def parse_lines(lines):
    """Yields (code, date, nav, name, plan, category, amc) for Growth schemes from an AMFI NAV history text."""
    cols, cat, amc = None, "", ""
    seen_data = 0
    for raw in lines:
        line = raw.strip()
        if not line:
            continue
        if line.lower().startswith("scheme code"):
            cols = [c.strip().lower() for c in line.split(";")]
            continue
        if ";" not in line:
            m = CAT.match(line)
            if m:
                cat = m.group(2).strip()
            else:
                amc = line
            continue
        if cols is None:
            continue
        f = [x.strip() for x in line.split(";")]
        if not f[0].isdigit():
            continue
        rec = dict(zip(cols, f))
        name = rec.get("scheme name", "")
        nav_s = rec.get("net asset value", "")
        d = parse_date(rec.get("date", f[-1]))
        try:
            nav = float(nav_s)
        except ValueError:
            continue
        if d is None or not nav > 0:
            continue
        seen_data += 1
        if not is_growth(name, rec.get("option", "")):
            continue
        plan_txt = (rec.get("plan", "") + " " + name).lower()
        plan = "Direct" if "direct" in plan_txt else "Regular"
        yield int(f[0]), d, nav, name, plan, cat, amc


def fetch_lines(frm: dt.date, to: dt.date):
    url = f"{BASE}?frmdt={frm:%d-%b-%Y}&todt={to:%d-%b-%Y}"
    r = requests.get(url, headers=UA, stream=True, timeout=(30, 300))
    r.raise_for_status()
    for b in r.iter_lines():
        yield b.decode("utf-8", "replace")


def process_window(source, frm, to):
    """source(frm, to) -> iterable of text lines. Returns (rows, meta)."""
    rows, meta = [], {}
    for code, d, nav, name, plan, cat, amc in parse_lines(source(frm, to)):
        rows.append((code, (d - EPOCH).days, nav))
        meta[code] = {"name": name, "plan": plan, "category": cat, "amc": amc}
    return rows, meta


def with_retries(source, frm, to, tries=4):
    for k in range(tries):
        try:
            return process_window(source, frm, to)
        except Exception as e:                      # network hiccups, AMFI timeouts
            print(f"  attempt {k + 1} failed for {frm}..{to}: {e}", flush=True)
            if k == tries - 1:
                raise
            time.sleep(10 * (k + 1))


def save_window(path: Path, rows):
    df = pd.DataFrame(rows, columns=["code", "day", "nav"])
    with gzip.open(path, "wt") as fh:
        df.to_csv(fh, index=False)


def load_window(path: Path):
    return pd.read_csv(path, dtype={"code": np.int32, "day": np.int32, "nav": np.float64})


def window_end(p: Path):
    return dt.datetime.strptime(p.stem.split(".")[0].split("_")[2], "%Y%m%d").date()


def run(args):
    RAW.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    today = dt.datetime.now(dt.timezone.utc).date() if not args.sample else dt.date(2026, 12, 21)
    start = today - dt.timedelta(days=int(365.25 * args.years))
    stable = today - dt.timedelta(days=RECENT_DAYS)
    if args.sample:
        from make_mf_sample import sample_lines as source
    else:
        source = fetch_lines

    meta_path = RAW / "schemes.json"
    metas = json.loads(meta_path.read_text()) if meta_path.exists() else {}

    # 1. stable windows (cached for good)
    wins = sorted(RAW.glob("win_*.csv.gz"))
    last_end = max((window_end(p) for p in wins), default=start - dt.timedelta(days=1))
    frm = last_end + dt.timedelta(days=1)
    n_new = 0
    while frm <= stable:
        to = min(frm + dt.timedelta(days=WINDOW_DAYS - 1), stable)
        print(f"AMFI NAV history {frm} to {to} ...", flush=True)
        rows, meta = with_retries(source, frm, to)
        if not rows and (to - frm).days >= 7:
            raise SystemExit(f"No Growth-scheme rows were parsed for {frm}..{to}. AMFI may have changed its file format or blocked the request.")
        save_window(RAW / f"win_{frm:%Y%m%d}_{to:%Y%m%d}.csv.gz", rows)
        metas.update({str(k): v for k, v in meta.items()})
        print(f"  {len(rows):,} rows, {len(meta):,} schemes", flush=True)
        n_new += 1
        frm = to + dt.timedelta(days=1)
        time.sleep(1)

    # 2. the newest days are always re-fetched
    rec_from = max(frm, stable + dt.timedelta(days=1))
    rec_rows = []
    if rec_from <= today:
        print(f"AMFI NAV history (recent) {rec_from} to {today} ...", flush=True)
        rec_rows, meta = with_retries(source, rec_from, today)
        metas.update({str(k): v for k, v in meta.items()})
        print(f"  {len(rec_rows):,} rows", flush=True)
    meta_path.write_text(json.dumps(metas))

    # 3. tidy: merge many small cached windows into one
    wins = sorted(RAW.glob("win_*.csv.gz"))
    if len(wins) > 40:
        big = pd.concat([load_window(p) for p in wins]).drop_duplicates(["code", "day"], keep="last").sort_values(["code", "day"])
        lo = min(dt.datetime.strptime(p.stem.split(".")[0].split("_")[1], "%Y%m%d").date() for p in wins)
        hi = max(window_end(p) for p in wins)
        for p in wins:
            p.unlink()
        save_window(RAW / f"win_{lo:%Y%m%d}_{hi:%Y%m%d}.csv.gz", list(big.itertuples(index=False, name=None)))
        wins = sorted(RAW.glob("win_*.csv.gz"))

    # 4. assemble and write per-scheme files
    frames = [load_window(p) for p in wins]
    if rec_rows:
        frames.append(pd.DataFrame(rec_rows, columns=["code", "day", "nav"]).astype({"code": np.int32, "day": np.int32}))
    if not frames:
        raise SystemExit("No data at all.")
    df = pd.concat(frames).drop_duplicates(["code", "day"], keep="last").sort_values(["code", "day"])
    as_of_day = int(df["day"].max())
    for old in OUT.glob("*.json"):
        old.unlink()
    index, written = [], 0
    for code, g in df.groupby("code", sort=False):
        if len(g) < 60:
            continue
        m = metas.get(str(code))
        if not m:
            continue
        days = g["day"].to_numpy()
        navs = g["nav"].to_numpy()
        deltas = [int(days[0])] + [int(x) for x in np.diff(days)]
        (OUT / f"{code}.json").write_text(json.dumps({"c": int(code), "d": deltas, "n": [round(float(x), 4) for x in navs]}, separators=(",", ":")))
        first = EPOCH + dt.timedelta(days=int(days[0]))
        last = EPOCH + dt.timedelta(days=int(days[-1]))
        index.append([int(code), m["name"], m["amc"], m["category"], m["plan"], round(float(navs[-1]), 4), last.isoformat(), first.isoformat(), int(len(g))])
        written += 1
    index.sort(key=lambda r: r[1].lower())
    as_of = (EPOCH + dt.timedelta(days=as_of_day)).isoformat()
    (OUT / "index.json").write_text(json.dumps({"as_of": as_of, "fields": ["code", "name", "amc", "category", "plan", "nav", "last_date", "first_date", "points"], "schemes": index}, separators=(",", ":")))
    (OUT / "meta.json").write_text(json.dumps({"as_of": as_of, "schemes": written, "years": args.years, "generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M"), "source": "AMFI India NAV history (portal.amfiindia.com)"}))
    print(f"Done: {written:,} Growth-option schemes, NAVs up to {as_of}.")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", type=int, default=10)
    ap.add_argument("--sample", action="store_true", help="offline test using a generated file in AMFI's format")
    a = ap.parse_args()
    sys.path.insert(0, str(Path(__file__).parent))
    run(a)
