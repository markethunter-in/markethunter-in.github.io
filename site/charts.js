/* MarketHunter charts: candlestick SVG with overlays, volume, RSI/MACD panels. No libraries. */
(function (root) {
  'use strict';
  const E = root.MHScan, fin = Number.isFinite;
  const fmt = (n, d = 2) => (n == null || !fin(n) ? '–' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: d }));
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function bars(stock, tf) {
    if (tf === 'd') return { o: stock.o, h: stock.h, l: stock.l, c: stock.c, v: stock.v, dates: stock.dates };
    const r = E.resample(stock, tf);
    return { o: r.o, h: r.h, l: r.l, c: r.c, v: r.v, dates: r.end };
  }
  const label = (d, tf, long) => { const m = +d.slice(5, 7) - 1; return long ? d : (tf === 'm' ? MON[m] + " '" + d.slice(2, 4) : d.slice(8) + ' ' + MON[m]); };

  /** opt: {tf, n, end, ov:{s20,s50,s200,bb}, panel:'rsi'|'macd'|'', W, mini, markers:[{i, kind, text}]} */
  function render(stock, opt) {
    const o = Object.assign({ tf: 'd', n: 120, ov: { s20: true, s50: true }, panel: '', W: 680, mini: false, markers: [], draw: [] }, opt || {});
    const B = bars(stock, o.tf), N = B.c.length;
    const endIdx = o.end == null ? N - 1 : Math.min(o.end, N - 1);
    const n = Math.min(o.n, endIdx + 1), st = endIdx - n + 1, W = o.W;
    const mini = o.mini, ph = mini ? 70 : 250, vh = mini ? 0 : 50, sh = !mini && o.panel ? 80 : 0;
    const top = mini ? 4 : 8, H = top + ph + (vh ? 8 + vh : 0) + (sh ? 10 + sh : 0) + (mini ? 4 : 18);
    const rightPad = mini ? 4 : 62, x0 = 6, step = (W - x0 - rightPad) / n, bw = Math.max(1, step * 0.66);
    const px = i => x0 + (i - st + 0.5) * step;
    const s20 = E.sma(B.c, 20), s50 = E.sma(B.c, 50), s200 = E.sma(B.c, 200);
    const bbm = E.sma(B.c, 20), bbs = E.stdev(B.c, 20);
    let hi = -Infinity, lo = Infinity, vmax = 0;
    const consider = v => { if (fin(v)) { if (v > hi) hi = v; if (v < lo) lo = v; } };
    for (let i = st; i <= endIdx; i++) {
      consider(B.h[i]); consider(B.l[i]); if (fin(B.v[i]) && B.v[i] > vmax) vmax = B.v[i];
      if (o.ov.s20) consider(s20[i]); if (o.ov.s50) consider(s50[i]); if (o.ov.s200) consider(s200[i]);
      if (o.ov.bb && fin(bbm[i])) { consider(bbm[i] + 2 * bbs[i]); consider(bbm[i] - 2 * bbs[i]); }
    }
    if (!fin(hi) || hi === lo) { hi = (fin(hi) ? hi : 1) + 1; lo = (fin(lo) ? lo : 0) - 1; }
    const pad = (hi - lo) * 0.05; hi += pad; lo -= pad;
    const py = v => top + (hi - v) / (hi - lo) * ph;
    let g = '';
    if (!mini) {
      for (let t = 0; t <= 4; t++) { const v = lo + (hi - lo) * t / 4, y = py(v); g += `<line x1="${x0}" x2="${W - rightPad}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--line)"/><text x="${W - rightPad + 4}" y="${(y + 4).toFixed(1)}" font-size="10" fill="var(--mute)">${fmt(v, v > 1000 ? 0 : 1)}</text>`; }
    }
    const line = (arr, col, w = 1.3, dash) => { let d = ''; for (let i = st; i <= endIdx; i++) if (fin(arr[i])) d += (d ? 'L' : 'M') + px(i).toFixed(1) + ' ' + py(arr[i]).toFixed(1); return d ? `<path d="${d}" fill="none" stroke="${col}" stroke-width="${w}"${dash ? ' stroke-dasharray="3 3"' : ''}/>` : ''; };
    if (o.ov.bb) {
      const up = new Float64Array(N).fill(NaN), dn = new Float64Array(N).fill(NaN);
      for (let i = 0; i < N; i++) if (fin(bbm[i]) && fin(bbs[i])) { up[i] = bbm[i] + 2 * bbs[i]; dn[i] = bbm[i] - 2 * bbs[i]; }
      g += line(up, '#9333ea', 1, true) + line(dn, '#9333ea', 1, true);
    }
    for (let i = st; i <= endIdx; i++) {
      if (!fin(B.c[i]) || !fin(B.o[i])) continue;
      const up = B.c[i] >= B.o[i], col = up ? 'var(--up)' : 'var(--down)', x = px(i);
      g += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${py(B.h[i]).toFixed(1)}" y2="${py(B.l[i]).toFixed(1)}" stroke="${col}"/><rect x="${(x - bw / 2).toFixed(1)}" y="${Math.min(py(B.o[i]), py(B.c[i])).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, Math.abs(py(B.o[i]) - py(B.c[i]))).toFixed(1)}" fill="${col}"/>`;
    }
    if (o.ov.s20) g += line(s20, '#2563eb');
    if (o.ov.s50) g += line(s50, '#f59e0b');
    if (o.ov.s200) g += line(s200, '#dc2626');
    // trade markers (daily charts only)
    if (o.tf === 'd') for (const m of o.markers || []) {
      if (m.i < st || m.i > endIdx) continue;
      const x = px(m.i), entry = m.kind === 'entry', y = entry ? py(B.l[m.i]) + 10 : py(B.h[m.i]) - 10, col = entry ? '#16a34a' : '#dc2626';
      g += entry ? `<path d="M${x} ${y - 7}l5 9h-10z" fill="${col}"/>` : `<path d="M${x} ${y + 7}l5 -9h-10z" fill="${col}"/>`;
      if (m.text) g += `<text x="${x}" y="${entry ? y + 16 : y - 12}" font-size="9" text-anchor="middle" fill="${col}">${m.text}</text>`;
    }
    // analysis overlays: {kind:'level', p, color, label} horizontal; {kind:'line', i1, p1, i2, p2, color, dash, label} drawn from bar i1 to the last bar (daily charts only)
    if (o.tf === 'd') for (const d of o.draw || []) {
      if (d.kind === 'level') {
        if (d.p < lo || d.p > hi) continue; const y = py(d.p);
        g += `<line x1="${x0}" x2="${W - rightPad}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${d.color}" stroke-width="1" stroke-dasharray="6 4" opacity=".85"/>` + (d.label ? `<text x="${x0 + 3}" y="${(y - 3).toFixed(1)}" font-size="10" fill="${d.color}">${d.label}</text>` : '');
      } else if (d.kind === 'line') {
        const slope = (d.p2 - d.p1) / (d.i2 - d.i1), ea = endIdx, sa = Math.max(d.i1, st);
        const ya = d.p1 + slope * (sa - d.i1), yb = d.p1 + slope * (ea - d.i1);
        g += `<line x1="${px(sa).toFixed(1)}" y1="${py(ya).toFixed(1)}" x2="${px(ea).toFixed(1)}" y2="${py(yb).toFixed(1)}" stroke="${d.color}" stroke-width="1.6" ${d.dash ? 'stroke-dasharray="5 3"' : ''}/>` + (d.label ? `<text x="${(px(ea) - 4).toFixed(1)}" y="${(py(yb) - 5).toFixed(1)}" font-size="10" text-anchor="end" fill="${d.color}">${d.label}</text>` : '');
      }
    }
    let yBase = top + ph;
    if (vh) {
      const vt = yBase + 8; g += `<text x="${W - rightPad + 4}" y="${vt + 10}" font-size="10" fill="var(--mute)">Vol</text>`;
      for (let i = st; i <= endIdx; i++) if (fin(B.v[i]) && vmax) {
        const h = B.v[i] / vmax * vh, up = B.c[i] >= B.o[i];
        g += `<rect x="${(px(i) - bw / 2).toFixed(1)}" y="${(vt + vh - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="${up ? 'var(--up)' : 'var(--down)'}" opacity=".45"/>`;
      }
      yBase = vt + vh;
    }
    if (sh) {
      const sT = yBase + 10;
      const yy = (v, a, b) => sT + (b - v) / (b - a) * sh;
      if (o.panel === 'rsi') {
        const r = E.rsi(B.c, 14);
        for (const lv of [30, 70]) g += `<line x1="${x0}" x2="${W - rightPad}" y1="${yy(lv, 0, 100)}" y2="${yy(lv, 0, 100)}" stroke="var(--line)" stroke-dasharray="3 3"/><text x="${W - rightPad + 4}" y="${yy(lv, 0, 100) + 4}" font-size="10" fill="var(--mute)">${lv}</text>`;
        let d = ''; for (let i = st; i <= endIdx; i++) if (fin(r[i])) d += (d ? 'L' : 'M') + px(i).toFixed(1) + ' ' + yy(r[i], 0, 100).toFixed(1);
        g += `<text x="${x0 + 2}" y="${sT + 10}" font-size="10" fill="var(--mute)">RSI 14</text><path d="${d}" fill="none" stroke="#7c3aed" stroke-width="1.3"/>`;
      } else {
        const ml = new Float64Array(N), e12 = E.ema(B.c, 12), e26 = E.ema(B.c, 26);
        for (let i = 0; i < N; i++) ml[i] = e12[i] - e26[i];
        const sg = E.ema(ml, 9), hist = new Float64Array(N);
        for (let i = 0; i < N; i++) hist[i] = ml[i] - sg[i];
        let m = 0; for (let i = st; i <= endIdx; i++) for (const a of [ml[i], sg[i], hist[i]]) if (fin(a)) m = Math.max(m, Math.abs(a));
        m = m || 1; const a0 = -m * 1.05, b0 = m * 1.05;
        g += `<line x1="${x0}" x2="${W - rightPad}" y1="${yy(0, a0, b0)}" y2="${yy(0, a0, b0)}" stroke="var(--line)"/><text x="${x0 + 2}" y="${sT + 10}" font-size="10" fill="var(--mute)">MACD 12,26,9</text>`;
        for (let i = st; i <= endIdx; i++) if (fin(hist[i])) { const y1 = yy(0, a0, b0), y2 = yy(hist[i], a0, b0); g += `<rect x="${(px(i) - bw / 2).toFixed(1)}" y="${Math.min(y1, y2).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0.5, Math.abs(y1 - y2)).toFixed(1)}" fill="${hist[i] >= 0 ? 'var(--up)' : 'var(--down)'}" opacity=".5"/>`; }
        const pl = (arr, col) => { let d = ''; for (let i = st; i <= endIdx; i++) if (fin(arr[i])) d += (d ? 'L' : 'M') + px(i).toFixed(1) + ' ' + yy(arr[i], a0, b0).toFixed(1); return `<path d="${d}" fill="none" stroke="${col}" stroke-width="1.2"/>`; };
        g += pl(ml, '#2563eb') + pl(sg, '#f59e0b');
      }
      yBase = sT + sh;
    }
    if (!mini) {
      const every = Math.max(1, Math.round(n / 7));
      for (let i = st; i <= endIdx; i += every) g += `<text x="${px(i).toFixed(1)}" y="${H - 4}" font-size="10" text-anchor="middle" fill="var(--mute)">${label(B.dates[i], o.tf)}</text>`;
      g += '<line id="chx" y1="0" y2="' + (H - 16) + '" stroke="var(--mute)" stroke-dasharray="2 3" visibility="hidden"/>';
    }
    const info = [];
    for (let i = st; i <= endIdx; i++) info.push({ d: B.dates[i], o: B.o[i], h: B.h[i], l: B.l[i], c: B.c[i], v: B.v[i], p: i ? B.c[i - 1] : NaN, x: px(i) });
    return { svg: `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" data-w="${W}">${g}</svg>`, info, W, H, tf: o.tf, count: N };
  }

  function readout(it) {
    if (!it) return '';
    const chg = fin(it.p) && it.p ? (it.c / it.p - 1) * 100 : NaN;
    return `${it.d} · O ${fmt(it.o)} H ${fmt(it.h)} L ${fmt(it.l)} C <b>${fmt(it.c)}</b> ${fin(chg) ? `<span class="${chg >= 0 ? 'up' : 'down'}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</span>` : ''} · Vol ${fmt(it.v, 0)}`;
  }

  root.MHChart = { render, readout, bars };
})(window);
