/* MarketHunter Stock Lab and Scanner extras: plain-English rules, draw-a-pattern, chart analysis, portfolio mixer. */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const L = window.MHLab, CH = window.MHChart, fin = Number.isFinite;
  let D = null, loading = null;
  const num = (v, d = 2) => (v == null || !fin(v) ? '–' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const pc = (v, d = 1) => (v == null || !fin(v) ? '–' : (v > 0 ? '+' : '') + (v * 100).toFixed(d) + '%');
  const pp = (v, d = 0) => (v == null || !fin(v) ? '–' : (v * 100).toFixed(d) + '%');
  const cl = v => (v == null || !fin(v) ? '' : v >= 0 ? 'up' : 'down');
  const inr = v => (v == null || !fin(v) ? '–' : '₹' + Math.round(v).toLocaleString('en-IN'));
  const watch = () => { try { return JSON.parse(localStorage.getItem('mh.watch') || '[]'); } catch (e) { return []; } };
  function data(statusSel) {
    if (D) return Promise.resolve(D);
    if (loading) return loading;
    if (statusSel) $(statusSel).textContent = 'Loading price history…';
    loading = window.MHData.load().then(d => { D = d; $('#lab-syms').innerHTML = [...d.bySym.keys()].sort().map(s => `<option value="${s}">`).join(''); if (statusSel) $(statusSel).textContent = ''; return d; })
      .catch(e => { loading = null; if (statusSel) $(statusSel).innerHTML = '<span class="err" style="display:inline-block;margin:0">Price history is not available yet. It is created by the next daily build.</span>'; throw e; });
    return loading;
  }
  const openChart = sym => window.MHOpenChart && window.MHOpenChart(sym);

  /* ===================== Describe it ===================== */
  const EXAMPLES = ['above 200 day average, rsi above 60, volume 2x average', 'near 52 week high with volume surge, price under 2000', 'golden cross and macd bullish', 'oversold stocks above 200 day average', 'gap up 3% with high volume', 'new 20 day high, price above 50 dma, up 3% today'];
  let dLines = [], dMode = 'all';
  function renderDesc() {
    const text = $('#dtext').value, r = L.parseDescription(text);
    dLines = r.rules.flatMap(x => x.line.split('\n'));
    if (!text.trim()) { $('#dout').innerHTML = ''; return; }
    const anyWord = /\bor\b/i.test(text) && !/\band\b/i.test(text);
    if (!$('#dtext').dataset.modeTouched) dMode = anyWord ? 'any' : 'all';
    $('#dout').innerHTML = (r.rules.length ? `<div class="gl">What I understood</div>${r.rules.map(x => `<div class="rule"><div class="rt"><div>✓ ${esc(x.label)}</div><div class="rc">${esc(x.line.replace(/\n/g, '  and  '))}</div></div></div>`).join('')}
      <div class="row" style="margin-top:8px">${r.rules.length > 1 ? `<span class="seg" id="dseg"><button data-dm="all" class="${dMode === 'all' ? 'on' : ''}">Stock must match all</button><button data-dm="any" class="${dMode === 'any' ? 'on' : ''}">Any one is enough</button></span>` : ''}<button class="btn pri" id="drun">Run this scan</button></div>` : '<div class="mut sm" style="margin-top:8px">I did not find any rule I know in that sentence yet.</div>')
      + (r.unknown.length ? `<div class="err" style="margin-top:8px"><b>I did not understand:</b> ${esc(r.unknown.join(' '))}<div class="sm" style="margin-top:4px">These words are ignored. Try other words, or use the click-to-add rules on the Scan page.</div></div>` : '');
  }
  function initDesc() {
    $('#dex').innerHTML = '<span class="mut sm">Try:</span> ' + EXAMPLES.map((e, i) => `<button class="chip" data-ex="${i}">${esc(e)}</button>`).join('');
    $('#subdesc').addEventListener('click', e => {
      const t = e.target;
      if (t.dataset.ex != null) { $('#dtext').value = EXAMPLES[+t.dataset.ex]; delete $('#dtext').dataset.modeTouched; renderDesc(); }
      else if (t.dataset.dm) { dMode = t.dataset.dm; $('#dtext').dataset.modeTouched = '1'; renderDesc(); }
      else if (t.id === 'drun' && dLines.length && window.MHScanUI) window.MHScanUI.apply(dLines, dMode);
    });
    let tm; $('#dtext').addEventListener('input', () => { clearTimeout(tm); delete $('#dtext').dataset.modeTouched; tm = setTimeout(renderDesc, 200); });
  }

  /* ===================== Draw a pattern ===================== */
  let pts = [], drawing = false, shape = null;
  const cv = () => $('#dcv');
  function paint() {
    const c = cv(), g = c.getContext('2d'), W = c.width, H = c.height, dark = matchMedia('(prefers-color-scheme: dark)').matches;
    g.clearRect(0, 0, W, H); g.strokeStyle = dark ? '#334155' : '#e2e8f0'; g.lineWidth = 1;
    for (let k = 1; k < 4; k++) { g.beginPath(); g.moveTo(0, H * k / 4); g.lineTo(W, H * k / 4); g.stroke(); }
    if (!pts.length) { g.fillStyle = dark ? '#94a3b8' : '#64748b'; g.font = '16px system-ui'; g.textAlign = 'center'; g.fillText('Draw a price path here, from left to right', W / 2, H / 2); return; }
    g.strokeStyle = '#2563eb'; g.lineWidth = 3; g.lineJoin = 'round'; g.lineCap = 'round'; g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();
  }
  function pos(e) { const r = cv().getBoundingClientRect(); return [(e.clientX - r.left) * cv().width / r.width, (e.clientY - r.top) * cv().height / r.height]; }
  function toShape() {
    if (pts.length < 6) return null;
    const xs = pts.map(p => p[0]); if (Math.max(...xs) - Math.min(...xs) < 80) return null;
    const sorted = []; let mx = -1; for (const p of pts) if (p[0] > mx) { sorted.push(p); mx = p[0]; }
    const x0 = sorted[0][0], x1 = sorted[sorted.length - 1][0], out = [];
    for (let k = 0; k < 40; k++) { const x = x0 + (x1 - x0) * k / 39; let j = 0; while (j < sorted.length - 2 && sorted[j + 1][0] < x) j++; const a = sorted[j], b = sorted[Math.min(sorted.length - 1, j + 1)], f = b[0] > a[0] ? Math.min(1, Math.max(0, (x - a[0]) / (b[0] - a[0]))) : 0; out.push(-(a[1] * (1 - f) + b[1] * f)); }
    return out;
  }
  function preset(name) {
    const a = L.PRESETS[name](), lo = Math.min(...a), hi = Math.max(...a), W = cv().width, H = cv().height;
    pts = a.map((v, k) => [30 + k / 39 * (W - 60), H - 30 - (v - lo) / (hi - lo || 1) * (H - 60)]); paint(); $('#dstat').textContent = name + ' loaded. Press "Find similar charts".';
  }
  async function findSimilar() {
    shape = toShape(); if (!shape) { $('#dstat').textContent = 'Draw a longer line first (left to right), or pick a classic shape.'; return; }
    let d; try { d = await data('#dstat'); } catch (e) { return; }
    const len = +$('#dlen').value, mode = $('#dmode').value, pool = $('#duni').value === 'fno' ? d.stocks.filter(s => d.fno.has(s.sym)) : d.stocks;
    $('#dstat').textContent = 'Comparing…'; await new Promise(r => setTimeout(r, 20));
    const t0 = performance.now(), res = L.matchShape(pool, shape, { len, mode, top: 24 }); $('#dstat').textContent = `Compared ${pool.length} stocks in ${Math.round(performance.now() - t0)} ms.`;
    const box = $('#dres'); box.hidden = false;
    if (!res.length) { box.innerHTML = '<div class="mut">No stock had enough price history for that window.</div>'; return; }
    box.innerHTML = `<h3 style="margin-top:0">Closest matches</h3><p class="mut sm" style="margin-top:0">Similarity runs from 0 to 100 (100 would be an identical shape). ${mode === 'any' ? 'Each chart shows the best matching stretch in the past year, then the next 20 sessions, so you can see what happened afterwards. Past results do not predict the future.' : 'These charts end on the latest session.'} Click a chart for the full view.</p><div class="ggrid">` +
      res.map(x => {
        const N = x.s.c.length, end = mode === 'any' ? Math.min(N - 1, x.end + 20) : x.end, c = CH.render(x.s, { mini: true, n: len + (mode === 'any' ? Math.min(20, N - 1 - x.end) : 0), end, W: 300, ov: {} });
        return `<div class="gcard" data-sym="${esc(x.sym)}"><div class="gh"><b>${esc(x.sym)}${d.fno.has(x.sym) ? ' <span class="pill">F&amp;O</span>' : ''}</b><span>Similarity <b>${x.sim}</b></span></div>${c.svg}${mode === 'any' ? `<div class="sm mut">Matched ending ${esc(x.s.dates[x.end])} · next 10 sessions <span class="${cl(x.f10)}">${pc(x.f10)}</span>, 20 sessions <span class="${cl(x.f20)}">${pc(x.f20)}</span></div>` : ''}</div>`;
      }).join('') + '</div>';
  }
  function initDraw() {
    $('#dpre').innerHTML = '<span class="mut sm">Classic shapes:</span> ' + Object.keys(L.PRESETS).map(k => `<button class="chip" data-pre="${esc(k)}">${esc(k)}</button>`).join('');
    paint();
    const c = cv();
    c.addEventListener('pointerdown', e => { e.preventDefault(); c.setPointerCapture(e.pointerId); drawing = true; pts = [pos(e)]; paint(); });
    c.addEventListener('pointermove', e => { if (!drawing) return; pts.push(pos(e)); paint(); });
    const end = () => { drawing = false; };
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
    $('#subdraw').addEventListener('click', e => {
      const t = e.target;
      if (t.dataset.pre) preset(t.dataset.pre); else if (t.id === 'dgo') findSimilar(); else if (t.id === 'dclr') { pts = []; paint(); $('#dres').hidden = true; $('#dstat').textContent = ''; }
      else { const g = t.closest('.gcard'); if (g) openChart(g.dataset.sym); }
    });
  }

  /* ===================== Chart analysis ===================== */
  let an = { sym: '', ri: 1 };
  const AN_R = [63, 126, 252];
  async function analyse(sym) {
    let d; try { d = await data('#anstat'); } catch (e) { return; }
    sym = (sym || '').trim().toUpperCase(); const s = d.bySym.get(sym);
    if (!s) { $('#anstat').textContent = sym ? `I do not have "${sym}". Pick one from the list that appears as you type.` : 'Type a symbol first.'; return; }
    $('#anstat').textContent = ''; an.sym = sym; const i = s.c.length - 1, a = L.analyze(s, i);
    const draw = [];
    a.levels.support.slice(0, 2).forEach(l => draw.push({ kind: 'level', p: l.p, color: '#16a34a', label: 'Support ' + l.p.toFixed(0) }));
    a.levels.resistance.slice(0, 2).forEach(l => draw.push({ kind: 'level', p: l.p, color: '#dc2626', label: 'Resistance ' + l.p.toFixed(0) }));
    a.lines.forEach(t => draw.push({ kind: 'line', i1: t.i1, p1: t.p1, i2: t.i2, p2: t.p2, color: t.kind === 'support' ? '#16a34a' : '#dc2626', label: t.kind === 'support' ? 'Rising trendline' : 'Falling trendline' }));
    const W = Math.min(680, Math.max(300, innerWidth - 60)), c = CH.render(s, { n: AN_R[an.ri], ov: { s20: true, s50: true, s200: true }, panel: '', W, draw }), last = s.c[i], prev = s.c[i - 1];
    const tone = { up: 'up', down: 'down', '': '' };
    $('#anout').hidden = false;
    $('#anout').innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:4px"><h3 style="margin:0">${esc(sym)} <span class="${cl(last / prev - 1)}">${num(last)} (${pc(last / prev - 1, 2)})</span></h3><span class="mut sm">${esc(d.sec[sym] || '')} · ${esc(s.dates[i])}</span></div>
      <div class="row" style="gap:6px;margin-bottom:6px">${['3M', '6M', '1Y'].map((l, k) => `<button class="chip ${an.ri === k ? 'on' : ''}" data-anr="${k}">${l}</button>`).join('')}<button class="btn ghost" data-open="${esc(sym)}">Full chart</button></div>
      <div id="ancw">${c.svg}</div><div class="mut sm" style="margin-top:2px">Green = support, red = resistance, SMA 20 (blue), 50 (amber), 200 (red line). Lines are drawn by rules from swing highs and lows.</div>
      <h4 style="margin-top:14px">What the rules see</h4>
      ${a.notes.map(n => `<div class="rule"><div class="rt"><div><span class="pill">${esc(n.tag)}</span> ${esc(n.text)}</div></div></div>`).join('')}
      <div class="mut sm" style="margin-top:8px">This is a description of past prices made by fixed rules, not a forecast. Levels and patterns often fail. Nothing here is a recommendation to buy or sell.</div>`;
  }
  function renderWL() { const w = watch(); $('#anwl').innerHTML = w.length ? '<span class="mut sm">Your watchlist:</span> ' + w.map(s => `<button class="chip" data-an="${esc(s)}">${esc(s)}</button>`).join('') : ''; }
  function initAnalysis() {
    $('#ango').addEventListener('click', () => analyse($('#anq').value));
    $('#anq').addEventListener('keydown', e => { if (e.key === 'Enter') analyse($('#anq').value); });
    $('#lab-an').addEventListener('click', e => {
      const t = e.target;
      if (t.dataset.an) { $('#anq').value = t.dataset.an; analyse(t.dataset.an); }
      else if (t.dataset.anr != null) { an.ri = +t.dataset.anr; analyse(an.sym); }
      else if (t.dataset.open) openChart(t.dataset.open);
    });
  }

  /* ===================== Portfolio mixer ===================== */
  let pf = { syms: [], res: null, pick: 'minvol' };
  const PLANS = [['equal', 'Equal split', 'The same share in every stock.'], ['minvol', 'Smoothest ride', 'The mix that would have swung the least in the past.'], ['sharpe', 'Most return per unit of risk', 'The mix with the best past return for the risk taken. It leans hardest on past luck.'], ['parity', 'Balanced by risk', 'Calmer stocks get more money, wilder ones less.']];
  const PCOL = { equal: '#64748b', minvol: '#2563eb', sharpe: '#16a34a', parity: '#f59e0b' };
  function renderChips() { $('#pfchips').innerHTML = pf.syms.length ? pf.syms.map(s => `<span class="chip">${esc(s)} <b data-pfrm="${esc(s)}" title="Remove">×</b></span>`).join('') : '<span class="mut sm">No stocks chosen yet.</span>'; }
  function addSym(sym) {
    sym = (sym || '').trim().toUpperCase(); if (!sym) return;
    if (!D.bySym.has(sym)) { $('#pfstat').textContent = `I do not have "${sym}".`; return; }
    if (pf.syms.includes(sym)) return; if (pf.syms.length >= 12) { $('#pfstat').textContent = 'You can mix up to 12 stocks.'; return; }
    pf.syms.push(sym); $('#pfstat').textContent = ''; renderChips();
  }
  function linesSVG(series, o) {
    o = o || {}; const W = 680, Ht = 220, L0 = 6, R = 50, T = 8, B = 18; let lo = Infinity, hi = -Infinity;
    for (const s of series) for (const v of s.v) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const n = series[0].v.length, X = i => L0 + i / (n - 1) * (W - L0 - R), Y = v => T + (hi - v) / (hi - lo || 1) * (Ht - T - B);
    let g = ''; for (let t = 0; t <= 4; t++) { const v = lo + (hi - lo) * t / 4; g += `<line x1="${L0}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line)"/><text x="${W - R + 4}" y="${(Y(v) + 4).toFixed(1)}" font-size="10" fill="var(--mute)">${v.toFixed(0)}</text>`; }
    if (o.dates) for (let t = 0; t <= 4; t++) { const i = Math.round((n - 1) * t / 4), d = o.dates[Math.max(0, i - 1)] || ''; g += `<text x="${X(i).toFixed(1)}" y="${Ht - 3}" font-size="10" text-anchor="${t === 0 ? 'start' : t === 4 ? 'end' : 'middle'}" fill="var(--mute)">${d.slice(8)}/${d.slice(5, 7)}/${d.slice(2, 4)}</text>`; }
    for (const s of series) { const step = Math.max(1, Math.floor(n / 500)); let d = ''; for (let i = 0; i < n; i += step) d += (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(s.v[i]).toFixed(1); d += 'L' + X(n - 1).toFixed(1) + ' ' + Y(s.v[n - 1]).toFixed(1); g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="1.7"/>`; }
    return `<svg viewBox="0 0 ${W} ${Ht}" style="width:100%;height:auto;display:block">${g}</svg>`;
  }
  function scatterSVG(res, syms) {
    const W = 680, Ht = 260, L0 = 44, R = 10, T = 10, B = 30, pts = res.cloud.concat(res.vol.map((v, k) => [v, res.mu[k]]));
    let x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0])), y0 = Math.min(...pts.map(p => p[1])), y1 = Math.max(...pts.map(p => p[1]));
    const px = (x1 - x0) * 0.06 || 0.01, py = (y1 - y0) * 0.06 || 0.01; x0 -= px; x1 += px; y0 -= py; y1 += py;
    const X = v => L0 + (v - x0) / (x1 - x0) * (W - L0 - R), Y = v => T + (y1 - v) / (y1 - y0) * (Ht - T - B);
    let g = ''; for (let t = 0; t <= 4; t++) { const v = y0 + (y1 - y0) * t / 4, u = x0 + (x1 - x0) * t / 4; g += `<line x1="${L0}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line)"/><text x="${L0 - 4}" y="${(Y(v) + 4).toFixed(1)}" font-size="10" text-anchor="end" fill="var(--mute)">${(v * 100).toFixed(0)}%</text><text x="${X(u).toFixed(1)}" y="${Ht - 14}" font-size="10" text-anchor="middle" fill="var(--mute)">${(u * 100).toFixed(0)}%</text>`; }
    g += `<text x="${(L0 + W) / 2}" y="${Ht - 2}" font-size="10" text-anchor="middle" fill="var(--mute)">Swings in price (volatility, a year)</text><text x="10" y="${T + 8}" font-size="10" fill="var(--mute)">Past return a year</text>`;
    for (const p of res.cloud) g += `<circle cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="1.6" fill="var(--mute)" opacity=".25"/>`;
    syms.forEach((s, k) => { g += `<circle cx="${X(res.vol[k]).toFixed(1)}" cy="${Y(res.mu[k]).toFixed(1)}" r="4" fill="none" stroke="var(--mute)"/><text x="${(X(res.vol[k]) + 6).toFixed(1)}" y="${(Y(res.mu[k]) + 3).toFixed(1)}" font-size="9" fill="var(--mute)">${esc(s)}</text>`; });
    for (const [k, name] of PLANS) { const st = res.stats[k]; g += `<circle cx="${X(st.vol).toFixed(1)}" cy="${Y(st.ret).toFixed(1)}" r="6" fill="${PCOL[k]}" stroke="#fff" stroke-width="1.5"/>`; }
    return `<svg viewBox="0 0 ${W} ${Ht}" style="width:100%;height:auto;display:block">${g}</svg>`;
  }
  function renderPF() {
    const r = pf.res, syms = r.syms, amt = r.amt, last = syms.map(s => D.bySym.get(s)).map(s => s.c[s.c.length - 1]);
    const cap = Math.round(r.cap * 100);
    const table = `<div class="tablewrap"><table><thead><tr><th style="text-align:left">Mix</th><th>Past return a year</th><th>Swings (volatility)</th><th>Return per unit of risk</th><th>Worst fall</th><th>₹100 became</th>${syms.map(s => `<th>${esc(s)}</th>`).join('')}</tr></thead><tbody>` +
      PLANS.map(([k, name, tip]) => { const st = r.opt.stats[k], w = r.opt.plans[k]; return `<tr style="cursor:pointer" data-pick="${k}" ${pf.pick === k ? 'style="background:var(--hl);cursor:pointer"' : ''}><td style="text-align:left"><span style="color:${PCOL[k]}">●</span> <b>${name}</b><div class="mut sm" style="white-space:normal;min-width:170px">${tip}</div></td><td class="${cl(st.ret)}">${pc(st.ret)}</td><td>${pp(st.vol, 1)}</td><td>${fin(st.sharpe) ? st.sharpe.toFixed(2) : '–'}</td><td class="down">${pp(st.maxDD, 1)}</td><td>₹${(100 * (1 + st.growth)).toFixed(0)}</td>${w.map(x => `<td>${x < 0.0005 ? '<span class="mut">–</span>' : pp(x, 0)}</td>`).join('')}</tr>`; }).join('') + '</tbody></table></div>';
    const w = r.opt.plans[pf.pick], rows = syms.map((s, k) => { const money = amt * w[k], sh = Math.floor(money / last[k]); return { s, w: w[k], money, sh, cost: sh * last[k], p: last[k] }; });
    const used = rows.reduce((a, x) => a + x.cost, 0);
    $('#pfout').innerHTML = `<div class="card"><h3 style="margin-top:0">The four mixes</h3><p class="mut sm" style="margin-top:0">Based on ${r.dates} trading days from ${esc(r.from)} to ${esc(r.to)}. No stock above ${cap}%. Click a row to see its amounts.</p>${table}
      <div class="mut sm" style="margin-top:6px">These figures use the very same past prices the mixes were fitted to, so they flatter the mixes. The mix that looked best in the past is often not the best afterwards, and past averages are a weak guide to future returns. Returns assume daily rebalancing to the same shares, before costs and taxes.</div></div>
      <div class="card"><h3 style="margin-top:0">Amounts for "${PLANS.find(p => p[0] === pf.pick)[1]}" with ${inr(amt)}</h3><div class="tablewrap"><table><thead><tr><th style="text-align:left">Stock</th><th>Share</th><th>Amount</th><th>Latest close</th><th>Whole shares</th><th>Cost</th></tr></thead><tbody>${rows.map(x => `<tr><td style="text-align:left"><b>${esc(x.s)}</b></td><td>${pp(x.w, 1)}</td><td>${inr(x.money)}</td><td>${num(x.p)}</td><td>${x.sh}</td><td>${inr(x.cost)}</td></tr>`).join('')}</tbody></table></div><div class="mut sm" style="margin-top:6px">Left over after buying whole shares: ${inr(amt - used)}. Prices are the latest end-of-day closes, not live quotes.</div></div>
      <div class="card"><h3 style="margin-top:0">Risk and return of the choices</h3><p class="mut sm" style="margin-top:0">Each grey dot is one random mix of your stocks. The hollow circles are the stocks on their own. The coloured dots are the four mixes above.</p>${scatterSVG(r.opt, syms)}<div class="sm">${PLANS.map(([k, n]) => `<span style="margin-right:12px"><span style="color:${PCOL[k]}">●</span> ${n}</span>`).join('')}</div></div>
      <div class="card"><h3 style="margin-top:0">How ₹100 would have grown</h3>${linesSVG(PLANS.map(([k]) => ({ color: PCOL[k], v: r.opt.curves[k] })), { dates: r.dateList })}<div class="sm">${PLANS.map(([k, n]) => `<span style="margin-right:12px"><span style="color:${PCOL[k]}">━</span> ${n}</span>`).join('')}</div></div>`;
  }
  async function runPF() {
    let d; try { d = await data('#pfstat'); } catch (e) { return; }
    if (pf.syms.length < 2) { $('#pfstat').textContent = 'Choose at least 2 stocks.'; return; }
    const st = pf.syms.map(s => d.bySym.get(s)), days = +$('#pfdays').value, { R, dates } = L.returnsMatrix(st, days);
    if (R.length < 60) { $('#pfstat').textContent = `Only ${R.length} days of shared prices. These stocks do not have enough common history.`; return; }
    let cap = Math.min(1, Math.max(0.1, (+$('#pfcap').value || 40) / 100)); if (cap * pf.syms.length < 1) { cap = Math.ceil(100 / pf.syms.length) / 100; $('#pfcap').value = Math.round(cap * 100); }
    const rf = (+$('#pfrf').value || 0) / 100, amt = Math.max(1000, +$('#pfamt').value || 100000);
    $('#pfstat').textContent = 'Working it out…'; await new Promise(r => setTimeout(r, 20));
    const opt = L.optimize(R, { cap, rf }); $('#pfstat').textContent = '';
    pf.res = { syms: pf.syms.slice(), opt, cap, rf, amt, dates: R.length, from: dates[0], to: dates[dates.length - 1], dateList: dates }; renderPF();
  }
  function initPF() {
    renderChips();
    const add = () => { data('#pfstat').then(() => { addSym($('#pfq').value); $('#pfq').value = ''; }).catch(() => {}); };
    $('#pfadd').addEventListener('click', add); $('#pfq').addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    $('#pfwl').addEventListener('click', () => data('#pfstat').then(() => { watch().forEach(addSym); }).catch(() => {}));
    $('#pfclr').addEventListener('click', () => { pf.syms = []; pf.res = null; $('#pfout').innerHTML = ''; renderChips(); });
    $('#pfgo').addEventListener('click', runPF);
    $('#lab-pf').addEventListener('click', e => {
      const t = e.target, tr = t.closest ? t.closest('[data-pick]') : null;
      if (t.dataset.pfrm) { pf.syms = pf.syms.filter(s => s !== t.dataset.pfrm); renderChips(); }
      else if (tr && pf.res) { pf.pick = tr.dataset.pick; renderPF(); }
    });
  }

  /* ===================== wiring ===================== */
  function init() {
    if (!$('#lab')) return;
    initDesc(); initDraw(); initAnalysis(); initPF();
    $('#labnav').addEventListener('click', e => {
      const v = e.target.dataset.lv; if (!v) return;
      document.querySelectorAll('#labnav [data-lv]').forEach(b => b.classList.toggle('on', b === e.target));
      $('#lab-an').hidden = v !== 'an'; $('#lab-pf').hidden = v !== 'pf';
    });
    document.addEventListener('mh:tab', e => { if (e.detail === 'lab') { renderWL(); data('#anstat').catch(() => {}); } });
    document.addEventListener('mh:sub', e => { if (e.detail === 'draw') data('#dstat').catch(() => {}); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
