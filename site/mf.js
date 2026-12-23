/* MarketHunter Mutual Funds tab. Official AMFI NAVs (prepared by the daily build), all analysis computed in your browser. */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const M = window.MFMath, fin = Number.isFinite;
  const COLORS = ['#2563eb', '#f59e0b', '#16a34a', '#9333ea'];
  const MAXSEL = 4;
  let IDX = null, byCode = new Map(), meta = null, loadingIdx = null;
  let sel = [], data = new Map(), charts = {};
  let ui = { range: 60, rollYears: 3, rollThr: 10, calc: 'sip', amount: 10000, dom: 5, step: 0, start: null, end: null, startTouched: false, showAll: false };

  /* ---------- formats ---------- */
  const pc = (v, d = 2) => (v == null || !fin(v) ? '–' : (v > 0 ? '+' : '') + (v * 100).toFixed(d) + '%');
  const pcPlain = (v, d = 1) => (v == null || !fin(v) ? '–' : (v * 100).toFixed(d) + '%');
  const cls = v => (v == null || !fin(v) ? '' : v >= 0 ? 'up' : 'down');
  const inr = v => (v == null || !fin(v) ? '–' : '₹' + Math.round(v).toLocaleString('en-IN'));
  const num = (v, d = 2) => (v == null || !fin(v) ? '–' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dfmt = day => { const p = M.parts(day); return `${p.d} ${MON[p.m - 1]} ${p.y}`; };
  const mfmt = day => { const p = M.parts(day); return `${MON[p.m - 1]} ${String(p.y).slice(2)}`; };
  const shortName = (n, plan) => (n || '').replace(/\s*-?\s*(direct|regular)\s*plan.*$/i, '').replace(/\s*-?\s*(growth|direct|regular).*$/i, '').trim() + ' (' + plan + ')';

  /* ---------- data ---------- */
  function loadIndex() {
    if (IDX) return Promise.resolve();
    if (loadingIdx) return loadingIdx;
    $('#mfstatus').textContent = 'Loading the fund list…';
    loadingIdx = Promise.all([
      fetch('data/mf/index.json').then(r => { if (!r.ok) throw new Error('x'); return r.json(); }),
      fetch('data/mf/meta.json').then(r => r.json()).catch(() => null),
    ]).then(([i, m]) => {
      IDX = i.schemes.map(r => ({ code: r[0], name: r[1], amc: r[2], cat: r[3], plan: r[4], nav: r[5], last: r[6], first: r[7], pts: r[8], hay: (r[1] + ' ' + r[2] + ' ' + r[3]).toLowerCase() }));
      byCode = new Map(IDX.map(x => [x.code, x])); meta = m || { as_of: i.as_of };
      const cats = [...new Set(IDX.map(x => x.cat))].filter(Boolean).sort(), amcs = [...new Set(IDX.map(x => x.amc))].filter(Boolean).sort();
      $('#mfcat').innerHTML = '<option value="">All categories</option>' + cats.map(c => `<option>${esc(c)}</option>`).join('');
      $('#mfamc').innerHTML = '<option value="">All fund houses</option>' + amcs.map(c => `<option>${esc(c)}</option>`).join('');
      $('#mfstatus').textContent = `${IDX.length.toLocaleString('en-IN')} Growth-option schemes · NAVs up to ${meta.as_of}`;
      renderList();
    }).catch(() => {
      loadingIdx = null;
      $('#mfstatus').innerHTML = '<span class="err" style="display:inline-block;margin:0">Mutual fund data is not available yet. It is created by the daily build from AMFI\'s files.</span>';
      throw new Error('nodata');
    });
    return loadingIdx;
  }
  async function getSeries(code) {
    if (data.has(code)) return data.get(code);
    const r = await fetch(`data/mf/${code}.json`); if (!r.ok) throw new Error('fund');
    const s = M.series(await r.json()); s.info = byCode.get(code); data.set(code, s); return s;
  }

  /* ---------- search list ---------- */
  function renderList() {
    if (!IDX) return;
    const q = $('#mfq').value.toLowerCase().trim().split(/\s+/).filter(Boolean), plan = $('#mfplan').value, cat = $('#mfcat').value, amc = $('#mfamc').value;
    const hits = IDX.filter(x => (!plan || x.plan === plan) && (!cat || x.cat === cat) && (!amc || x.amc === amc) && q.every(t => x.hay.includes(t)));
    const shown = hits.slice(0, ui.showAll ? 400 : 25);
    $('#mflist').innerHTML = (q.length || plan || cat || amc ? `<div class="mut sm" style="margin:8px 0 4px">${hits.length.toLocaleString('en-IN')} scheme${hits.length === 1 ? '' : 's'} found${hits.length > shown.length ? ', showing ' + shown.length : ''}. Click one to add it (up to ${MAXSEL} to compare).</div>` : '<div class="mut sm" style="margin:8px 0 4px">Type a name, or choose a category or fund house. Click a fund to analyse it.</div>')
      + (q.length || plan || cat || amc ? shown.map(x => `<div class="mfitem${sel.includes(x.code) ? ' on' : ''}" data-add="${x.code}"><div><b>${esc(x.name)}</b><div class="mut sm">${esc(x.amc)} · ${esc(x.cat)}</div></div><div class="sm" style="text-align:right;white-space:nowrap">₹${num(x.nav, 4)}<div class="mut">${esc(x.last)}</div></div></div>`).join('') : '')
      + (hits.length > shown.length && !ui.showAll ? '<button class="btn" id="mfmore">Show more</button>' : '');
  }

  /* ---------- selection ---------- */
  async function addFund(code) {
    if (sel.includes(code)) { removeFund(code); return; }
    if (sel.length >= MAXSEL) { $('#mfstatus').textContent = `You can compare up to ${MAXSEL} funds. Remove one first.`; return; }
    sel.push(code); syncHash(); renderSel(); renderList();
    try { await getSeries(code); } catch (e) { sel = sel.filter(c => c !== code); $('#mfstatus').textContent = 'Could not load that fund.'; renderSel(); return; }
    ui.startTouched = false; renderAll();
  }
  function removeFund(code) { sel = sel.filter(c => c !== code); ui.startTouched = false; syncHash(); renderSel(); renderList(); renderAll(); }
  function syncHash() { try { history.replaceState(null, '', sel.length ? '#mf=' + sel.join(',') : location.pathname + location.search); } catch (e) {} }
  function renderSel() {
    $('#mfsel').hidden = !sel.length;
    $('#mfchips').innerHTML = sel.map((c, i) => `<span class="chip" style="border-color:${COLORS[i]}"><span style="color:${COLORS[i]}">●</span> ${esc(shortName(byCode.get(c).name, byCode.get(c).plan))} <b data-rm="${c}" title="Remove">×</b></span>`).join('');
  }

  /* ---------- charts ---------- */
  function lineSVG(o) {
    const W = o.W || 680, H = o.H || 250, L = 8, R = 62, T = 8, B = 20;
    let x0 = Infinity, x1 = -Infinity, y0 = o.zero ? 0 : Infinity, y1 = o.zero ? 0 : -Infinity;
    for (const s of o.series) for (const p of s.pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    if (!fin(x0) || x1 <= x0) return { svg: '<div class="mut sm">Not enough data for a chart.</div>', meta: null };
    if (y1 === y0) { y1 += 1; y0 -= 1; }
    const pad = (y1 - y0) * 0.06; y0 -= pad; y1 += pad;
    const X = x => L + (x - x0) / (x1 - x0) * (W - L - R), Y = y => T + (y1 - y) / (y1 - y0) * (H - T - B);
    let g = '';
    for (let t = 0; t <= 4; t++) { const v = y0 + (y1 - y0) * t / 4, y = Y(v); g += `<line x1="${L}" x2="${W - R}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--line)"/><text x="${W - R + 4}" y="${(y + 4).toFixed(1)}" font-size="10" fill="var(--mute)">${esc(o.yfmt ? o.yfmt(v) : num(v, 0))}</text>`; }
    if (o.zero) g += `<line x1="${L}" x2="${W - R}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" stroke="var(--mute)"/>`;
    for (let t = 0; t <= 5; t++) { const d = Math.round(x0 + (x1 - x0) * t / 5); g += `<text x="${X(d).toFixed(1)}" y="${H - 4}" font-size="10" text-anchor="${t === 0 ? 'start' : t === 5 ? 'end' : 'middle'}" fill="var(--mute)">${mfmt(d)}</text>`; }
    for (const s of o.series) {
      const step = Math.max(1, Math.floor(s.pts.length / 900)); let d = '';
      for (let i = 0; i < s.pts.length; i += step) d += (d ? 'L' : 'M') + X(s.pts[i][0]).toFixed(1) + ' ' + Y(s.pts[i][1]).toFixed(1);
      const last = s.pts[s.pts.length - 1]; if (last) d += 'L' + X(last[0]).toFixed(1) + ' ' + Y(last[1]).toFixed(1);
      g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.w || 1.7}"${s.dash ? ' stroke-dasharray="5 4"' : ''}/>`;
    }
    g += `<line class="mfx" y1="${T}" y2="${H - B}" stroke="var(--mute)" stroke-dasharray="2 3" visibility="hidden"/>`;
    return { svg: `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${g}</svg>`, meta: { x0, x1, W, L, R, series: o.series, rfmt: o.rfmt || (v => num(v)) } };
  }
  function putChart(id, o, title, note) {
    const c = lineSVG(o); charts[id] = c.meta;
    const legend = o.series.length > 1 || o.legend ? '<div class="sm" style="margin:4px 0">' + o.series.map(s => `<span style="margin-right:12px;white-space:nowrap"><span style="color:${s.color}">${s.dash ? '┅' : '━'}</span> ${esc(s.name)}</span>`).join('') + '</div>' : '';
    $('#' + id).innerHTML = `${title ? `<h4>${title}</h4>` : ''}${legend}<div class="sm mfro" style="min-height:18px"></div><div class="mfchart" data-chart="${id}">${c.svg}</div>${note ? `<div class="mut sm">${note}</div>` : ''}`;
  }
  function hover(e) {
    const el = e.target.closest ? e.target.closest('.mfchart') : null; if (!el) return;
    const m = charts[el.dataset.chart]; if (!m) return;
    const svg = el.querySelector('svg'), rect = svg.getBoundingClientRect();
    const px = (e.clientX - rect.left) * m.W / rect.width, day = m.x0 + (px - m.L) / (m.W - m.L - m.R) * (m.x1 - m.x0);
    if (day < m.x0 - 1 || day > m.x1 + 1) return;
    const ln = svg.querySelector('.mfx'), X = m.L + (Math.min(Math.max(day, m.x0), m.x1) - m.x0) / (m.x1 - m.x0) * (m.W - m.L - m.R);
    ln.setAttribute('x1', X); ln.setAttribute('x2', X); ln.setAttribute('visibility', 'visible');
    const parts = m.series.map(s => {
      let lo = 0, hi = s.pts.length - 1, r = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (s.pts[mid][0] <= day) { r = mid; lo = mid + 1; } else hi = mid - 1; }
      return r < 0 ? '' : `<span style="color:${s.color}">●</span> ${m.series.length > 1 ? esc(s.short || s.name) + ' ' : ''}<b>${m.rfmt(s.pts[r][1])}</b>`;
    }).filter(Boolean);
    el.parentElement.querySelector('.mfro').innerHTML = `${dfmt(Math.round(day))} · ` + parts.join(' &nbsp; ');
  }

  /* ---------- rendering ---------- */
  const funds = () => sel.map(c => data.get(c)).filter(Boolean);
  function renderAll() {
    const fs = funds(); $('#mfout').hidden = !fs.length; if (!fs.length) return;
    const lastDay = Math.max(...fs.map(s => s.d[s.d.length - 1])), firstCommon = Math.max(...fs.map(s => s.d[0]));
    // calculator dates
    if (!ui.startTouched || ui.start == null) { ui.end = lastDay; ui.start = Math.max(firstCommon, M.addMonths(lastDay, -60)); }
    ui.start = Math.max(ui.start, firstCommon); ui.end = Math.min(ui.end, lastDay);
    renderNav(fs, lastDay, firstCommon); renderReturns(fs); renderRisk(fs); renderRolling(fs); renderCalc(fs, firstCommon, lastDay);
  }
  const colorOf = s => COLORS[sel.indexOf(s.code)];

  function renderNav(fs, lastDay, firstCommon) {
    const from = ui.range ? Math.max(firstCommon, M.addMonths(lastDay, -ui.range)) : firstCommon;
    const rebase = fs.length > 1;
    const series = fs.map(s => {
      const i0 = M.idxOnOrAfter(s, from), base = s.n[i0], pts = [];
      for (let i = i0; i < s.d.length; i++) pts.push([s.d[i], rebase ? s.n[i] / base * 100 : s.n[i]]);
      return { name: shortName(s.info.name, s.info.plan), short: s.info.name.split(/\s+/).slice(0, 2).join(' '), color: colorOf(s), pts };
    });
    const btn = (m, l) => `<button class="chip ${ui.range === m ? 'sel' : ''}" data-range="${m}">${l}</button>`;
    $('#mfnav').innerHTML = `<div class="row" style="justify-content:space-between"><h3 style="margin:0">NAV history</h3><div class="row" style="margin:0;gap:6px">${btn(12, '1Y')}${btn(36, '3Y')}${btn(60, '5Y')}${btn(120, '10Y')}${btn(0, 'Max')}</div></div><div id="mfnavc"></div>`;
    putChart('mfnavc', { series, rfmt: v => (rebase ? '₹' + num(v, 1) : '₹' + num(v, 4)), yfmt: v => num(v, v > 100 ? 0 : 1) }, '',
      rebase ? `Each fund is set to 100 on ${dfmt(from)}${from > M.addMonths(lastDay, -(ui.range || 9999)) ? ' (the day the youngest selected fund started)' : ''}, so lines show growth of the same amount. Hover to read values.` : 'NAV per unit, as published by the fund house through AMFI.');
  }

  function renderReturns(fs) {
    const cols = [['1M', '1 month'], ['3M', '3 months'], ['6M', '6 months'], ['1Y', '1 year'], ['3Y', '3 years*'], ['5Y', '5 years*'], ['10Y', '10 years*']];
    $('#mfret').innerHTML = `<h3 style="margin-top:0">Returns</h3><div class="tablewrap"><table><thead><tr><th style="text-align:left">Fund</th><th>NAV</th>${cols.map(c => `<th>${c[1]}</th>`).join('')}<th>Since start*</th></tr></thead><tbody>` +
      fs.map(s => { const r = M.periodReturns(s), e = s.d.length - 1; return `<tr><td style="text-align:left"><span style="color:${colorOf(s)}">●</span> <b>${esc(shortName(s.info.name, s.info.plan))}</b><div class="mut sm">${esc(s.info.cat)}</div></td><td>₹${num(s.n[e], 4)}<div class="mut sm">${dfmt(s.d[e])}</div></td>${cols.map(c => `<td class="${cls(r[c[0]])}">${pc(r[c[0]])}</td>`).join('')}<td class="${cls(r.since)}">${pc(r.since)}<div class="mut sm">since ${dfmt(s.d[0])}${r.sinceIsCagr ? '' : ' (not yearly)'}</div></td></tr>`; }).join('') +
      '</tbody></table></div><div class="mut sm" style="margin-top:6px">* Returns for 1 year and longer are yearly figures (CAGR), the steady yearly rate that gives the same result. Shorter periods are plain returns. A dash means the fund is younger than that period. Based on NAV, which already has the fund\'s running costs taken out. Growth option only.</div>';
  }

  function renderRisk(fs) {
    const rows = fs.map(s => {
      const dd = M.maxDrawdown(s), e = s.d.length - 1, b1 = M.bestWorst(s, 1), b12 = M.bestWorst(s, 12);
      return `<tr><td style="text-align:left"><span style="color:${colorOf(s)}">●</span> <b>${esc(shortName(s.info.name, s.info.plan))}</b></td>
        <td>${pcPlain(M.volatility(s, 12))}</td><td>${pcPlain(M.volatility(s, 36))}</td><td>${pcPlain(M.volatility(s, 60))}</td>
        <td class="down">${dd ? pcPlain(dd.dd) : '–'}<div class="mut sm">${dd && dd.dd < 0 ? dfmt(dd.peak) + ' to ' + dfmt(dd.trough) + (dd.recovered ? ', regained ' + dfmt(dd.recovered) : ', not yet regained') : ''}</div></td>
        <td class="${cls(M.currentDrawdown(s))}">${pcPlain(M.currentDrawdown(s))}<div class="mut sm">below its highest NAV</div></td>
        <td>${b1.best ? `<span class="up">${pc(b1.best.v)}</span><div class="mut sm">${dfmt(b1.best.from)} to ${dfmt(b1.best.to)}</div>` : '–'}</td><td>${b1.worst ? `<span class="down">${pc(b1.worst.v)}</span><div class="mut sm">${dfmt(b1.worst.from)} to ${dfmt(b1.worst.to)}</div>` : '–'}</td>
        <td>${b12.best ? `<span class="up">${pc(b12.best.v)}</span><div class="mut sm">${dfmt(b12.best.from)} to ${dfmt(b12.best.to)}</div>` : '–'}</td><td>${b12.worst ? `<span class="down">${pc(b12.worst.v)}</span><div class="mut sm">${dfmt(b12.worst.from)} to ${dfmt(b12.worst.to)}</div>` : '–'}</td></tr>`;
    }).join('');
    $('#mfrisk').innerHTML = `<h3 style="margin-top:0">Ups and downs</h3><div class="tablewrap"><table><thead><tr><th style="text-align:left">Fund</th><th>Volatility 1Y</th><th>3Y</th><th>5Y</th><th>Biggest fall from a peak</th><th>Now</th><th>Best 1 month</th><th>Worst 1 month</th><th>Best 1 year</th><th>Worst 1 year</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="mut sm" style="margin-top:6px">Volatility is how much the NAV swings: the spread of daily changes scaled to a year. A higher number means a bumpier ride. "Biggest fall" is the largest drop from a high to a later low. Best and worst periods are plain (not yearly) returns over that length of time, and show what has happened, not what will.</div>`;
  }

  function renderRolling(fs) {
    const yrs = [1, 3, 5, 7, 10], thr = ui.rollThr / 100;
    const rolls = fs.map(s => M.rolling(s, ui.rollYears)), stats = rolls.map(r => M.rollingStats(r, thr));
    $('#mfroll').innerHTML = `<div class="row" style="justify-content:space-between"><h3 style="margin:0">Rolling returns</h3><div class="row" style="margin:0;gap:6px">${yrs.map(y => `<button class="chip ${ui.rollYears === y ? 'sel' : ''}" data-roll="${y}">${y}Y</button>`).join('')}</div></div>
      <p class="sm mut" style="margin:6px 0">Take every possible ${ui.rollYears}-year period, and for each one work out the yearly return (CAGR). This shows the range of results an investor could have had, depending only on when they started.</p><div id="mfrollc"></div>
      <label class="sm" style="display:inline-flex;gap:6px;align-items:center;margin:8px 0">How often was the return at least <input id="mfthr" type="number" step="1" value="${ui.rollThr}" style="width:64px"> % a year?</label>
      <div class="tablewrap"><table><thead><tr><th style="text-align:left">Fund</th><th>Periods</th><th>Lowest</th><th>25th %ile</th><th>Median</th><th>75th %ile</th><th>Highest</th><th>Below 0%</th><th>At least ${ui.rollThr}%</th><th>Best period</th><th>Worst period</th></tr></thead><tbody>${fs.map((s, i) => { const t = stats[i]; return t ? `<tr><td style="text-align:left"><span style="color:${colorOf(s)}">●</span> <b>${esc(shortName(s.info.name, s.info.plan))}</b></td><td>${t.n.toLocaleString('en-IN')}</td><td class="${cls(t.min)}">${pc(t.min, 1)}</td><td class="${cls(t.p25)}">${pc(t.p25, 1)}</td><td class="${cls(t.median)}">${pc(t.median, 1)}</td><td class="${cls(t.p75)}">${pc(t.p75, 1)}</td><td class="${cls(t.max)}">${pc(t.max, 1)}</td><td>${pcPlain(t.pctNegative, 0)}</td><td>${pcPlain(t.pctAbove, 0)}</td><td class="up">${pc(t.best.v, 1)}<div class="mut sm">${dfmt(t.best.from)} to ${dfmt(t.best.d)}</div></td><td class="down">${pc(t.worst.v, 1)}<div class="mut sm">${dfmt(t.worst.from)} to ${dfmt(t.worst.d)}</div></td></tr>` : `<tr><td style="text-align:left"><b>${esc(shortName(s.info.name, s.info.plan))}</b></td><td colspan="10" class="mut" style="text-align:left">Not enough history for ${ui.rollYears}-year periods yet.</td></tr>`; }).join('')}</tbody></table></div>`;
    const series = fs.map((s, i) => ({ name: shortName(s.info.name, s.info.plan), short: s.info.name.split(/\s+/).slice(0, 2).join(' '), color: colorOf(s), pts: rolls[i].map(x => [x.d, x.v * 100]) })).filter(s => s.pts.length);
    if (series.length) putChart('mfrollc', { series, zero: true, rfmt: v => v.toFixed(1) + '%', yfmt: v => v.toFixed(0) + '%' }, '', `Each point is the yearly return of the ${ui.rollYears} years ending on that date.`);
    else $('#mfrollc').innerHTML = `<div class="mut sm">The selected fund${fs.length > 1 ? 's are' : ' is'} younger than ${ui.rollYears} years.</div>`;
  }

  const dateVal = d => M.iso(d);
  function renderCalc(fs, firstCommon, lastDay) {
    const isSip = ui.calc === 'sip', res = fs.map(s => isSip ? M.sip(s, { amount: ui.amount, dom: ui.dom, startDay: ui.start, endDay: ui.end, stepUp: ui.step / 100 }) : M.lumpsum(s, { amount: ui.amount, startDay: ui.start, endDay: ui.end }));
    const tab = (k, l) => `<button class="chip ${ui.calc === k ? 'sel' : ''}" data-calc="${k}">${l}</button>`;
    $('#mfcalc').innerHTML = `<div class="row" style="justify-content:space-between"><h3 style="margin:0">What if I had invested?</h3><div class="row" style="margin:0;gap:6px">${tab('sip', 'Monthly SIP')}${tab('lump', 'One-time (lumpsum)')}</div></div>
      <p class="sm mut" style="margin:6px 0">Uses the fund's real NAVs. ${isSip ? 'A SIP unit purchase is made on the chosen day of each month, at the first NAV on or after that day.' : 'Units are bought at the first NAV on or after the start date and valued at the last NAV on or before the end date.'}</p>
      <div class="grid2">
        <label class="sm">${isSip ? 'Monthly amount (₹)' : 'Amount (₹)'}<input id="mfamt" type="number" min="100" step="500" value="${ui.amount}"></label>
        ${isSip ? `<label class="sm">SIP day of month<select id="mfdom">${Array.from({ length: 28 }, (_, i) => `<option ${ui.dom === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label><label class="sm">Yearly step-up (%)<input id="mfstep" type="number" min="0" max="50" step="1" value="${ui.step}"></label>` : ''}
        <label class="sm">From<input id="mfstart" type="date" value="${dateVal(ui.start)}" min="${dateVal(firstCommon)}" max="${dateVal(lastDay)}"></label>
        <label class="sm">To<input id="mfend" type="date" value="${dateVal(ui.end)}" min="${dateVal(firstCommon)}" max="${dateVal(lastDay)}"></label>
      </div>
      <div class="tablewrap"><table><thead><tr><th style="text-align:left">Fund</th><th>You put in</th><th>Worth on ${dfmt(ui.end)}</th><th>Gain</th><th>${isSip ? 'Yearly return (XIRR)' : 'Yearly return (CAGR)'}</th>${isSip ? '<th>Instalments</th>' : '<th>Total return</th>'}</tr></thead><tbody>${fs.map((s, i) => { const r = res[i]; return r ? `<tr><td style="text-align:left"><span style="color:${colorOf(s)}">●</span> <b>${esc(shortName(s.info.name, s.info.plan))}</b></td><td>${inr(r.invested)}</td><td>${inr(r.value)}</td><td class="${cls(r.gain)}">${inr(r.gain)}</td><td class="${cls(isSip ? r.xirr : r.cagr)}">${pc(isSip ? r.xirr : r.cagr)}</td><td>${isSip ? r.count : pc(r.abs)}</td></tr>` : `<tr><td style="text-align:left"><b>${esc(shortName(s.info.name, s.info.plan))}</b></td><td colspan="5" class="mut" style="text-align:left">No NAVs in this date range.</td></tr>`; }).join('')}</tbody></table></div>
      <div id="mfcalcc" style="margin-top:8px"></div>
      <div class="mut sm">XIRR is the yearly return that accounts for the date of every instalment. The result shows what the past NAVs would have given. It is not a forecast and ignores exit loads and taxes.</div>`;
    if (isSip && res.some(Boolean)) {
      const series = []; fs.forEach((s, i) => { const r = res[i]; if (!r) return; series.push({ name: 'Worth: ' + shortName(s.info.name, s.info.plan), short: s.info.name.split(/\s+/).slice(0, 2).join(' '), color: colorOf(s), pts: r.line.map(p => [p.d, p.value]) }); if (i === 0) series.push({ name: 'Money put in', short: 'In', color: '#94a3b8', dash: true, w: 1.4, pts: r.line.map(p => [p.d, p.invested]) }); });
      putChart('mfcalcc', { series, rfmt: v => inr(v), yfmt: v => (v >= 1e7 ? (v / 1e7).toFixed(1) + ' cr' : v >= 1e5 ? (v / 1e5).toFixed(1) + ' L' : Math.round(v)) }, '', '');
    }
  }

  function renderExpense() {
    const e = ui.exp, a = M.projectSip(e.sip, e.years, e.ret / 100 - e.low / 100), b = M.projectSip(e.sip, e.years, e.ret / 100 - e.high / 100), inv = e.sip * e.years * 12;
    $('#mfexp').innerHTML = `<h3 style="margin-top:0">Why a small yearly cost matters (illustration)</h3>
      <p class="sm mut" style="margin:0 0 8px">This is a "what if" with numbers you choose, not a forecast and not data about a fund. The NAVs above already have each fund's costs taken out. A Regular plan costs more each year than the Direct plan of the same fund because of the distributor's commission. Look up a scheme's actual expense ratio (TER) in its factsheet or on AMFI's TER page.</p>
      <div class="grid2">
        <label class="sm">Monthly SIP (₹)<input data-exp="sip" type="number" min="100" step="500" value="${e.sip}"></label>
        <label class="sm">Years<input data-exp="years" type="number" min="1" max="40" value="${e.years}"></label>
        <label class="sm">Yearly return before costs (%)<input data-exp="ret" type="number" step="0.5" value="${e.ret}"></label>
        <label class="sm">Lower cost plan: yearly cost (%)<input data-exp="low" type="number" min="0" max="5" step="0.05" value="${e.low}"></label>
        <label class="sm">Higher cost plan: yearly cost (%)<input data-exp="high" type="number" min="0" max="5" step="0.05" value="${e.high}"></label>
      </div>
      <div class="statgrid"><div class="stat"><div class="mut sm">You put in</div><div class="sv">${inr(inv)}</div></div><div class="stat"><div class="mut sm">Lower cost plan</div><div class="sv">${inr(a)}</div></div><div class="stat"><div class="mut sm">Higher cost plan</div><div class="sv">${inr(b)}</div></div><div class="stat"><div class="mut sm">Difference</div><div class="sv down">${inr(a - b)}</div></div></div>`;
  }

  window.MFFresh = function () {
    fetch('data/mf/meta.json').then(r => r.json()).then(m => {
      const el = document.getElementById('freshmf'); if (!el || !m.as_of) return;
      const days = Math.floor((Date.now() - new Date(m.as_of + 'T00:00:00+05:30').getTime()) / 864e5);
      el.innerHTML = `${m.as_of} (${days <= 0 ? 'today' : days + ' day' + (days === 1 ? '' : 's') + ' ago'}) · ${Number(m.schemes).toLocaleString('en-IN')} schemes` + (days > 5 ? ' <span class="old">⚠ may be out of date</span>' : '');
    }).catch(() => {});
  };

  /* ---------- init ---------- */
  function init() {
    if (!$('#mf')) return;
    window.MFFresh();
    ui.exp = { sip: 10000, years: 20, ret: 12, low: 0.5, high: 1.5 };
    renderExpense();
    let t = null; const deb = f => { clearTimeout(t); t = setTimeout(f, 120); };
    $('#mfq').addEventListener('input', () => { ui.showAll = false; deb(renderList); });
    ['#mfplan', '#mfcat', '#mfamc'].forEach(s => $(s).addEventListener('change', () => { ui.showAll = false; renderList(); }));
    $('#mflist').addEventListener('click', e => { if (e.target.id === 'mfmore') { ui.showAll = true; renderList(); return; } const it = e.target.closest('[data-add]'); if (it) addFund(+it.dataset.add); });
    $('#mfchips').addEventListener('click', e => { if (e.target.dataset.rm) removeFund(+e.target.dataset.rm); });
    $('#mfclear').addEventListener('click', () => { sel = []; syncHash(); renderSel(); renderList(); renderAll(); });
    $('#mfout').addEventListener('click', e => {
      const t = e.target;
      if (t.dataset.range != null) { ui.range = +t.dataset.range; renderAll(); }
      else if (t.dataset.roll) { ui.rollYears = +t.dataset.roll; renderAll(); }
      else if (t.dataset.calc) { ui.calc = t.dataset.calc; renderAll(); }
    });
    $('#mfout').addEventListener('change', e => {
      const t = e.target;
      if (t.id === 'mfamt') ui.amount = Math.max(100, +t.value || 10000);
      else if (t.id === 'mfdom') ui.dom = +t.value;
      else if (t.id === 'mfstep') ui.step = Math.max(0, Math.min(50, +t.value || 0));
      else if (t.id === 'mfstart') { ui.start = M.fromIso(t.value); ui.startTouched = true; }
      else if (t.id === 'mfend') { ui.end = M.fromIso(t.value); ui.startTouched = true; }
      else if (t.id === 'mfthr') ui.rollThr = +t.value || 0;
      else if (t.dataset.exp) { ui.exp[t.dataset.exp] = +t.value; renderExpense(); return; }
      else return;
      if (ui.end <= ui.start) { $('#mfstatus').textContent = 'The end date must be after the start date.'; }
      renderAll();
    });
    $('#mfexp').addEventListener('change', e => { const k = e.target.dataset.exp; if (k) { ui.exp[k] = Math.max(0, +e.target.value || 0); renderExpense(); } });
    document.addEventListener('mousemove', hover);
    document.addEventListener('touchmove', e => { if (e.touches[0]) hover({ target: e.target, clientX: e.touches[0].clientX }); }, { passive: true });
    document.querySelector('#nav').addEventListener('click', e => { if (e.target.dataset.t === 'mf') loadIndex().catch(() => {}); });
    const m = location.hash.match(/^#mf=([\d,]+)/);
    if (m) { window.showTab('mf'); loadIndex().then(async () => { for (const c of m[1].split(',').map(Number).slice(0, MAXSEL)) if (byCode.has(c)) { sel.push(c); } renderSel(); renderList(); await Promise.all(sel.map(getSeries)).catch(() => {}); sel = sel.filter(c => data.has(c)); renderSel(); renderAll(); }).catch(() => {}); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
