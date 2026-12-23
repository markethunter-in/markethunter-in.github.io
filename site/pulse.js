/* MarketHunter Market Pulse tab: breadth snapshot, strength board, stages, breakouts, sectors, watchlist.
   Everything is computed in the browser from the stored end-of-day history. */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const P = window.MHPulse, E = window.MHScan, CH = window.MHChart, fin = Number.isFinite;
  let H = null, stocks = [], bySym = new Map(), fno = new Set(), n50 = new Set(), secMap = {}, I = 0, rows = [], loading = null;
  let ui = { view: 'snap', q: '', sector: '', uni: '', sort: 'rs', dir: -1, n: 50, stage: 0, chg: 0, brk: { lookback: 50, volx: 1.5, minPrice: 50, trend: true, within: 3 } };
  let memo = {};

  const pc = (v, d = 1) => (v == null || !fin(v) ? '–' : (v > 0 ? '+' : '') + (v * 100).toFixed(d) + '%');
  const pp = (v, d = 0) => (v == null || !fin(v) ? '–' : (v * 100).toFixed(d) + '%');
  const cl = v => (v == null || !fin(v) ? '' : v >= 0 ? 'up' : 'down');
  const num = (v, d = 2) => (v == null || !fin(v) ? '–' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const watch = () => { try { return JSON.parse(localStorage.getItem('mh.watch') || '[]'); } catch (e) { return []; } };
  const putWatch = a => { try { localStorage.setItem('mh.watch', JSON.stringify(a)); } catch (e) {} };
  const star = sym => `<span class="star" data-star="${esc(sym)}" title="Add to or remove from your watchlist" style="cursor:pointer;color:${watch().includes(sym) ? '#f59e0b' : 'var(--mute)'}">${watch().includes(sym) ? '★' : '☆'}</span>`;
  const stageTag = s => `<span class="pill st${s}">${P.STAGE_SHORT[s]}</span>`;

  function ensure() {
    if (H) return Promise.resolve();
    if (loading) return loading;
    $('#pstatus').textContent = 'Loading price history…';
    loading = Promise.all([
      fetch('data/history.json').then(r => { if (!r.ok) throw new Error('x'); return r.json(); }),
      fetch('data/screener.json').then(r => r.json()).catch(() => []),
    ]).then(([h, scr]) => {
      H = h; stocks = E.prepare(h); bySym = new Map(stocks.map(s => [s.sym, s])); fno = new Set((scr || []).map(x => x.sym));
      n50 = new Set(h.n50 || (scr || []).filter(x => x.nifty50).map(x => x.sym));
      secMap = Object.assign({}, h.sec || {}); for (const x of scr || []) if (x.sector && !secMap[x.sym]) secMap[x.sym] = x.sector;
      I = stocks[0].c.length - 1; P.prep(stocks); rows = P.board(stocks, I, secMap);
      $('#pstatus').textContent = `${rows.length} stocks tracked (F&O and Nifty 500 names) · latest session ${H.dates[I]}`;
    }).catch(() => {
      loading = null; $('#pstatus').innerHTML = '<span class="err" style="display:inline-block;margin:0">Price history is not available yet. It is created by the next daily build.</span>'; throw new Error('nodata');
    });
    return loading;
  }

  /* ---------- small line chart ---------- */
  function lines(id, dates, series, o) {
    o = o || {}; const W = 680, Ht = 190, L = 6, R = 44, T = 8, B = 18; let lo = o.min != null ? o.min : Infinity, hi = o.max != null ? o.max : -Infinity;
    for (const s of series) for (const v of s.v) if (fin(v)) { if (o.min == null && v < lo) lo = v; if (o.max == null && v > hi) hi = v; }
    if (!fin(lo) || hi <= lo) return '<div class="mut sm">Not enough data.</div>';
    const n = dates.length, X = i => L + i / (n - 1) * (W - L - R), Y = v => T + (hi - v) / (hi - lo) * (Ht - T - B);
    let g = ''; for (let t = 0; t <= 4; t++) { const v = lo + (hi - lo) * t / 4; g += `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line)"/><text x="${W - R + 4}" y="${(Y(v) + 4).toFixed(1)}" font-size="10" fill="var(--mute)">${o.fmt ? o.fmt(v) : v.toFixed(0)}</text>`; }
    for (let t = 0; t <= 4; t++) { const i = Math.round((n - 1) * t / 4); g += `<text x="${X(i).toFixed(1)}" y="${Ht - 3}" font-size="10" text-anchor="${t === 0 ? 'start' : t === 4 ? 'end' : 'middle'}" fill="var(--mute)">${dates[i].slice(8)}/${dates[i].slice(5, 7)}/${dates[i].slice(2, 4)}</text>`; }
    if (o.ref != null) g += `<line x1="${L}" x2="${W - R}" y1="${Y(o.ref).toFixed(1)}" y2="${Y(o.ref).toFixed(1)}" stroke="var(--mute)" stroke-dasharray="3 3"/>`;
    for (const s of series) { let d = ''; s.v.forEach((v, i) => { if (fin(v)) d += (d ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); }); g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="1.8"/>`; }
    return `<svg viewBox="0 0 ${W} ${Ht}" style="width:100%;height:auto;display:block">${g}</svg><div class="sm" style="margin-top:2px">${series.map(s => `<span style="margin-right:12px"><span style="color:${s.color}">━</span> ${esc(s.name)}</span>`).join('')}</div>`;
  }

  /* ---------- tables ---------- */
  const COLS = [['rs', 'Strength (1–99)'], ['r1m', '1 month'], ['r3m', '3 months'], ['r6m', '6 months'], ['r1y', '1 year'], ['fromHigh', 'From 52-wk high'], ['stage', 'Stage']];
  function filtered(extra) {
    const q = ui.q.trim().toLowerCase();
    let a = rows.filter(r => (!q || r.sym.toLowerCase().includes(q)) && (!ui.sector || r.sector === ui.sector) && (!ui.uni || (ui.uni === 'fno' ? fno.has(r.sym) : n50.has(r.sym))));
    if (extra) a = a.filter(extra);
    const k = ui.sort, d = ui.dir;
    return a.sort((x, y) => { const p = x[k], q2 = y[k]; if (!fin(p) && !fin(q2)) return 0; if (!fin(p)) return 1; if (!fin(q2)) return -1; return (p - q2) * d || x.sym.localeCompare(y.sym); });
  }
  function table(a, o) {
    o = o || {}; const shown = a.slice(0, o.all ? a.length : ui.n);
    const th = (k, l) => `<th data-sort="${k}" style="cursor:pointer">${l}${ui.sort === k ? (ui.dir < 0 ? ' ▼' : ' ▲') : ''}</th>`;
    return `<div class="tablewrap"><table><thead><tr><th></th><th style="text-align:left">Stock</th><th style="text-align:left">Sector</th><th>Close</th>${th('chg', 'Day')}${COLS.map(c => th(c[0], c[1])).join('')}${o.prevStage ? '<th>Was</th>' : ''}</tr></thead><tbody>` +
      shown.map(r => `<tr><td>${star(r.sym)}</td><td style="text-align:left"><b class="lnk" data-chart="${esc(r.sym)}" style="cursor:pointer">${esc(r.sym)}</b>${fno.has(r.sym) ? ' <span class="pill">F&amp;O</span>' : ''}</td><td style="text-align:left" class="mut sm">${esc(r.sector)}</td><td>${num(r.close)}</td><td class="${cl(r.chg)}">${pc(r.chg, 2)}</td>` +
        `<td><b>${fin(r.rs) ? r.rs : '–'}</b>${fin(r.rs) && fin(r.rsPrev) ? ` <span class="sm ${cl(r.rs - r.rsPrev)}">${r.rs - r.rsPrev > 0 ? '+' : ''}${r.rs - r.rsPrev}</span>` : ''}</td><td class="${cl(r.r1m)}">${pc(r.r1m)}</td><td class="${cl(r.r3m)}">${pc(r.r3m)}</td><td class="${cl(r.r6m)}">${pc(r.r6m)}</td><td class="${cl(r.r1y)}">${pc(r.r1y)}</td><td class="${cl(r.fromHigh)}">${r.hasYear ? pc(r.fromHigh) : '<span class="mut" title="Less than a year of history">–</span>'}</td><td>${stageTag(r.stage)}</td>${o.prevStage ? `<td>${stageTag(r[o.prevStage])}</td>` : ''}</tr>`).join('') +
      '</tbody></table></div>' + (a.length > shown.length ? `<button class="btn" id="pmore">Show more (${a.length - shown.length} left)</button>` : '');
  }
  const bar = () => `<div class="row"><input id="pq" type="search" placeholder="Find a stock, for example RELIANCE" value="${esc(ui.q)}" style="max-width:240px"><select id="psector2"><option value="">All sectors</option>${[...new Set(rows.map(r => r.sector).filter(Boolean))].sort().map(s => `<option ${ui.sector === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select><select id="puni"><option value="">All tracked stocks</option><option value="fno" ${ui.uni === 'fno' ? 'selected' : ''}>F&amp;O stocks</option><option value="n50" ${ui.uni === 'n50' ? 'selected' : ''}>Nifty 50</option></select></div>`;

  /* ---------- views ---------- */
  function vSnap() {
    const m = memo.snap || (memo.snap = P.breadthSeries(stocks, 250)), n = rows.length, last = m.dates.length - 1;
    const cnt = f => rows.filter(f).length, adv = m.adv[last], dec = m.dec[last];
    const hi52 = cnt(r => r.hasYear && r.fromHigh > -0.0005), lo52 = cnt(r => r.hasYear && fin(r.fromLow) && r.fromLow < 0.0005);
    const tile = (l, v, s) => `<div class="stat"><span>${l}</span><b>${v}</b>${s ? `<span>${s}</span>` : ''}</div>`;
    return `<div class="statgrid">${tile('Rising today', adv, 'vs ' + dec + ' falling')}${tile('Above 20-day average', pp(cnt(r => r.above20) / n), '')}${tile('Above 50-day average', pp(cnt(r => r.above50) / n), '')}${tile('Above 200-day average', pp(cnt(r => r.above200) / n), '')}${tile('At a 52-week high', hi52, 'at a 52-week low: ' + lo52)}${tile('In Stage 2 (advancing)', cnt(r => r.stage === 2), 'Stage 4 (declining): ' + cnt(r => r.stage === 4))}</div>
      <h4 style="margin-top:14px">Share of stocks above their 50-day and 200-day averages (last year)</h4>${lines('', m.dates, [{ name: 'Above 50-day average', color: '#2563eb', v: m.a50.map(x => x * 100) }, { name: 'Above 200-day average', color: '#f59e0b', v: m.a200.map(x => x * 100) }], { min: 0, max: 100, fmt: v => v.toFixed(0) + '%', ref: 50 })}
      <h4 style="margin-top:14px">Equal-weight index of the ${n} tracked stocks (starts at 100)</h4>${lines('', m.dates, [{ name: 'Average stock', color: '#16a34a', v: m.ew }])}
      <div class="mut sm" style="margin-top:6px">Breadth shows how many stocks take part in a move, not just the big names. The equal-weight line gives every stock the same weight, so it is not the Nifty. These are descriptions of the past and do not predict what comes next.</div>`;
  }
  function vRS() {
    const a = filtered(); return bar() + `<p class="mut sm" style="margin:6px 0">Strength ranks each stock from 1 to 99 by how its past 3, 6, 9 and 12 month returns compare with the other tracked stocks (99 is the strongest). The small number is the change in rank over 20 sessions. It describes the past and is not a buy or sell signal. Click a column to sort and a name to see its chart.</p><div class="mut sm">${a.length} stocks</div>` + table(a);
  }
  function vStage() {
    const base = filtered(), c = [1, 2, 3, 4].map(s => rows.filter(r => r.stage === s).length);
    const chips = `<div class="row"><button class="chip ${!ui.stage ? 'sel' : ''}" data-stage="0">All stages</button>${[1, 2, 3, 4].map(s => `<button class="chip ${ui.stage === s ? 'sel' : ''}" data-stage="${s}">${P.STAGE_NAME[s]} (${c[s - 1]})</button>`).join('')}</div>
      <div class="row"><span class="sm">Show:</span><button class="chip ${!ui.chg ? 'sel' : ''}" data-chg="0">Current stage</button><button class="chip ${ui.chg === 5 ? 'sel' : ''}" data-chg="5">Changed in the last 5 sessions</button><button class="chip ${ui.chg === 20 ? 'sel' : ''}" data-chg="20">Changed in the last 20 sessions</button></div>`;
    const pk = ui.chg === 5 ? 'stage5' : ui.chg === 20 ? 'stage20' : null;
    let a = base.filter(r => !ui.stage || r.stage === ui.stage); if (pk) a = a.filter(r => r[pk] && r[pk] !== r.stage);
    return chips + bar() + `<p class="mut sm" style="margin:6px 0">Stages follow the 30-week (150-day) average. Stage 2: price above a rising average (the "markup" phase). Stage 4: price below a falling one. Stage 1 and 3 are the in-between phases, basing after a decline and topping after an advance. This is a simple rule applied to past prices. It does not say a stock will keep its stage, and it is not advice.</p><div class="mut sm">${a.length} stocks${pk ? ` that moved to a new stage in the last ${ui.chg} sessions` : ''}</div>` + table(a, { prevStage: pk });
  }
  function vBrk() {
    const o = ui.brk, opt = { lookback: o.lookback, volx: o.volx, minPrice: o.minPrice, trend: o.trend, within: o.within };
    const f = P.findBreakouts(stocks, I, opt).filter(b => (!ui.sector || secMap[b.sym] === ui.sector) && (!ui.uni || (ui.uni === 'fno' ? fno.has(b.sym) : n50.has(b.sym))) && (!ui.q.trim() || b.sym.toLowerCase().includes(ui.q.trim().toLowerCase())));
    const key = JSON.stringify([o.lookback, o.volx, o.minPrice, o.trend]); if (memo.bk !== key) { memo.bk = key; memo.bh = P.breakoutHistory(stocks, opt, [5, 10, 20]); }
    const h = memo.bh, sel = (id, v, opts) => `<label class="sm">${id[1]}<select id="${id[0]}">${opts.map(x => `<option value="${x[0]}" ${String(v) === String(x[0]) ? 'selected' : ''}>${x[1]}</option>`).join('')}</select></label>`;
    return `<div class="grid2">${sel(['bl', 'Close above the highest high of the last'], o.lookback, [[20, '20 sessions (about 1 month)'], [50, '50 sessions'], [100, '100 sessions'], [252, '252 sessions (1 year)']])}
      ${sel(['bv', 'Volume at least'], o.volx, [[0, 'any volume'], [1, '1× the 20-day average'], [1.5, '1.5× the average'], [2, '2× the average'], [3, '3× the average']])}
      ${sel(['bw', 'Break happened within'], o.within, [[1, 'today'], [3, 'the last 3 sessions'], [5, 'the last 5 sessions'], [10, 'the last 10 sessions']])}
      <label class="sm">Minimum price (₹)<input id="bp" type="number" min="0" value="${o.minPrice}"></label></div>
      <label class="sm" style="display:block;margin-bottom:6px"><input type="checkbox" id="bt" ${o.trend ? 'checked' : ''}> Only stocks already above their 50-day and 200-day averages</label>${bar()}
      <div class="mut sm" style="margin:6px 0">${f.length} stock${f.length === 1 ? '' : 's'} broke out. "Fresh" means the first close above the old high.</div>
      ${f.length ? `<div class="tablewrap"><table><thead><tr><th></th><th style="text-align:left">Stock</th><th style="text-align:left">Sector</th><th>Broke out</th><th>Close then</th><th>Old high</th><th>Above it by</th><th>Volume vs average</th><th>Now</th><th>Since the break</th></tr></thead><tbody>${f.slice(0, ui.n).map(b => `<tr><td>${star(b.sym)}</td><td style="text-align:left"><b class="lnk" data-chart="${esc(b.sym)}" style="cursor:pointer">${esc(b.sym)}</b></td><td style="text-align:left" class="mut sm">${esc(secMap[b.sym] || '')}</td><td>${b.back ? b.back + ' session' + (b.back > 1 ? 's' : '') + ' ago' : 'today'}</td><td>${num(b.close)}</td><td>${num(b.level)}</td><td class="up">${pc(b.over, 2)}</td><td>${fin(b.volx) ? b.volx.toFixed(1) + '×' : '–'}</td><td>${num(b.now)}</td><td class="${cl(b.sinceBreak)}">${pc(b.sinceBreak, 2)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <h4 style="margin-top:14px">What happened after similar breakouts in the stored history</h4>
      ${h.events ? `<div class="tablewrap"><table><thead><tr><th style="text-align:left">After</th><th>Cases</th><th>Average</th><th>Median</th><th>Rose</th><th>Best</th><th>Worst</th></tr></thead><tbody>${h.byHorizon.map(x => x.n ? `<tr><td style="text-align:left">${x.h} sessions</td><td>${x.n}</td><td class="${cl(x.avg)}">${pc(x.avg)}</td><td class="${cl(x.median)}">${pc(x.median)}</td><td>${pp(x.win)}</td><td class="up">${pc(x.best)}</td><td class="down">${pc(x.worst)}</td></tr>` : '').join('')}</tbody></table></div>` : '<div class="mut sm">No past cases with these settings.</div>'}
      <div class="mut sm" style="margin-top:6px">Returns are measured from the breakout day's close, one case per stock per 10 sessions, before costs and taxes. The stocks are today's F&amp;O and Nifty 500 names, so stocks that dropped out are missing, which flatters the results. Prices are not adjusted for splits, so cases with a one-day move over 35% are skipped. Past results do not predict future returns.</div>`;
  }
  function vSec() {
    const t = P.sectorTable(rows);
    return `<p class="mut sm" style="margin:0 0 6px">Each row averages the stocks in that sector. Click a sector to see its stocks on the strength board.</p><div class="tablewrap"><table><thead><tr><th style="text-align:left">Sector</th><th>Stocks</th><th>Avg strength</th><th>Above 50-day</th><th>Above 200-day</th><th>In Stage 2</th><th>In Stage 4</th><th>Avg 1 month</th><th>Avg 3 months</th><th>Today</th></tr></thead><tbody>${t.map(s => `<tr><td style="text-align:left"><b class="lnk" data-sec="${esc(s.sector)}" style="cursor:pointer">${esc(s.sector)}</b></td><td>${s.n}</td><td><b>${fin(s.rs) ? s.rs.toFixed(0) : '–'}</b></td><td>${pp(s.above50)}</td><td>${pp(s.above200)}</td><td>${pp(s.stage2)}</td><td>${pp(s.stage4)}</td><td class="${cl(s.r1m)}">${pc(s.r1m)}</td><td class="${cl(s.r3m)}">${pc(s.r3m)}</td><td class="${cl(s.chg)}">${pc(s.chg, 2)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function vWatch() {
    const w = watch(), a = rows.filter(r => w.includes(r.sym));
    return a.length ? `<p class="mut sm" style="margin:0 0 6px">Your watchlist is saved only in this browser. Click ☆ next to any stock to add it, ★ to remove it.</p>` + table(a.sort((x, y) => (y.rs || 0) - (x.rs || 0)), { all: true }) : '<div class="mut">Your watchlist is empty. Click the ☆ next to a stock in any list to add it. It is saved only in this browser.</div>';
  }
  const VIEWS = { snap: ['Snapshot', vSnap], rs: ['Strength board', vRS], stage: ['Stages', vStage], brk: ['Breakouts', vBrk], sec: ['Sectors', vSec], wl: ['Watchlist', vWatch] };
  async function draw(keepFocus) {
    try { await ensure(); } catch (e) { return; }
    $('#ptabs').innerHTML = Object.entries(VIEWS).map(([k, v]) => `<button class="chip ${ui.view === k ? 'sel' : ''}" data-view="${k}">${v[0]}${k === 'wl' ? ' (' + watch().length + ')' : ''}</button>`).join('');
    const fe = document.activeElement && document.activeElement.id, pos = document.activeElement && document.activeElement.selectionStart;
    $('#pbody').innerHTML = VIEWS[ui.view][1]();
    if (keepFocus && fe && $('#' + fe)) { const el = $('#' + fe); el.focus(); try { el.setSelectionRange(pos, pos); } catch (e) {} }
  }

  /* ---------- chart dialog ---------- */
  let cs = null;
  function openChart(sym) {
    const s = bySym.get(sym); if (!s) return; cs = { s, tf: 'd', ri: 1, W: Math.min(680, Math.max(300, innerWidth - 60)) }; drawChart(); $('#pchart').showModal();
  }
  function drawChart() {
    const R = { d: [63, 126, 252, 9999], w: [13, 26, 52, 9999], m: [3, 6, 12, 9999] }, L = ['3M', '6M', '1Y', 'Max'], r = rows.find(x => x.sym === cs.s.sym);
    const c = CH.render(cs.s, { tf: cs.tf, n: R[cs.tf][cs.ri], ov: { s20: true, s50: true, s200: true }, W: cs.W });
    cs.info = c;
    $('#pchartBody').innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:4px"><h3 style="margin:0">${esc(cs.s.sym)} ${star(cs.s.sym)}</h3><span class="mut sm">${esc(secMap[cs.s.sym] || '')}</span></div>
      ${r ? `<div class="row sm" style="margin-bottom:6px">${stageTag(r.stage)} <span>Strength <b>${fin(r.rs) ? r.rs : '–'}</b></span> <span>1M <b class="${cl(r.r1m)}">${pc(r.r1m)}</b></span> <span>3M <b class="${cl(r.r3m)}">${pc(r.r3m)}</b></span> <span>From 52-week high <b>${r.hasYear ? pc(r.fromHigh) : '–'}</b></span></div>` : ''}
      <div class="row" style="gap:6px;margin-bottom:6px">${['d', 'w', 'm'].map(k => `<button class="chip ${cs.tf === k ? 'on' : ''}" data-ptf="${k}">${{ d: 'Daily', w: 'Weekly', m: 'Monthly' }[k]}</button>`).join('')}<span style="width:8px"></span>${L.map((l, i) => `<button class="chip ${cs.ri === i ? 'on' : ''}" data-pri="${i}">${l}</button>`).join('')}</div>
      <div class="sm" id="pcro" style="min-height:18px">${CH.readout(c.info[c.info.length - 1])}</div><div id="pcwrap">${c.svg}</div>
      <div class="mut sm" style="margin-top:4px">SMA 20 (blue), 50 (amber), 200 (red). Prices are not adjusted for splits or bonus issues.</div>`;
  }
  function chartHover(e) {
    const w = e.target.closest ? e.target.closest('#pcwrap') : null; if (!w || !cs || !cs.info) return;
    const svg = w.querySelector('svg'), rect = svg.getBoundingClientRect(), x = (e.clientX - rect.left) * cs.info.W / rect.width;
    let best = null, bd = 1e9; for (const it of cs.info.info) { const d = Math.abs(it.x - x); if (d < bd) { bd = d; best = it; } }
    const ln = svg.querySelector('#chx'); if (best && ln) { ln.setAttribute('x1', best.x); ln.setAttribute('x2', best.x); ln.setAttribute('visibility', 'visible'); $('#pcro').innerHTML = CH.readout(best); }
  }

  /* ---------- events ---------- */
  function init() {
    if (!$('#pulse')) return;
    $('#pulse').addEventListener('click', e => {
      const t = e.target;
      if (t.dataset.view) { ui.view = t.dataset.view; ui.n = 50; draw(); }
      else if (t.dataset.sort) { if (ui.sort === t.dataset.sort) ui.dir *= -1; else { ui.sort = t.dataset.sort; ui.dir = t.dataset.sort === 'stage' ? 1 : -1; } draw(); }
      else if (t.id === 'pmore') { ui.n += 100; draw(); }
      else if (t.dataset.stage != null) { ui.stage = +t.dataset.stage; ui.n = 50; draw(); }
      else if (t.dataset.chg != null) { ui.chg = +t.dataset.chg; ui.n = 50; draw(); }
      else if (t.dataset.star) { const s = t.dataset.star, w = watch(), i = w.indexOf(s); if (i >= 0) w.splice(i, 1); else w.push(s); putWatch(w); draw(); }
      else if (t.dataset.chart) openChart(t.dataset.chart);
      else if (t.dataset.sec) { ui.sector = t.dataset.sec; ui.view = 'rs'; ui.sort = 'rs'; ui.dir = -1; ui.n = 50; draw(); }
    });
    $('#pulse').addEventListener('input', e => {
      const t = e.target;
      if (t.id === 'pq') { ui.q = t.value; ui.n = 50; clearTimeout(init.t); init.t = setTimeout(() => draw(true), 150); }
    });
    $('#pulse').addEventListener('change', e => {
      const t = e.target, b = ui.brk;
      if (t.id === 'psector2') ui.sector = t.value; else if (t.id === 'puni') ui.uni = t.value;
      else if (t.id === 'bl') b.lookback = +t.value; else if (t.id === 'bv') b.volx = +t.value; else if (t.id === 'bw') b.within = +t.value;
      else if (t.id === 'bp') b.minPrice = Math.max(0, +t.value || 0); else if (t.id === 'bt') b.trend = t.checked; else return;
      ui.n = 50; draw();
    });
    $('#pchart').addEventListener('click', e => {
      const t = e.target;
      if (t.dataset.ptf) { cs.tf = t.dataset.ptf; drawChart(); } else if (t.dataset.pri != null) { cs.ri = +t.dataset.pri; drawChart(); }
      else if (t.dataset.star) { const s = t.dataset.star, w = watch(), i = w.indexOf(s); if (i >= 0) w.splice(i, 1); else w.push(s); putWatch(w); drawChart(); draw(); }
      else if (t.id === 'pchartClose') $('#pchart').close();
    });
    document.addEventListener('mousemove', chartHover);
    $('#nav').addEventListener('click', e => { if (e.target.dataset.t === 'pulse') draw(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
