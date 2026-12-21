/* MarketHunter Scanner tab: UI around scanner-engine.js */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n, d = 2) => (n == null || !isFinite(n) ? '–' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: d }));
  const E = window.MHScan;
  let H = null, stocks = [], fno = new Set(), loading = null, rows = [], sort = { k: 'chg', dir: -1 }, lastQ = '';

  function ensureData() {
    if (H) return Promise.resolve();
    if (loading) return loading;
    $('#sstatus').textContent = 'Loading price history…';
    loading = Promise.all([
      fetch('data/history.json').then(r => { if (!r.ok) throw new Error('history'); return r.json(); }),
      fetch('data/screener.json').then(r => r.json()).catch(() => []),
    ]).then(([h, scr]) => {
      H = h; stocks = E.prepare(h); fno = new Set((scr || []).map(x => x.sym));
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

  function setError(msg, pos, q) {
    const el = $('#serr');
    if (!msg) { el.hidden = true; return; }
    let html = esc(msg);
    if (pos != null && pos >= 0 && q) html += `<div class="mono">${esc(q.slice(Math.max(0, pos - 30), pos + 30))}<br>${' '.repeat(Math.min(30, pos))}^</div>`;
    el.innerHTML = html; el.hidden = false;
  }

  async function run() {
    const q = $('#sq').value.trim(); lastQ = q;
    try { await ensureData(); } catch (e) { return; }
    let compiled;
    try { compiled = E.compile(q); } catch (e) { setError(e.message, e.pos, q); rows = []; renderRows(); return; }
    setError(null);
    const back = +$('#sday').value || 0, onlyFno = $('#suni').value === 'fno';
    const t0 = performance.now();
    const pool = onlyFno ? stocks.filter(s => fno.has(s.sym)) : stocks;
    let hits;
    try { hits = E.scan(compiled, pool, stocks[0].c.length - 1 - back); } catch (e) { setError(e.message, e.pos, q); return; }
    const i = stocks[0].c.length - 1 - back;
    rows = hits.map(s => {
      const c = s.c[i], p = s.c[i - 1], v = s.v[i];
      return { sym: s.sym, close: c, chg: isFinite(p) && p ? (c / p - 1) * 100 : NaN, vol: v, val: isFinite(v) ? c * v / 1e7 : NaN, fno: fno.has(s.sym), s, i };
    });
    $('#sstatus').textContent = `${rows.length} of ${pool.length} stocks match · ${Math.round(performance.now() - t0)} ms · session ${H.dates[i]}`;
    renderRows();
  }

  const COLS = [['sym', 'Stock', 0], ['close', 'Close', 1], ['chg', 'Change %', 1], ['vol', 'Volume', 1], ['val', 'Value ₹ cr', 1], ['fno', 'F&O', 1]];
  function renderRows() {
    const k = sort.k, d = sort.dir;
    const r = rows.slice().sort((a, b) => {
      const x = a[k], y = b[k];
      if (typeof x === 'string') return d * x.localeCompare(y);
      return d * ((isFinite(x) ? x : -Infinity) - (isFinite(y) ? y : -Infinity));
    });
    const head = '<thead><tr><th>#</th>' + COLS.map(c => `<th data-k="${c[0]}" style="text-align:${c[2] ? 'right' : 'left'}">${c[1]}${sort.k === c[0] ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('') + '</tr></thead>';
    const body = r.length ? r.map((x, n) => `<tr data-sym="${esc(x.sym)}"><td>${n + 1}</td><td style="text-align:left"><b>${esc(x.sym)}</b></td><td>${fmt(x.close)}</td><td class="${x.chg >= 0 ? 'up' : 'down'}">${isFinite(x.chg) ? (x.chg > 0 ? '+' : '') + x.chg.toFixed(2) : '–'}</td><td>${fmt(x.vol, 0)}</td><td>${fmt(x.val)}</td><td>${x.fno ? '✓' : ''}</td></tr>`).join('')
      : `<tr><td colspan="7" class="mut" style="text-align:center;padding:18px;white-space:normal">${lastQ ? 'No stock matches this scan.' : 'Pick an example above or type your own scan, then press Run.'}</td></tr>`;
    $('#tScan').innerHTML = head + '<tbody>' + body + '</tbody>';
  }

  /* ---------- chart dialog ---------- */
  function chart(row) {
    const s = row.s, end = row.i, W = 640, Hh = 330, n = Math.min(120, end + 1), st = end - n + 1;
    const sma20 = E.sma(s.c, 20), sma50 = E.sma(s.c, 50);
    let hi = -Infinity, lo = Infinity, vmax = 0;
    for (let i = st; i <= end; i++) { if (isFinite(s.h[i])) hi = Math.max(hi, s.h[i]); if (isFinite(s.l[i])) lo = Math.min(lo, s.l[i]); if (isFinite(s.v[i])) vmax = Math.max(vmax, s.v[i]); }
    const pad = (hi - lo) * 0.04 || 1; hi += pad; lo -= pad;
    const px = i => 8 + (i - st + 0.5) * ((W - 70) / n), py = v => 8 + (hi - v) / (hi - lo) * 230, bw = Math.max(1.5, (W - 70) / n * 0.65);
    let g = '';
    for (let t = 0; t <= 4; t++) { const v = lo + (hi - lo) * t / 4, y = py(v); g += `<line x1="8" x2="${W - 62}" y1="${y}" y2="${y}" stroke="var(--line)"/><text x="${W - 58}" y="${y + 4}" font-size="10" fill="var(--mute)">${fmt(v, 1)}</text>`; }
    for (let i = st; i <= end; i++) {
      if (!isFinite(s.c[i])) continue;
      const up = s.c[i] >= s.o[i], col = up ? 'var(--up)' : 'var(--down)', x = px(i);
      g += `<line x1="${x}" x2="${x}" y1="${py(s.h[i])}" y2="${py(s.l[i])}" stroke="${col}"/><rect x="${x - bw / 2}" y="${Math.min(py(s.o[i]), py(s.c[i]))}" width="${bw}" height="${Math.max(1, Math.abs(py(s.o[i]) - py(s.c[i])))}" fill="${col}"/>`;
      if (vmax && isFinite(s.v[i])) { const h = s.v[i] / vmax * 60; g += `<rect x="${x - bw / 2}" y="${Hh - 8 - h}" width="${bw}" height="${h}" fill="${col}" opacity=".45"/>`; }
    }
    const line = (arr, col) => { let d = ''; for (let i = st; i <= end; i++) if (isFinite(arr[i])) d += (d ? 'L' : 'M') + px(i).toFixed(1) + ' ' + py(arr[i]).toFixed(1); return d ? `<path d="${d}" fill="none" stroke="${col}" stroke-width="1.4"/>` : ''; };
    g += line(sma20, '#2563eb') + line(sma50, '#f59e0b');
    $('#schartBody').innerHTML = `<h3 style="margin:0 0 4px">${esc(row.sym)} <span class="mut sm">${H.dates[end]} · close ${fmt(row.close)}</span></h3>
      <svg viewBox="0 0 ${W} ${Hh}" style="width:100%;height:auto">${g}</svg>
      <div class="mut sm"><span style="color:#2563eb">━</span> 20-day average &nbsp; <span style="color:#f59e0b">━</span> 50-day average · last ${n} sessions · prices are not adjusted for splits or bonus issues</div>`;
    $('#schart').showModal();
  }

  /* ---------- saved scans, share, csv ---------- */
  const getSaved = () => { try { return JSON.parse(localStorage.getItem('mh.scans') || '[]'); } catch (e) { return []; } };
  const putSaved = a => { try { localStorage.setItem('mh.scans', JSON.stringify(a)); } catch (e) {} };
  function renderSaved() {
    const a = getSaved();
    $('#ssaved').innerHTML = a.length ? '<span class="mut sm">Your scans:</span> ' + a.map((x, i) => `<span class="chip" data-load="${i}">${esc(x.name)} <b data-del="${i}" title="Delete">×</b></span>`).join('') : '';
  }
  function share() {
    const q = $('#sq').value.trim(); if (!q) return;
    const h = '#q=' + btoa(unescape(encodeURIComponent(q)));
    history.replaceState(null, '', h);
    const url = location.href;
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => { $('#sstatus').textContent = 'Link copied.'; }, () => { prompt('Copy this link:', url); });
  }
  function csv() {
    if (!rows.length) return;
    const lines = ['Stock,Close,Change %,Volume,Value Rs crore,F&O'].concat(rows.map(x => [x.sym, x.close, isFinite(x.chg) ? x.chg.toFixed(2) : '', x.vol, isFinite(x.val) ? x.val.toFixed(2) : '', x.fno ? 'Y' : ''].join(',')));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = 'markethunter-scan.csv'; a.click();
  }

  function init() {
    if (!$('#scanner')) return;
    $('#sex').innerHTML = E.EXAMPLES.map((e, i) => `<button class="chip" data-ex="${i}">${esc(e[0])}</button>`).join('');
    $('#sex').addEventListener('click', e => { const i = e.target.dataset.ex; if (i != null) { $('#sq').value = E.EXAMPLES[i][1]; run(); } });
    $('#srun').addEventListener('click', run);
    $('#sq').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } });
    $('#sday').addEventListener('change', run); $('#suni').addEventListener('change', run);
    $('#sshare').addEventListener('click', share); $('#scsv').addEventListener('click', csv);
    $('#ssave').addEventListener('click', () => {
      const q = $('#sq').value.trim(); if (!q) return;
      const name = (prompt('Name for this scan:', '') || '').trim().slice(0, 40); if (!name) return;
      const a = getSaved().filter(x => x.name !== name); a.push({ name, q }); putSaved(a); renderSaved();
    });
    $('#ssaved').addEventListener('click', e => {
      const a = getSaved();
      if (e.target.dataset.del != null) { a.splice(+e.target.dataset.del, 1); putSaved(a); renderSaved(); e.stopPropagation(); return; }
      const c = e.target.closest('[data-load]'); if (c) { $('#sq').value = a[+c.dataset.load].q; run(); }
    });
    $('#tScan').addEventListener('click', e => {
      const th = e.target.closest('th[data-k]');
      if (th) { const k = th.dataset.k; sort = { k, dir: sort.k === k ? -sort.dir : (k === 'sym' ? 1 : -1) }; renderRows(); return; }
      const tr = e.target.closest('tr[data-sym]'); if (tr) { const r = rows.find(x => x.sym === tr.dataset.sym); if (r) chart(r); }
    });
    $('#schartClose').addEventListener('click', () => $('#schart').close());
    document.querySelector('#nav').addEventListener('click', e => { if (e.target.dataset.t === 'scanner') ensureData().catch(() => {}); });
    renderSaved(); renderRows();
    const m = location.hash.match(/^#q=(.+)/);
    if (m) { try { $('#sq').value = decodeURIComponent(escape(atob(m[1]))); window.showTab('scanner'); run(); } catch (e) {} }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
