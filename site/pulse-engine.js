/* MarketHunter Market Pulse engine: breadth, relative strength, stages, breakouts, sector analytics.
   Pure functions over the same stock arrays the scanner uses ({sym, dates, o,h,l,c,v}). No network, no libraries. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./scanner-engine.js'));
  else root.MHPulse = factory(root.MHScan);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';
  const fin = Number.isFinite;
  const STAGE_NAME = { 1: 'Stage 1 · Basing', 2: 'Stage 2 · Advancing (markup)', 3: 'Stage 3 · Topping', 4: 'Stage 4 · Declining' };
  const STAGE_SHORT = { 0: '–', 1: '1 Basing', 2: '2 Advancing', 3: '3 Topping', 4: '4 Declining' };

  /** Adds cached indicator arrays to each stock (once). */
  function prep(stocks) {
    for (const s of stocks) {
      if (s._p) continue;
      s._p = { s20: E.sma(s.c, 20), s50: E.sma(s.c, 50), s150: E.sma(s.c, 150), s200: E.sma(s.c, 200), v20: E.sma(s.v, 20) };
    }
    return stocks;
  }
  const ret = (c, i, n) => (i - n >= 0 && fin(c[i]) && fin(c[i - n]) && c[i - n] > 0 ? c[i] / c[i - n] - 1 : NaN);

  /** Weinstein-style stage from the 30-week (150-day) average. Price above a rising average is Stage 2 (advancing); below a falling one is Stage 4 (declining).
      When price and the average disagree, the average's slope over the last 100 sessions says whether the stock is coming off a high (Stage 3, topping) or off a low (Stage 1, basing). */
  function stageAt(s, i) {
    const p = s._p, c = s.c[i], m = p.s150[i], q = p.s150[i - 20];
    if (!fin(c) || !fin(m) || !fin(q)) return 0;
    const above = c > m, up = m > q;
    if (above && up) return 2;
    if (!above && !up) return 4;
    const far = p.s150[i - 100], longUp = fin(far) ? m > far : above;
    return longUp ? 3 : 1;
  }

  /** Relative-strength score: weighted 3/6/9/12-month returns (weights re-scaled when a stock is younger). Returns {score[], rank[1-99]} aligned with stocks. */
  function strength(stocks, i) {
    const W = [[63, 0.4], [126, 0.2], [189, 0.2], [252, 0.2]];
    const score = stocks.map(s => {
      let a = 0, w = 0, hasShort = true;
      W.forEach(([n, wt], k) => { const r = ret(s.c, i, n); if (fin(r)) { a += r * wt; w += wt; } else if (k < 2) hasShort = false; });
      return hasShort && w > 0 ? a / w : NaN;
    });
    const ok = score.map((v, k) => [v, k]).filter(x => fin(x[0])).sort((a, b) => a[0] - b[0]);
    const rank = new Array(stocks.length).fill(NaN);
    ok.forEach(([, k], r) => { rank[k] = ok.length > 1 ? Math.max(1, Math.min(99, Math.round(1 + r / (ok.length - 1) * 98))) : 50; });
    return { score, rank };
  }

  function hiLo(s, i, n) {
    let hi = -Infinity, lo = Infinity, cnt = 0;
    for (let k = Math.max(0, i - n + 1); k <= i; k++) { const h = s.h[k], l = s.l[k]; if (fin(h) && h > hi) hi = h; if (fin(l) && l < lo) lo = l; cnt++; }
    return { hi: fin(hi) ? hi : NaN, lo: fin(lo) ? lo : NaN, n: cnt };
  }

  /** One row per stock for the strength board and stage lists, as of session index i. */
  function board(stocks, i, sectors) {
    prep(stocks);
    const rs = strength(stocks, i), rs20 = i >= 20 ? strength(stocks, i - 20) : null;
    return stocks.map((s, k) => {
      const c = s.c[i], hl = hiLo(s, i, 252), p = s._p;
      const st = stageAt(s, i);
      return {
        sym: s.sym, s, i, sector: (sectors && sectors[s.sym]) || '', close: c, chg: ret(s.c, i, 1),
        r1m: ret(s.c, i, 21), r3m: ret(s.c, i, 63), r6m: ret(s.c, i, 126), r1y: ret(s.c, i, 252),
        rs: rs.rank[k], rsPrev: rs20 ? rs20.rank[k] : NaN, score: rs.score[k],
        fromHigh: fin(hl.hi) && hl.hi ? c / hl.hi - 1 : NaN, fromLow: fin(hl.lo) && hl.lo ? c / hl.lo - 1 : NaN, hasYear: hl.n >= 240,
        stage: st, stage5: stageAt(s, i - 5), stage20: stageAt(s, i - 20),
        above20: fin(p.s20[i]) && c > p.s20[i], above50: fin(p.s50[i]) && c > p.s50[i], above200: fin(p.s200[i]) && c > p.s200[i],
        volx: fin(p.v20[i]) && p.v20[i] > 0 ? s.v[i] / p.v20[i] : NaN,
      };
    }).filter(r => fin(r.close));
  }

  /** Breadth through time: share of stocks above their 50- and 200-day averages, advancers, for the last n sessions. */
  function breadthSeries(stocks, n) {
    prep(stocks);
    const N = stocks[0].c.length, out = { dates: [], a50: [], a200: [], adv: [], dec: [], ew: [] };
    let eq = 100;
    for (let i = Math.max(1, N - n); i < N; i++) {
      let t50 = 0, a50 = 0, t200 = 0, a200 = 0, adv = 0, dec = 0, rs = 0, rn = 0;
      for (const s of stocks) {
        const c = s.c[i], p = s._p;
        if (!fin(c)) continue;
        if (fin(p.s50[i])) { t50++; if (c > p.s50[i]) a50++; }
        if (fin(p.s200[i])) { t200++; if (c > p.s200[i]) a200++; }
        const r = ret(s.c, i, 1);
        if (fin(r) && Math.abs(r) < 0.35) { rs += r; rn++; if (r > 0.0005) adv++; else if (r < -0.0005) dec++; }
      }
      if (rn) eq *= 1 + rs / rn;
      out.dates.push(stocks[0].dates[i]); out.a50.push(t50 ? a50 / t50 : NaN); out.a200.push(t200 ? a200 / t200 : NaN); out.adv.push(adv); out.dec.push(dec); out.ew.push(eq);
    }
    return out;
  }

  /** Sector table from board rows. */
  function sectorTable(rows) {
    const m = new Map();
    for (const r of rows) {
      const k = r.sector || 'Other'; if (!m.has(k)) m.set(k, []); m.get(k).push(r);
    }
    const avg = a => { const v = a.filter(fin); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN; };
    return [...m.entries()].map(([sector, a]) => ({
      sector, n: a.length, above50: a.filter(r => r.above50).length / a.length, above200: a.filter(r => r.above200).length / a.length,
      stage2: a.filter(r => r.stage === 2).length / a.length, stage4: a.filter(r => r.stage === 4).length / a.length,
      r1m: avg(a.map(r => r.r1m)), r3m: avg(a.map(r => r.r3m)), rs: avg(a.map(r => r.rs)), chg: avg(a.map(r => r.chg)),
    })).sort((x, y) => (fin(y.rs) ? y.rs : -1) - (fin(x.rs) ? x.rs : -1));
  }

  /** Fresh breakouts: today's (or the last few sessions') close above the highest high of the prior `lookback` sessions,
      on volume at least volx times the 20-day average. */
  function isBreakout(s, t, o) {
    const p = s._p, c = s.c[t];
    if (t < o.lookback + 1 || !fin(c) || c < o.minPrice) return null;
    let mx = -Infinity;
    for (let k = t - o.lookback; k < t; k++) { const h = s.h[k]; if (fin(h) && h > mx) mx = h; }
    if (!fin(mx) || !(c > mx)) return null;
    const prevC = s.c[t - 1];
    if (fin(prevC) && prevC > mx) return null;            // already above the old high yesterday: not a fresh break
    const va = p.v20[t - 1], vx = fin(va) && va > 0 ? s.v[t] / va : NaN;
    if (o.volx > 0 && !(vx >= o.volx)) return null;
    if (o.trend && !(fin(p.s50[t]) && c > p.s50[t] && (!fin(p.s200[t]) || c > p.s200[t]))) return null;
    return { level: mx, volx: vx, over: c / mx - 1 };
  }
  function findBreakouts(stocks, i, o) {
    prep(stocks); const out = [];
    for (const s of stocks) {
      for (let back = 0; back < o.within; back++) {
        const hit = isBreakout(s, i - back, o);
        if (hit) { out.push({ sym: s.sym, s, i, t: i - back, back, close: s.c[i - back], now: s.c[i], sinceBreak: s.c[i] / s.c[i - back] - 1, ...hit }); break; }
      }
    }
    return out.sort((a, b) => a.back - b.back || b.volx - a.volx);
  }
  /** What happened after similar breakouts in the stored history: +5/+10/+20 session returns from the breakout close. */
  function breakoutHistory(stocks, o, horizons) {
    prep(stocks); horizons = horizons || [5, 10, 20];
    const H = Math.max(...horizons), res = horizons.map(() => []); let events = 0;
    for (const s of stocks) {
      const N = s.c.length; let last = -99;
      for (let t = o.lookback + 1; t < N - 1; t++) {
        if (t - last < 10) continue;
        if (!isBreakout(s, t, o)) continue;
        last = t;
        // skip windows with a >35% one-day jump or fall (almost always a split or bonus in unadjusted prices)
        let bad = false; for (let k = t - 1; k <= Math.min(N - 1, t + H); k++) { const r = ret(s.c, k, 1); if (fin(r) && Math.abs(r) > 0.35) { bad = true; break; } }
        if (bad) continue;
        events++;
        horizons.forEach((h, j) => { if (t + h < N && fin(s.c[t + h])) res[j].push(s.c[t + h] / s.c[t] - 1); });
      }
    }
    const stat = a => {
      if (!a.length) return null; const b = a.slice().sort((x, y) => x - y), m = b.length >> 1;
      return { n: a.length, avg: a.reduce((x, y) => x + y, 0) / a.length, median: b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2, win: a.filter(x => x > 0).length / a.length, best: b[b.length - 1], worst: b[0] };
    };
    return { events, byHorizon: horizons.map((h, j) => ({ h, ...(stat(res[j]) || { n: 0 }) })) };
  }

  return { prep, stageAt, strength, board, breadthSeries, sectorTable, isBreakout, findBreakouts, breakoutHistory, STAGE_NAME, STAGE_SHORT };
});
