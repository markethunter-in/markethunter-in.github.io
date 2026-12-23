"""Generates text in the exact layout of AMFI's NAV history download, for offline tests.
Header: Scheme Code;Scheme Name;Plan;Option;ISIN Div Payout/ISIN Growth;ISIN Div Reinvestment;Net Asset Value;Date
followed by category heading lines, fund-house heading lines, blank lines and data rows."""
import datetime as dt

import numpy as np

HEADER = "Scheme Code;Scheme Name;Plan;Option;ISIN Div Payout/ISIN Growth;ISIN Div Reinvestment;Net Asset Value;Date"
FUNDS = [
    # (code, name, plan, option, category, amc, drift per year, volatility per year)
    (100001, "Alpha Flexi Cap Fund - Direct Plan - Growth", "Direct", "Growth", "Equity Scheme - Flexi Cap Fund", "Alpha Mutual Fund", 0.16, 0.16),
    (100002, "Alpha Flexi Cap Fund - Regular Plan - Growth", "Regular", "Growth", "Equity Scheme - Flexi Cap Fund", "Alpha Mutual Fund", 0.148, 0.16),
    (100003, "Alpha Flexi Cap Fund - Direct Plan - IDCW", "Direct", "IDCW", "Equity Scheme - Flexi Cap Fund", "Alpha Mutual Fund", 0.16, 0.16),
    (100004, "Alpha Large Cap Fund - Direct Plan - Growth", "Direct", "Growth", "Equity Scheme - Large Cap Fund", "Alpha Mutual Fund", 0.13, 0.13),
    (100005, "Beta Large Cap Fund - Regular Plan - Growth Option", "Regular", "Growth", "Equity Scheme - Large Cap Fund", "Beta Mutual Fund", 0.12, 0.14),
    (100006, "Beta Large Cap Fund - Regular Plan - Dividend Payout", "Regular", "Dividend", "Equity Scheme - Large Cap Fund", "Beta Mutual Fund", 0.12, 0.14),
    (100007, "Beta Liquid Fund - Direct Plan - Growth", "Direct", "Growth", "Debt Scheme - Liquid Fund", "Beta Mutual Fund", 0.068, 0.004),
    (100008, "Beta Short Duration Fund - Direct Plan - Growth", "Direct", "Growth", "Debt Scheme - Short Duration Fund", "Beta Mutual Fund", 0.075, 0.015),
    (100009, "Gamma Nifty 50 Index Fund - Direct Plan", "Direct", "", "Other Scheme - Index Funds", "Gamma Mutual Fund", 0.12, 0.15),
    (100010, "Gamma Small Cap Fund - Direct Plan - Growth", "Direct", "Growth", "Equity Scheme - Small Cap Fund", "Gamma Mutual Fund", 0.21, 0.23),
]


def _bdays(frm: dt.date, to: dt.date):
    d = frm
    while d <= to:
        if d.weekday() < 5 and not (d.month == 1 and d.day == 26) and not (d.month == 8 and d.day == 15):
            yield d
        d += dt.timedelta(days=1)


def _nav(code, drift, vol, d):
    """Deterministic NAV path: same value for the same (code, date) no matter which window asks for it."""
    n0 = dt.date(2010, 1, 1)
    days = [x for x in _bdays(n0, d)]
    rng = np.random.default_rng(code)
    steps = rng.normal(drift / 252 - 0.5 * (vol ** 2) / 252, vol / np.sqrt(252), len(days))
    return 10 * float(np.exp(np.cumsum(steps)[-1]))


_CACHE = {}


def _path(code, drift, vol):
    if code not in _CACHE:
        days = list(_bdays(dt.date(2010, 1, 1), dt.date(2027, 1, 1)))
        rng = np.random.default_rng(code)
        steps = rng.normal(drift / 252 - 0.5 * (vol ** 2) / 252, vol / np.sqrt(252), len(days))
        navs = 10 * np.exp(np.cumsum(steps))
        _CACHE[code] = dict(zip(days, navs))
    return _CACHE[code]


def sample_lines(frm: dt.date, to: dt.date):
    yield HEADER
    yield ""
    last_cat = None
    last_amc = None
    for code, name, plan, opt, cat, amc, drift, vol in FUNDS:
        path = _path(code, drift, vol)
        rows = [(d, path[d]) for d in _bdays(frm, to)]
        if not rows:
            continue
        if cat != last_cat:
            yield ""
            yield f"Open Ended Schemes ( {cat} )"
            yield ""
            last_cat, last_amc = cat, None
        if amc != last_amc:
            yield amc
            last_amc = amc
        for d, v in rows:
            yield f"{code};{name};{plan} Plan;{opt};INF{code}A01;-;{v:.4f};{d:%d-%b-%Y}"
        yield ""
    # a scheme with 'N.A.' nav and a malformed line must not break parsing
    yield "999999;Broken Fund - Growth;Direct Plan;Growth;-;-;N.A.;01-Dec-2026"
    yield "not;a;data;line"
