/* MarketHunter backtester: tests a scan as an entry rule on past sessions. Educational only. */
(function (root) {
  'use strict';
  const E = typeof module !== 'undefined' && module.exports ? require('./scanner-engine.js') : root.MHScan;
  const fin = Number.isFinite;

  /**
   * opts: { entry: 'open' | 'close'  (next session's open, or the signal day's close),
   *         hold: sessions to hold (default 5), stop: % (optional), target: % (optional),
   *         exit: compiled scan that ends the trade when true at a close (optional),
   *         cost: round-trip cost in % (default 0.2), from: first signal index, dropGaps: skip trades spanning a >35% one-day move }
   */
  function run(stocks, entryCompiled, opts) {
    const o = Object.assign({ entry: 'open', hold: 5, stop: null, target: null, exit: null, cost: 0.2, from: 0, dropGaps: true }, opts || {});
    const trades = []; let open = 0, dropped = 0;
    for (const s of stocks) {
      const N = s.c.length, sig = E.evaluate(entryCompiled.ast, s), ex = o.exit ? E.evaluate(o.exit.ast, s) : null;
      for (let i = Math.max(o.from, 1); i < N - 1; i++) {
        if (!(sig[i] > 0)) continue;
        const e = o.entry === 'close' ? i : i + 1;
        const ep = o.entry === 'close' ? s.c[i] : s.o[e];
        if (!fin(ep) || ep <= 0) continue;
        const firstCheck = o.entry === 'close' ? e + 1 : e;               // first session on which exits can trigger
        const lastHold = o.entry === 'close' ? e + o.hold : e + o.hold - 1; // time exit at this close
        let xi = -1, xp = NaN, why = '';
        const stopP = o.stop != null ? ep * (1 - o.stop / 100) : null, tgtP = o.target != null ? ep * (1 + o.target / 100) : null;
        for (let j = firstCheck; j < N; j++) {
          if (!fin(s.c[j])) continue;
          if (stopP != null && fin(s.l[j]) && s.l[j] <= stopP) { xi = j; xp = fin(s.o[j]) && s.o[j] < stopP ? s.o[j] : stopP; why = 'stop'; break; }
          if (tgtP != null && fin(s.h[j]) && s.h[j] >= tgtP) { xi = j; xp = fin(s.o[j]) && s.o[j] > tgtP ? s.o[j] : tgtP; why = 'target'; break; }
          if (ex && ex[j] > 0) { xi = j; xp = s.c[j]; why = 'exit rule'; break; }
          if (j >= lastHold) { xi = j; xp = s.c[j]; why = 'time'; break; }
        }
        if (xi < 0) { open++; break; }                                   // still open at the end of the data
        let gap = false;
        for (let j = Math.max(e, 1); j <= xi; j++) if (fin(s.c[j]) && fin(s.c[j - 1]) && Math.abs(s.c[j] / s.c[j - 1] - 1) > 0.35) gap = true;
        if (gap && o.dropGaps) { dropped++; i = xi; continue; }
        trades.push({ sym: s.sym, si: i, ei: e, xi, ep, xp, ret: (xp / ep - 1) * 100 - o.cost, why, days: xi - e + 1 });
        i = xi;                                                           // one position per stock at a time
      }
    }
    trades.sort((a, b) => a.xi - b.xi || a.ei - b.ei);
    return { trades, open, dropped, stats: stats(trades), opts: o };
  }

  function stats(t) {
    const n = t.length; if (!n) return { n: 0 };
    const r = t.map(x => x.ret), wins = r.filter(x => x > 0), loss = r.filter(x => x <= 0);
    const sum = a => a.reduce((p, q) => p + q, 0), avg = n ? sum(r) / n : 0;
    const sorted = r.slice().sort((a, b) => a - b), med = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    let cum = 0, peak = 0, mdd = 0; const curve = [];
    for (const x of t) { cum += x.ret; curve.push({ i: x.xi, v: cum }); peak = Math.max(peak, cum); mdd = Math.min(mdd, cum - peak); }
    const sd = Math.sqrt(sum(r.map(x => (x - avg) ** 2)) / n);
    return {
      n, winRate: wins.length / n * 100, avg, median: med, avgWin: wins.length ? sum(wins) / wins.length : 0, avgLoss: loss.length ? sum(loss) / loss.length : 0,
      best: sorted[n - 1], worst: sorted[0], profitFactor: loss.length && sum(loss) !== 0 ? sum(wins) / Math.abs(sum(loss)) : Infinity,
      avgDays: sum(t.map(x => x.days)) / n, stdev: sd, maxDrawdown: mdd, total: cum, curve,
    };
  }

  /** Histogram of returns: bins of `w` percentage points between -lim and +lim (outer bins collect the tails). */
  function histogram(trades, w = 2, lim = 20) {
    const nb = Math.round(2 * lim / w), bins = Array.from({ length: nb }, (_, k) => ({ lo: -lim + k * w, hi: -lim + (k + 1) * w, n: 0 }));
    for (const t of trades) bins[Math.min(nb - 1, Math.max(0, Math.floor((t.ret + lim) / w)))].n++;
    return bins;
  }
  function monthly(trades, dates) {
    const m = new Map();
    for (const t of trades) { const k = dates[t.xi].slice(0, 7); const a = m.get(k) || { k, n: 0, sum: 0 }; a.n++; a.sum += t.ret; m.set(k, a); }
    return [...m.values()].sort((a, b) => a.k.localeCompare(b.k)).map(a => ({ k: a.k, n: a.n, avg: a.sum / a.n }));
  }

  const api = { run, stats, histogram, monthly };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MHBacktest = api;
})(typeof window !== 'undefined' ? window : globalThis);
