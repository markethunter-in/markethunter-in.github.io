/* MarketHunter mutual fund maths. Pure functions on a NAV series {d: day numbers (days since 1970-01-01), n: NAVs}.
   Everything shown on the Mutual Funds tab is computed from AMFI's published NAVs with these functions. */
(function (root) {
  'use strict';
  const DAY = 864e5, fin = Number.isFinite;

  /* ---------- dates (day number <-> y/m/d, all UTC) ---------- */
  const toDay = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / DAY);          // m is 1..12
  const parts = day => { const t = new Date(day * DAY); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; };
  const iso = day => new Date(day * DAY).toISOString().slice(0, 10);
  const fromIso = s => toDay(+s.slice(0, 4), +s.slice(5, 7), +s.slice(8, 10));
  const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  /** Same calendar day `k` months earlier (k may be negative); clamps to month end. */
  function addMonths(day, k) {
    const p = parts(day), tot = p.y * 12 + (p.m - 1) + k, y = Math.floor(tot / 12), m = tot - y * 12 + 1;
    return toDay(y, m, Math.min(p.d, daysInMonth(y, m)));
  }

  /* ---------- series ---------- */
  function series(json) {              // {d:[first, delta...], n:[...]}
    const d = new Array(json.d.length); let acc = 0;
    for (let i = 0; i < json.d.length; i++) { acc += json.d[i]; d[i] = acc; }
    return { code: json.c, d, n: json.n };
  }
  /** Index of the last observation on or before `day`, or -1. */
  function idxOnOrBefore(s, day) {
    let lo = 0, hi = s.d.length - 1, r = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (s.d[mid] <= day) { r = mid; lo = mid + 1; } else hi = mid - 1; }
    return r;
  }
  /** Index of the first observation on or after `day`, or -1. */
  function idxOnOrAfter(s, day) {
    let lo = 0, hi = s.d.length - 1, r = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (s.d[mid] >= day) { r = mid; hi = mid - 1; } else lo = mid + 1; }
    return r;
  }

  /* ---------- point-to-point returns ---------- */
  /** Return from `startDay` to the observation at index `endIdx`. NAVs are taken on or before each date.
      Returns null when the fund did not exist at startDay (more than 7 days after its first NAV). */
  function pointReturn(s, endIdx, startDay, tolerance = 7) {
    const si = idxOnOrBefore(s, startDay);
    if (si < 0) { if (s.d[0] - startDay > tolerance) return null; }
    const i0 = si < 0 ? 0 : si;
    if (i0 >= endIdx) return null;
    const years = (s.d[endIdx] - s.d[i0]) / 365.25, abs = s.n[endIdx] / s.n[i0] - 1;
    return { abs, cagr: years >= 1 ? Math.pow(1 + abs, 1 / years) - 1 : null, years, from: s.d[i0], to: s.d[endIdx] };
  }
  /** Standard periods ending at the latest NAV. Calendar months: 1M, 3M, 6M, 1Y, 3Y, 5Y, 10Y. */
  const PERIODS = [['1M', 1], ['3M', 3], ['6M', 6], ['1Y', 12], ['3Y', 36], ['5Y', 60], ['10Y', 120]];
  function periodReturns(s) {
    const e = s.d.length - 1, out = {};
    for (const [k, m] of PERIODS) {
      const r = pointReturn(s, e, addMonths(s.d[e], -m));
      out[k] = r ? (m >= 12 ? Math.pow(1 + r.abs, 12 / m) - 1 : r.abs) : null;   // 1 year and longer are yearly (CAGR) figures; shorter ones are plain returns
    }
    const first = pointReturn(s, e, s.d[0]);
    out.since = first ? (first.cagr != null ? first.cagr : first.abs) : null;
    out.sinceIsCagr = !!(first && first.cagr != null);
    return out;
  }

  /* ---------- risk ---------- */
  /** Annualised volatility: standard deviation of daily log returns x sqrt(252), over the last `months` months. */
  function volatility(s, months) {
    const e = s.d.length - 1, from = months ? addMonths(s.d[e], -months) : -Infinity;
    if (months && s.d[0] > from + 7) return null;
    const r = [];
    for (let i = 1; i <= e; i++) if (s.d[i - 1] >= from && s.n[i - 1] > 0) r.push(Math.log(s.n[i] / s.n[i - 1]));
    if (r.length < 20) return null;
    const mean = r.reduce((a, b) => a + b, 0) / r.length;
    const v = r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1);
    return Math.sqrt(v) * Math.sqrt(252);
  }
  /** Largest fall from a previous peak between two day numbers (inclusive). */
  function maxDrawdown(s, fromDay, toDay_) {
    const a = Math.max(0, idxOnOrAfter(s, fromDay == null ? -Infinity : fromDay)), b = idxOnOrBefore(s, toDay_ == null ? Infinity : toDay_);
    if (b <= a) return null;
    let peak = s.n[a], peakI = a, best = 0, bp = a, bt = a;
    for (let i = a; i <= b; i++) {
      if (s.n[i] > peak) { peak = s.n[i]; peakI = i; }
      const dd = s.n[i] / peak - 1;
      if (dd < best) { best = dd; bp = peakI; bt = i; }
    }
    // recovery: first day after the trough that regains the peak
    let rec = -1; for (let i = bt + 1; i <= s.d.length - 1; i++) if (s.n[i] >= s.n[bp]) { rec = i; break; }
    return { dd: best, peak: s.d[bp], trough: s.d[bt], recovered: rec < 0 ? null : s.d[rec] };
  }
  function currentDrawdown(s) {
    let peak = -Infinity; for (const v of s.n) if (v > peak) peak = v;
    return s.n[s.n.length - 1] / peak - 1;
  }

  /* ---------- rolling returns ---------- */
  /** Annualised return of every `years`-year window ending on each NAV date. [{d, v, from}] (v as a fraction). */
  function rolling(s, years) {
    const out = [], m = Math.round(years * 12);
    let j = 0;
    for (let i = 0; i < s.d.length; i++) {
      const start = addMonths(s.d[i], -m);
      if (s.d[0] > start + 7) continue;                       // not enough history yet
      while (j + 1 < s.d.length && s.d[j + 1] <= start) j++;  // last obs on or before start (monotonic)
      if (s.d[j] > start) continue;
      const v = Math.pow(s.n[i] / s.n[j], 365.25 / (s.d[i] - s.d[j])) - 1;
      if (fin(v)) out.push({ d: s.d[i], v, from: s.d[j] });
    }
    return out;
  }
  function percentile(sortedArr, p) {
    if (!sortedArr.length) return null;
    const k = (sortedArr.length - 1) * p, f = Math.floor(k), c = Math.ceil(k);
    return sortedArr[f] + (sortedArr[c] - sortedArr[f]) * (k - f);
  }
  function rollingStats(roll, threshold) {
    if (!roll.length) return null;
    const v = roll.map(x => x.v).sort((a, b) => a - b);
    let best = roll[0], worst = roll[0];
    for (const x of roll) { if (x.v > best.v) best = x; if (x.v < worst.v) worst = x; }
    return {
      n: v.length, min: v[0], p25: percentile(v, 0.25), median: percentile(v, 0.5), p75: percentile(v, 0.75), max: v[v.length - 1],
      pctNegative: v.filter(x => x < 0).length / v.length, pctAbove: threshold == null ? null : v.filter(x => x >= threshold).length / v.length,
      best, worst,
    };
  }
  /** Best and worst calendar-month-length periods (1 month and 1 year), as plain (not annualised) returns. */
  function bestWorst(s, months) {
    let best = null, worst = null, j = 0;
    for (let i = 0; i < s.d.length; i++) {
      const start = addMonths(s.d[i], -months);
      if (s.d[0] > start + 7) continue;
      while (j + 1 < s.d.length && s.d[j + 1] <= start) j++;
      if (s.d[j] > start) continue;
      const v = s.n[i] / s.n[j] - 1, r = { v, from: s.d[j], to: s.d[i] };
      if (!best || v > best.v) best = r;
      if (!worst || v < worst.v) worst = r;
    }
    return { best, worst };
  }

  /* ---------- SIP, lumpsum, XIRR ---------- */
  /** XIRR of [{day, amt}] (negative = money paid in). Returns a fraction per year, or null if it cannot be solved. */
  function xirr(flows) {
    if (flows.length < 2 || !flows.some(f => f.amt < 0) || !flows.some(f => f.amt > 0)) return null;
    const t0 = flows[0].day, f = r => flows.reduce((a, c) => a + c.amt / Math.pow(1 + r, (c.day - t0) / 365), 0);
    let lo = -0.9999, hi = 10, flo = f(lo), fhi = f(hi);
    if (!fin(flo) || !fin(fhi) || flo * fhi > 0) return null;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2, fm = f(mid);
      if (Math.abs(fm) < 1e-7 || (hi - lo) < 1e-12) return mid;
      if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
    }
    return (lo + hi) / 2;
  }
  /** Monthly SIP: one instalment on `dom` (1..28) of every month from the month of startDay up to endDay. Units are bought at the
      first available NAV on or after the SIP date. Amount grows by `stepUp` (fraction) every 12 instalments. */
  function sip(s, o) {
    const { amount, dom, startDay, endDay, stepUp = 0 } = o;
    const endI = idxOnOrBefore(s, endDay); if (endI < 0) return null;
    const sp = parts(startDay); let y = sp.y, m = sp.m, k = 0, units = 0, invested = 0;
    const flows = [], timeline = [];
    for (;; k++) {
      const day = toDay(y, m, Math.min(dom, daysInMonth(y, m)));
      if (day > endDay) break;
      if (day >= startDay) {
        const i = idxOnOrAfter(s, day);
        if (i >= 0 && i <= endI) {
          const amt = amount * Math.pow(1 + stepUp, Math.floor(flows.length / 12));
          units += amt / s.n[i]; invested += amt; flows.push({ day: s.d[i], amt: -amt });
          timeline.push({ d: s.d[i], invested, units });
        }
      }
      m++; if (m > 12) { m = 1; y++; }
    }
    if (!flows.length) return null;
    const value = units * s.n[endI];
    const all = flows.concat([{ day: s.d[endI], amt: value }]);
    // value over time, for a chart: invested vs worth on each instalment date (at that day's NAV)
    const line = timeline.map(t => ({ d: t.d, invested: t.invested, value: t.units * s.n[idxOnOrBefore(s, t.d)] }));
    line.push({ d: s.d[endI], invested, value });
    return { invested, value, gain: value - invested, xirr: xirr(all), count: flows.length, units, line, first: flows[0].day, last: s.d[endI] };
  }
  function lumpsum(s, o) {
    const i0 = idxOnOrAfter(s, o.startDay), i1 = idxOnOrBefore(s, o.endDay);
    if (i0 < 0 || i1 <= i0) return null;
    const years = (s.d[i1] - s.d[i0]) / 365.25, mult = s.n[i1] / s.n[i0];
    return { invested: o.amount, value: o.amount * mult, gain: o.amount * (mult - 1), cagr: years >= 1 ? Math.pow(mult, 1 / years) - 1 : null, abs: mult - 1, from: s.d[i0], to: s.d[i1], years };
  }
  /** Future value of a monthly SIP at an assumed annual return, for the expense-ratio illustration (an assumption, not a forecast). */
  function projectSip(monthly, years, annualReturn) {
    const r = Math.pow(1 + annualReturn, 1 / 12) - 1, n = Math.round(years * 12);
    return Math.abs(r) < 1e-12 ? monthly * n : monthly * ((Math.pow(1 + r, n) - 1) / r) * (1 + r);
  }

  const api = { toDay, parts, iso, fromIso, addMonths, daysInMonth, series, idxOnOrBefore, idxOnOrAfter, pointReturn, periodReturns, PERIODS, volatility, maxDrawdown, currentDrawdown, rolling, rollingStats, bestWorst, percentile, xirr, sip, lumpsum, projectSip };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MFMath = api;
})(typeof window !== 'undefined' ? window : globalThis);
