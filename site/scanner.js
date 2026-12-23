/* MarketHunter Scanner tab: scan, charts, watch alerts, backtest. UI around scanner-engine.js, backtest.js, charts.js */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fin = Number.isFinite;
  const fmt = (n, d = 2) => (n == null || !fin(n) ? '–' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: d }));
  const E = window.MHScan, BT = window.MHBacktest, CH = window.MHChart;
  let H = null, stocks = [], bySym = new Map(), fno = new Set(), loading = null;
  let rows = [], sort = { k: 'chg', dir: -1 }, lastQ = '', view = 'table', gridN = 24;
  let btResult = null;

  /* ---------- the scan text box (the "match any" choice travels with the text as a first line) ---------- */
  const getQ = () => { const t = $('#sq').value.trim(); return t && $('#smode').value === 'any' ? '# match any\n' + t : t; };
  function setQ(text) {
    const m = /^\s*#\s*match\s+(all|any)\s*(\r?\n|$)/i.exec(text || '');
    $('#smode').value = m ? m[1].toLowerCase() : 'all';
    $('#sq').value = (m ? text.slice(m[0].length) : text || '').replace(/\s+$/, ''); grow(); renderRules();
  }
  const grow = () => { const t = $('#sq'); t.rows = Math.max(3, Math.min(10, t.value.split('\n').length + 1)); };
  const RULES = [
    ['Trend', [
      ['Price is above its 50-day average', 'close > sma(close,50)'], ['Price is above its 200-day average', 'close > sma(close,200)'],
      ['Price just crossed above its 20-day average', 'close crosses above sma(close,20)'], ['Price just crossed below its 20-day average', 'close crosses below sma(close,20)'],
      ['Golden cross: 50-day average rose above 200-day', 'sma(close,50) crosses above sma(close,200)'], ['Death cross: 50-day average fell below 200-day', 'sma(close,50) crosses below sma(close,200)'],
      ['Weekly trend is up', 'weekly close > weekly sma(close,10)']]],
    ['Momentum', [
      ['RSI above 60 (strong)', 'rsi(14) > 60'], ['RSI below 30 (oversold)', 'rsi(14) < 30'], ['RSI just rose back above 30', 'rsi(14) crosses above 30'],
      ['MACD turned bullish', 'macd(12,26,9) crosses above macd_signal(12,26,9)'], ['MACD turned bearish', 'macd(12,26,9) crosses below macd_signal(12,26,9)'],
      ['Up 2% or more today', 'change(1) >= 2'], ['Down 2% or more today', 'change(1) <= -2'],
      ['Closed higher 3 days in a row', 'close > 1 day ago close and 1 day ago close > 2 days ago close and 2 days ago close > 3 days ago close']]],
    ['Volume', [
      ['Volume is 2× the 20-day average', 'volume > 2 * sma(volume,20)'], ['Volume is 3× the 20-day average', 'volume > 3 * sma(volume,20)'],
      ['Trades over ₹10 crore a day', 'sma(close,20) * sma(volume,20) > 10cr']]],
    ['Price and breakouts', [
      ['Price between ₹100 and ₹1,000', 'close > 100 and close < 1000'], ['Price under ₹100', 'close < 100'], ['Price over ₹1,000', 'close > 1000'],
      ['Broke above its 20-day high', 'close > 1 day ago max(20, high)'], ['Within 3% of its 52-week high', 'close >= 0.97 * max(250, high)'],
      ['Within 10% of its 52-week low', 'close <= 1.1 * min(250, low)'], ['Closed above the upper Bollinger band', 'close > bb_upper(20,2)'],
      ['Gapped up 2% or more', 'open > 1 day ago high * 1.02'], ['Gapped down 2% or more', 'open < 1 day ago low * 0.98']]],
    ['Candles', [
      ['Green candle (closed above open)', 'close > open'], ['Red candle (closed below open)', 'close < open'], ['Inside day', 'high < 1 day ago high and low > 1 day ago low']]],
  ];
  const norm = t => t.replace(/\s+/g, ' ').trim();
  const RULE_LABEL = new Map(); RULES.forEach(g => g[1].forEach(r => r[1].split('\n').forEach(l => { if (!RULE_LABEL.has(norm(l))) RULE_LABEL.set(norm(l), r[0]); })));
  let counts = new Map();
  const curParts = () => E.splitScan($('#sq').value).parts.map(p => p.text);
  function setLines(a) { $('#sq').value = a.join('\n'); grow(); renderRules(); run(); }
  function toggleRule(q) {
    const want = q.split('\n'), cur = curParts(), has = l => cur.some(c => norm(c) === norm(l));
    if (want.every(has)) setLines(cur.filter(c => !want.some(l => norm(l) === norm(c))));
    else setLines(cur.concat(want.filter(l => !has(l))));
  }
  function renderRules() {
    const cur = curParts(), mode = $('#smode').value;
    $('#rulepick').innerHTML = RULES.map((g, gi) => `<div class="gl">${g[0]}</div><div class="chips">${g[1].map((r, ri) => {
      const on = r[1].split('\n').every(l => cur.some(c => norm(c) === norm(l)));
      return `<button class="chip${on ? ' sel' : ''}" data-r="${gi}.${ri}">${on ? '✓ ' : '+ '}${esc(r[0])}</button>`; }).join('')}</div>`).join('');
    $('#rules').innerHTML = cur.length ? cur.map((c, i) => `<div class="rule"><div class="rt"><div>${esc(RULE_LABEL.get(norm(c)) || 'Your own rule')}${counts.has(c) ? ` <span class="pill">${counts.get(c)} stocks</span>` : ''}</div><div class="rc" title="${esc(c)}">${esc(c)}</div></div><button data-rm="${i}" title="Remove this rule">✕</button></div>`).join('')
      : '<div class="mut sm">No rules yet. Click a rule above to start.</div>';
    $('#segmode').hidden = cur.length < 2; $('#sclear').hidden = !cur.length;
    document.querySelectorAll('#segmode button').forEach(b => b.classList.toggle('on', b.dataset.m === mode));
  }

  /* ---------- data ---------- */
  function ensureData() {
    if (H) return Promise.resolve();
    if (loading) return loading;
    $('#sstatus').textContent = 'Loading price history…';
    loading = Promise.all([
      fetch('data/history.json').then(r => { if (!r.ok) throw new Error('history'); return r.json(); }),
      fetch('data/screener.json').then(r => r.json()).catch(() => []),
    ]).then(([h, scr]) => {
      H = h; stocks = E.prepare(h); bySym = new Map(stocks.map(s => [s.sym, s])); fno = new Set((scr || []).map(x => x.sym));
      const dates = h.dates.slice(-30).reverse();
      $('#sday').innerHTML = dates.map((d, i) => `<option value="${i}">${i === 0 ? 'Latest session (' + d + ')' : d}</option>`).join('');
      $('#sstatus').textContent = `${stocks.length} stocks · ${h.dates.length} sessions up to ${h.dates[h.dates.length - 1]}`;
    }).catch(() => {
      loading = null;
      $('#sstatus').textContent = 'Price history is not available yet. It is created by the next daily build.';
      throw new Error('nodata');
    });
    return loading;
  }

  function showErr(sel, msg, pos, q, src) {
    if (src) q = src;
    const el = $(sel);
    if (!msg) { el.hidden = true; return; }
    let html = esc(msg);
    if (pos != null && pos >= 0 && q) html += `<div class="mono">${esc(q.slice(Math.max(0, pos - 30), pos + 30))}\n${' '.repeat(Math.min(30, pos))}^</div>`;
    el.innerHTML = html; el.hidden = false;
  }

  /* ---------- scan ---------- */
  async function run() {
    const q = getQ(); lastQ = q;
    if (!$('#sq').value.trim()) { showErr('#serr', null); rows = []; counts = new Map(); renderResults(); renderRules(); $('#sstatus').textContent = H ? `${stocks.length} stocks ready · ${H.dates.length} sessions up to ${H.dates[H.dates.length - 1]}` : ''; return; }
    try { await ensureData(); } catch (e) { return; }
    let compiled;
    try { compiled = E.compile(q); } catch (e) { showErr('#serr', e.message, e.pos, q, e.src); rows = []; renderResults(); return; }
    showErr('#serr', null);
    const back = +$('#sday').value || 0, onlyFno = $('#suni').value === 'fno';
    const t0 = performance.now(), pool = onlyFno ? stocks.filter(s => fno.has(s.sym)) : stocks;
    const i = stocks[0].c.length - 1 - back;
    let hits;
    try { hits = E.scan(compiled, pool, i); } catch (e) { showErr('#serr', e.message, e.pos, q, e.src); return; }
    rows = hits.map(s => {
      const c = s.c[i], p = s.c[i - 1], v = s.v[i];
      return { sym: s.sym, close: c, chg: fin(p) && p ? (c / p - 1) * 100 : NaN, vol: v, val: fin(v) ? c * v / 1e7 : NaN, fno: fno.has(s.sym), s, i };
    });
    gridN = 24;
    renderConds(compiled, pool, i);
    $('#sstatus').textContent = `${rows.length} of ${pool.length} stocks match · ${Math.round(performance.now() - t0)} ms · session ${H.dates[i]}`;
    renderResults();
  }

  function renderConds(compiled, pool, i) {
    const c = E.countEach(compiled, pool, i); counts = new Map(compiled.parts.map((p, k) => [p.text, c[k]]));
    renderRules();
  }

  const COLS = [['sym', 'Stock', 0], ['close', 'Close', 1], ['chg', 'Change %', 1], ['vol', 'Volume', 1], ['val', 'Value ₹ cr', 1], ['fno', 'F&O', 1]];
  const sorted = () => rows.slice().sort((a, b) => {
    const x = a[sort.k], y = b[sort.k];
    if (typeof x === 'string') return sort.dir * x.localeCompare(y);
    return sort.dir * ((fin(x) ? x : -Infinity) - (fin(y) ? y : -Infinity));
  });
  function renderResults() {
    const r = sorted();
    $('#sviews').hidden = !rows.length;
    const j = $('#sjump'); j.hidden = !rows.length; j.textContent = `See ${rows.length} matching stock${rows.length === 1 ? '' : 's'} ↓`;
    $('#tablewrapS').hidden = view !== 'table'; $('#sgridwrap').hidden = view !== 'grid';
    $('#vtable').classList.toggle('on', view === 'table'); $('#vgrid').classList.toggle('on', view === 'grid');
    const head = '<thead><tr><th>#</th>' + COLS.map(c => `<th data-k="${c[0]}" style="text-align:${c[2] ? 'right' : 'left'}">${c[1]}${sort.k === c[0] ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('') + '</tr></thead>';
    const body = r.length ? r.map((x, n) => `<tr data-sym="${esc(x.sym)}"><td>${n + 1}</td><td style="text-align:left"><b>${esc(x.sym)}</b></td><td>${fmt(x.close)}</td><td class="${x.chg >= 0 ? 'up' : 'down'}">${fin(x.chg) ? (x.chg > 0 ? '+' : '') + x.chg.toFixed(2) : '–'}</td><td>${fmt(x.vol, 0)}</td><td>${fmt(x.val)}</td><td>${x.fno ? '✓' : ''}</td></tr>`).join('')
      : `<tr><td colspan="7" class="mut" style="text-align:center;padding:18px;white-space:normal">${lastQ ? 'No stock matches this scan.' : 'Pick an example above or type your own scan, then press Run.'}</td></tr>`;
    $('#tScan').innerHTML = head + '<tbody>' + body + '</tbody>';
    if (view === 'grid') {
      const part = r.slice(0, gridN);
      $('#sgrid').innerHTML = part.map(x => {
        const c = CH.render(x.s, { mini: true, n: 60, end: x.i, W: 300, ov: { s20: true } });
        return `<div class="gcard" data-sym="${esc(x.sym)}"><div class="gh"><b>${esc(x.sym)}</b><span>${fmt(x.close)} <span class="${x.chg >= 0 ? 'up' : 'down'}">${fin(x.chg) ? (x.chg > 0 ? '+' : '') + x.chg.toFixed(2) + '%' : ''}</span></span></div>${c.svg}</div>`;
      }).join('');
      $('#smore').hidden = r.length <= gridN;
    }
  }

  /* ---------- chart dialog ---------- */
  const RANGES = { d: [63, 126, 252, 9999], w: [13, 26, 52, 9999], m: [3, 6, 12, 9999] };
  const RLAB = ['3M', '6M', '1Y', 'Max'];
  let cs = null;
  function openChart(stock, end, opts) {
    cs = Object.assign({ stock, end, tf: 'd', ri: 1, ov: { s20: true, s50: true }, panel: '', markers: [], list: null, pos: 0, W: Math.min(680, Math.max(300, innerWidth - 60)) }, opts || {});
    drawChart(); $('#schart').showModal();
  }
  function drawChart() {
    const st = cs.stock; let end;
    if (cs.tf !== 'd') { const r = E.resample(st, cs.tf); end = Math.max(0, r.map[cs.end] >= 0 ? r.map[cs.end] : 0); } else end = cs.end;
    const c = CH.render(st, { tf: cs.tf, n: RANGES[cs.tf][cs.ri], end, ov: cs.ov, panel: cs.panel, W: cs.W, markers: cs.markers });
    cs.info = c;
    const ctl = (k, label) => `<button class="chip ${cs.tf === k ? 'on' : ''}" data-tf="${k}">${label}</button>`;
    const nav = cs.list ? `<button class="btn" data-nav="-1" title="Previous stock">◀</button><button class="btn" data-nav="1" title="Next stock">▶</button><span class="mut sm">${cs.pos + 1} / ${cs.list.length}</span>` : '';
    $('#schartBody').innerHTML = `
      <div class="row" style="margin-bottom:4px;justify-content:space-between"><h3 style="margin:0">${esc(st.sym)} ${fno.has(st.sym) ? '<span class="pill">F&amp;O</span>' : ''}</h3><div class="row" style="margin:0">${nav}</div></div>
      <div class="row" style="margin-bottom:6px;gap:6px">
        ${ctl('d', 'Daily')}${ctl('w', 'Weekly')}${ctl('m', 'Monthly')}
        <span style="width:8px"></span>${RLAB.map((l, i) => `<button class="chip ${cs.ri === i ? 'on' : ''}" data-ri="${i}">${l}</button>`).join('')}
      </div>
      <div class="row" style="margin-bottom:6px;gap:10px">
        <label class="sm"><input type="checkbox" data-ov="s20" ${cs.ov.s20 ? 'checked' : ''}> <span style="color:#2563eb">SMA 20</span></label>
        <label class="sm"><input type="checkbox" data-ov="s50" ${cs.ov.s50 ? 'checked' : ''}> <span style="color:#f59e0b">SMA 50</span></label>
        <label class="sm"><input type="checkbox" data-ov="s200" ${cs.ov.s200 ? 'checked' : ''}> <span style="color:#dc2626">SMA 200</span></label>
        <label class="sm"><input type="checkbox" data-ov="bb" ${cs.ov.bb ? 'checked' : ''}> <span style="color:#9333ea">Bollinger</span></label>
        <select id="cpanel" class="sm"><option value="">No indicator panel</option><option value="rsi" ${cs.panel === 'rsi' ? 'selected' : ''}>RSI 14</option><option value="macd" ${cs.panel === 'macd' ? 'selected' : ''}>MACD</option></select>
      </div>
      <div class="sm" id="chro" style="min-height:18px">${CH.readout(c.info[c.info.length - 1])}</div>
      <div id="cwrap" style="position:relative">${c.svg}</div>
      <div class="mut sm" style="margin-top:4px">${cs.tf === 'd' ? 'Daily' : cs.tf === 'w' ? 'Weekly' : 'Monthly'} candles · prices are not adjusted for splits or bonus issues${cs.markers.length && cs.tf === 'd' ? ' · ▲ entry ▼ exit' : ''}</div>`;
  }
  function hover(e) {
    const w = e.target.closest ? e.target.closest('#cwrap') : null; if (!w || !cs || !cs.info) return;
    const svg = w.querySelector('svg'), rect = svg.getBoundingClientRect(), x = (e.clientX - rect.left) * cs.info.W / rect.width;
    let best = null, bd = 1e9;
    for (const it of cs.info.info) { const d = Math.abs(it.x - x); if (d < bd) { bd = d; best = it; } }
    const ln = svg.querySelector('#chx');
    if (best && ln) { ln.setAttribute('x1', best.x); ln.setAttribute('x2', best.x); ln.setAttribute('visibility', 'visible'); $('#chro').innerHTML = CH.readout(best); }
  }
  function chartAction(t) {
    if (!cs) return;
    if (t.dataset.tf) { cs.tf = t.dataset.tf; drawChart(); }
    else if (t.dataset.ri != null) { cs.ri = +t.dataset.ri; drawChart(); }
    else if (t.dataset.ov) { cs.ov[t.dataset.ov] = t.checked; drawChart(); }
    else if (t.dataset.nav) {
      const p = cs.pos + +t.dataset.nav; if (!cs.list || p < 0 || p >= cs.list.length) return;
      cs.pos = p; const r = cs.list[p]; cs.stock = r.s; cs.end = r.i; cs.markers = r.markers || []; drawChart();
    }
  }

  /* ---------- saved scans and alerts ---------- */
  const getSaved = () => { try { return JSON.parse(localStorage.getItem('mh.scans') || '[]'); } catch (e) { return []; } };
  const putSaved = a => { try { localStorage.setItem('mh.scans', JSON.stringify(a)); } catch (e) {} };
  function renderSaved() {
    const a = getSaved();
    $('#ssaved').innerHTML = a.length ? '<span class="mut sm">Your scans:</span> ' + a.map((x, i) => `<span class="chip" data-load="${i}">${esc(x.name)} <b data-watch="${i}" title="${x.watch ? 'Alerts on: click to turn off' : 'Click to get alerts for this scan'}" style="${x.watch ? '' : 'opacity:.35'}">🔔</b> <b data-del="${i}" title="Delete">×</b></span>`).join('') : '';
  }
  async function checkAlerts() {
    const el = $('#salerts');
    if (!getSaved().some(x => x.watch)) { el.hidden = true; return; }
    try { await ensureData(); } catch (e) { return; }
    const all = getSaved(), i = stocks[0].c.length - 1, cur = H.dates[i], lines = []; let any = false;
    for (const w of all) {
      if (!w.watch) continue;
      let hits; try { hits = E.scan(E.compile(w.q), stocks, i).map(s => s.sym); } catch (e) { continue; }
      if (!w.last || w.last.date !== cur) { w.prev = w.last ? w.last.syms : null; w.last = { date: cur, syms: hits }; }
      const prev = w.prev, fresh = prev ? hits.filter(s => !prev.includes(s)) : [];
      if (hits.length) any = true;
      lines.push(`<div><b>${esc(w.name)}</b>: ${hits.length} match${hits.length === 1 ? '' : 'es'} on ${cur}${fresh.length ? `, <b>${fresh.length} new</b>: ${fresh.slice(0, 8).map(esc).join(', ')}${fresh.length > 8 ? '…' : ''}` : ''} <a href="#" data-runsaved="${esc(w.name)}">view</a></div>`);
      if (fresh.length && 'Notification' in window && Notification.permission === 'granted' && w.notified !== cur) {
        w.notified = cur; try { new Notification('MarketHunter: ' + w.name, { body: `${fresh.length} new: ${fresh.slice(0, 6).join(', ')}` }); } catch (e) {}
      }
    }
    putSaved(all);
    const ask = 'Notification' in window && Notification.permission === 'default' ? ' <button class="btn" id="snotify">Allow browser notifications</button>' : '';
    el.innerHTML = '<b>🔔 Alerts</b> <span class="mut sm">checked when you open this site</span>' + lines.join('') + ask; el.hidden = false;
    const nb = document.querySelector('nav button[data-t=scanner]'); if (nb) nb.textContent = any ? 'Scanner ●' : 'Scanner';
  }

  function share() {
    const q = getQ(); if (!q) return;
    history.replaceState(null, '', '#q=' + btoa(unescape(encodeURIComponent(q))));
    const url = location.href;
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => { $('#sstatus').textContent = 'Link copied.'; }, () => { prompt('Copy this link:', url); });
  }
  function download(name, lines) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = name; a.click(); }
  const csv = () => rows.length && download('markethunter-scan.csv', ['Stock,Close,Change %,Volume,Value Rs crore,F&O'].concat(rows.map(x => [x.sym, x.close, fin(x.chg) ? x.chg.toFixed(2) : '', x.vol, fin(x.val) ? x.val.toFixed(2) : '', x.fno ? 'Y' : ''].join(','))));

  /* ---------- backtest ---------- */
  const num = id => { const v = $(id).value.trim(); return v === '' ? null : +v; };
  async function runBacktest() {
    const q = $('#bq').value.trim(), xq = $('#bexit').value.trim();
    try { await ensureData(); } catch (e) { return; }
    let entry, exit = null;
    try { entry = E.compile(q); } catch (e) { showErr('#berr', e.message, e.pos, q, e.src); return; }
    try { if (xq) exit = E.compile(xq); } catch (e) { showErr('#berr', 'Exit rule: ' + e.message, e.pos, xq, e.src); return; }
    showErr('#berr', null);
    const hold = Math.max(1, Math.min(250, Math.round(num('#bhold') || 5))), N = H.dates.length;
    const per = $('#bper').value, from = per === 'all' ? 0 : Math.max(0, N - +per);
    const pool = $('#buni').value === 'fno' ? stocks.filter(s => fno.has(s.sym)) : stocks;
    $('#bstatus').textContent = 'Running…'; await new Promise(r => setTimeout(r, 20));
    const t0 = performance.now(); let res;
    try { res = BT.run(pool, entry, { entry: $('#bentry').value, hold, stop: num('#bstop'), target: num('#btgt'), exit, cost: num('#bcost') == null ? 0.2 : num('#bcost'), from, dropGaps: $('#bgap').checked }); }
    catch (e) { showErr('#berr', e.message, e.pos, q, e.src); $('#bstatus').textContent = ''; return; }
    btResult = res; tradeShow = 100;
    $('#bstatus').textContent = `${res.stats.n || 0} trades · ${Math.round(performance.now() - t0)} ms` + (res.open ? ` · ${res.open} still open` : '') + (res.dropped ? ` · ${res.dropped} skipped (more than 35% move in a day)` : '');
    renderBacktest();
  }

  function lineChartSVG(points, W = 680, Hh = 200, fmtY = v => v.toFixed(0) + '%') {
    if (points.length < 2) return '<div class="mut sm">Not enough trades for a chart.</div>';
    const xs = points.map(p => p.x), ys = points.map(p => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs);
    let a = Math.min(0, ...ys), b = Math.max(0, ...ys); if (a === b) b = a + 1; const padY = (b - a) * 0.08; a -= padY; b += padY;
    const X = x => 8 + (x - x0) / (x1 - x0 || 1) * (W - 70), Y = y => 8 + (b - y) / (b - a) * (Hh - 24);
    let d = ''; points.forEach((p, i) => { d += (i ? 'L' : 'M') + X(p.x).toFixed(1) + ' ' + Y(p.y).toFixed(1); });
    const last = points[points.length - 1];
    let grid = ''; for (let t = 0; t <= 4; t++) { const v = a + (b - a) * t / 4; grid += `<line x1="8" x2="${W - 62}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line)"/><text x="${W - 58}" y="${(Y(v) + 4).toFixed(1)}" font-size="10" fill="var(--mute)">${fmtY(v)}</text>`; }
    const lab = [0, Math.floor(points.length / 2), points.length - 1].map((k, n) => `<text x="${X(points[k].x).toFixed(1)}" y="${Hh - 4}" font-size="9" text-anchor="${n === 0 ? 'start' : n === 2 ? 'end' : 'middle'}" fill="var(--mute)">${H.dates[points[k].x]}</text>`).join('');
    return `<svg viewBox="0 0 ${W} ${Hh}" style="width:100%;height:auto">${grid}<line x1="8" x2="${W - 62}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" stroke="var(--mute)"/><path d="${d}" fill="none" stroke="${last.y >= 0 ? 'var(--up)' : 'var(--down)'}" stroke-width="1.8"/>${lab}</svg>`;
  }
  function barsSVG(items, W = 680, Hh = 180, fmtX = i => i.label) {
    if (!items.length) return '';
    const m = Math.max(...items.map(i => Math.abs(i.v))) || 1, bw = (W - 70) / items.length, neg = items.some(i => i.v < 0), mid = neg ? (Hh - 16) / 2 + 4 : Hh - 22, sc = (neg ? (Hh - 24) / 2 : Hh - 30) / m;
    let g = `<line x1="8" x2="${W - 62}" y1="${mid}" y2="${mid}" stroke="var(--mute)"/>`;
    const every = Math.ceil(items.length / 12);
    items.forEach((it, k) => {
      const h = Math.abs(it.v) * sc, x = 8 + k * bw;
      g += `<rect x="${(x + 1).toFixed(1)}" y="${(it.v >= 0 ? mid - h : mid).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${Math.max(0.5, h).toFixed(1)}" fill="${it.c || (it.v >= 0 ? 'var(--up)' : 'var(--down)')}" opacity=".85"><title>${esc(it.tip || it.label)}</title></rect>`;
      if (k % every === 0) g += `<text x="${(x + bw / 2).toFixed(1)}" y="${Hh - 4}" font-size="9" text-anchor="middle" fill="var(--mute)">${esc(fmtX(it))}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${Hh}" style="width:100%;height:auto">${g}</svg>`;
  }

  let tradeShow = 100;
  function renderBacktest() {
    const r = btResult; if (!r) return; const s = r.stats;
    $('#bout').hidden = false;
    if (!s.n) { $('#bstats').innerHTML = '<div class="mut">No completed trades. Try a looser scan, a longer period, or a shorter holding time.</div>'; ['#bcurve', '#bhist', '#bmonth', '#btrades'].forEach(i => $(i).innerHTML = ''); return; }
    const box = (l, v, cls = '') => `<div class="stat"><div class="mut sm">${l}</div><div class="sv ${cls}">${v}</div></div>`;
    const pc = v => (v > 0 ? '+' : '') + v.toFixed(2) + '%';
    $('#bstats').innerHTML = box('Trades', s.n) + box('Win rate', s.winRate.toFixed(1) + '%') + box('Average return', pc(s.avg), s.avg >= 0 ? 'up' : 'down') + box('Median return', pc(s.median), s.median >= 0 ? 'up' : 'down')
      + box('Average win', pc(s.avgWin), 'up') + box('Average loss', pc(s.avgLoss), 'down') + box('Best / worst', `${pc(s.best)} / ${pc(s.worst)}`) + box('Profit factor', isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : '∞')
      + box('Avg days held', s.avgDays.toFixed(1)) + box('Largest drop of the sum*', s.maxDrawdown.toFixed(1) + ' pts', 'down') + box('Sum of returns', pc(s.total), s.total >= 0 ? 'up' : 'down');
    $('#bcurve').innerHTML = '<h4>Running total of trade returns (each trade\'s % added up, in order of exit date)</h4>' + lineChartSVG(s.curve.map(c => ({ x: c.i, y: c.v })));
    $('#bhist').innerHTML = '<h4>How trade returns were spread (number of trades per band)</h4>' + barsSVG(BT.histogram(r.trades, 2, 20).map(b => ({ v: b.n, label: b.lo + '', tip: `${b.lo}% to ${b.hi}%: ${b.n} trades`, c: b.hi <= 0 ? 'var(--down)' : b.lo >= 0 ? 'var(--up)' : 'var(--mute)' })), 680, 170, i => i.label + '%');
    $('#bmonth').innerHTML = '<h4>Average return per trade, by month of exit</h4>' + barsSVG(BT.monthly(r.trades, H.dates).map(m => ({ v: m.avg, label: m.k.slice(2), tip: `${m.k}: ${m.avg.toFixed(2)}% average over ${m.n} trades` })), 680, 180, i => i.label);
    const t = r.trades.slice(-tradeShow).reverse();
    $('#btrades').innerHTML = '<h4>Trades (latest first). Click one to see it on a chart.</h4><div class="tablewrap" style="max-height:50vh"><table><thead><tr><th style="text-align:left">Stock</th><th>Entry</th><th>Exit</th><th>Entry ₹</th><th>Exit ₹</th><th>Return</th><th style="text-align:left">Why</th></tr></thead><tbody>'
      + t.map((x, k) => `<tr data-tr="${r.trades.length - 1 - k}"><td style="text-align:left"><b>${esc(x.sym)}</b></td><td>${H.dates[x.ei]}</td><td>${H.dates[x.xi]}</td><td>${fmt(x.ep)}</td><td>${fmt(x.xp)}</td><td class="${x.ret >= 0 ? 'up' : 'down'}">${x.ret > 0 ? '+' : ''}${x.ret.toFixed(2)}%</td><td style="text-align:left">${esc(x.why)}</td></tr>`).join('')
      + '</tbody></table></div>' + (r.trades.length > tradeShow ? '<button class="btn" id="bmore">Show 100 more</button> ' : '') + '<button class="btn" id="bcsv">Download all trades (CSV)</button>';
  }
  function openTrade(idx) {
    const T = btResult.trades, x = T[idx], s = bySym.get(x.sym); if (!s) return;
    const mk = t => ({ s: bySym.get(t.sym), i: Math.min(t.xi + 15, H.dates.length - 1), markers: [{ i: t.ei, kind: 'entry', text: 'Buy' }, { i: t.xi, kind: 'exit', text: 'Sell' }] });
    const list = T.map(mk).reverse(), pos = T.length - 1 - idx;     // same order as the table: latest first
    openChart(s, list[pos].i, { ri: 1, markers: list[pos].markers, list, pos });
  }

  /* ---------- init ---------- */
  function init() {
    if (!$('#scanner')) return;
    $('#rulepick').addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (!b) return; const [g, r] = b.dataset.r.split('.'); toggleRule(RULES[+g][1][+r][1]); });
    $('#rules').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (!b) return; const cur = curParts(); cur.splice(+b.dataset.rm, 1); setLines(cur); });
    $('#sjump').addEventListener('click', () => $('#sresults').scrollIntoView({ behavior: 'smooth', block: 'start' }));
    $('#sclear').addEventListener('click', () => { $('#smode').value = 'all'; setLines([]); });
    $('#segmode').addEventListener('click', e => { const m = e.target.dataset.m; if (!m) return; $('#smode').value = m; renderRules(); run(); });
    $('#sq').addEventListener('input', () => { grow(); renderRules(); });
    $('#srun').addEventListener('click', run);
    $('#sq').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } });
    $('#sday').addEventListener('change', run); $('#suni').addEventListener('change', run);
    $('#sshare').addEventListener('click', share); $('#scsv').addEventListener('click', csv);
    $('#ssave').addEventListener('click', () => {
      const q = getQ(); if (!q) return;
      const name = (prompt('Name for this scan:', '') || '').trim().slice(0, 40); if (!name) return;
      const a = getSaved().filter(x => x.name !== name); a.push({ name, q }); putSaved(a); renderSaved();
    });
    $('#ssaved').addEventListener('click', e => {
      const a = getSaved();
      if (e.target.dataset.del != null) { a.splice(+e.target.dataset.del, 1); putSaved(a); renderSaved(); checkAlerts(); e.stopPropagation(); return; }
      if (e.target.dataset.watch != null) { const w = a[+e.target.dataset.watch]; w.watch = !w.watch; putSaved(a); renderSaved(); checkAlerts(); e.stopPropagation(); return; }
      const c = e.target.closest('[data-load]'); if (c) { setQ(a[+c.dataset.load].q); run(); }
    });
    $('#salerts').addEventListener('click', e => {
      if (e.target.id === 'snotify') Notification.requestPermission().then(() => checkAlerts());
      if (e.target.dataset.runsaved) { e.preventDefault(); const w = getSaved().find(x => x.name === e.target.dataset.runsaved); if (w) { setQ(w.q); run(); } }
    });
    function openFromRows(sym) {
      const list = sorted(), pos = list.findIndex(x => x.sym === sym); if (pos < 0) return;
      openChart(list[pos].s, list[pos].i, { list, pos });
    }
    $('#tScan').addEventListener('click', e => {
      const th = e.target.closest('th[data-k]');
      if (th) { const k = th.dataset.k; sort = { k, dir: sort.k === k ? -sort.dir : (k === 'sym' ? 1 : -1) }; renderResults(); return; }
      const tr = e.target.closest('tr[data-sym]'); if (tr) openFromRows(tr.dataset.sym);
    });
    $('#sgrid').addEventListener('click', e => { const c = e.target.closest('.gcard'); if (c) openFromRows(c.dataset.sym); });
    $('#smore').addEventListener('click', () => { gridN += 24; renderResults(); });
    $('#vtable').addEventListener('click', () => { view = 'table'; renderResults(); });
    $('#vgrid').addEventListener('click', () => { view = 'grid'; renderResults(); });
    $('#schartBody').addEventListener('click', e => { if (e.target.type !== 'checkbox') chartAction(e.target); });
    $('#schartBody').addEventListener('change', e => { if (e.target.id === 'cpanel') { cs.panel = e.target.value; drawChart(); } else if (e.target.dataset.ov) chartAction(e.target); });
    $('#schartBody').addEventListener('mousemove', hover);
    $('#schartBody').addEventListener('touchmove', e => { if (e.touches[0]) hover({ target: e.target, clientX: e.touches[0].clientX }); }, { passive: true });
    $('#schartClose').addEventListener('click', () => $('#schart').close());
    $('#schart').addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') chartAction({ dataset: { nav: e.key === 'ArrowRight' ? '1' : '-1' } }); });

    document.querySelectorAll('#subnav [data-sub]').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('#subnav [data-sub]').forEach(x => x.classList.toggle('on', x === b));
      ['scan', 'desc', 'draw', 'bt'].forEach(k => { const el = $('#sub' + k); if (el) el.hidden = b.dataset.sub !== k; });
      document.dispatchEvent(new CustomEvent('mh:sub', { detail: b.dataset.sub }));
      if (b.dataset.sub === 'bt') { if (!$('#bq').value.trim()) $('#bq').value = getQ(); ensureData().catch(() => {}); }
    }));
    window.MHScanUI = { apply(lines, mode) {
      setQ((mode === 'any' ? '# match any\n' : '') + lines.join('\n'));
      const b = document.querySelector('#subnav [data-sub="scan"]'); if (b) b.click(); run();
    } };
    $('#buse').addEventListener('click', () => { $('#bq').value = getQ(); });
    const WANT = ['Price just crossed above its 20-day average', 'Golden cross: 50-day average rose above 200-day', 'RSI just rose back above 30', 'MACD turned bullish', 'Broke above its 20-day high', 'Volume is 2× the 20-day average', 'Within 3% of its 52-week high', 'Price is above its 50-day average'];
    const BX = [].concat(...RULES.map(g => g[1])).filter(r => WANT.includes(r[0]));
    $('#bexamples').innerHTML = '<span class="mut sm">Click to add:</span> ' + BX.map((r, i) => `<button class="chip" data-bex="${i}">+ ${esc(r[0])}</button>`).join('') + ' <button class="btn ghost" id="bclear">Clear</button>';
    $('#bexamples').addEventListener('click', e => {
      if (e.target.id === 'bclear') { $('#bq').value = ''; return; }
      const b = e.target.closest('[data-bex]'); if (!b) return;
      const lines = BX[+b.dataset.bex][1].split('\n'), cur = $('#bq').value.split('\n').map(norm).filter(Boolean);
      $('#bq').value = $('#bq').value.replace(/\s+$/, '') + (cur.length ? '\n' : '') + lines.filter(l => !cur.includes(norm(l))).join('\n');
    });
    $('#brun').addEventListener('click', runBacktest);
    $('#bout').addEventListener('click', e => {
      const tr = e.target.closest('tr[data-tr]'); if (tr) { openTrade(+tr.dataset.tr); return; }
      if (e.target.id === 'bmore') { tradeShow += 100; renderBacktest(); }
      if (e.target.id === 'bcsv' && btResult) download('markethunter-backtest-trades.csv', ['Stock,Entry date,Exit date,Entry price,Exit price,Return %,Exit reason'].concat(btResult.trades.map(x => [x.sym, H.dates[x.ei], H.dates[x.xi], x.ep, x.xp, x.ret.toFixed(2), x.why].join(','))));
    });

    document.querySelector('#nav').addEventListener('click', e => { if (e.target.dataset.t === 'scanner') ensureData().catch(() => {}); });
    renderSaved(); renderRules(); renderResults(); checkAlerts();
    const m = location.hash.match(/^#q=(.+)/);
    if (m) { try { setQ(decodeURIComponent(escape(atob(m[1])))); window.showTab('scanner'); run(); } catch (e) {} }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
