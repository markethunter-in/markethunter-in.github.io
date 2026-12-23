/* MarketHunter lab engine: plain-English rule parser, chart analysis (levels, trendlines, patterns),
   shape matching for "draw to scan", and a long-only portfolio mixer. Pure functions, no network. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./scanner-engine.js'));
  else root.MHLab = factory(root.MHScan);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';
  const fin = Number.isFinite;

  /* ===================== plain-English rules ===================== */
  const NUM = '(\\d+(?:\\.\\d+)?)';
  const MA = '(?:day|d)?[- ]?(sma|ema|dma|moving average|ma|average|avg)';
  const ABOVE = '(above|over|crossed above|crosses above|crossing above|cross above|breaking above|broke above)';
  const BELOW = '(below|under|crossed below|crosses below|crossing below|cross below|breaking below|broke below)';
  const maFn = (kind, n) => (kind === 'ema' ? `ema(close,${n})` : `sma(close,${n})`);
  const isCross = w => /cross|brok|breaking/.test(w);
  const num = s => parseFloat(s);
  const rupee = '(?:₹|rs\\.?|inr)?\\s*';
  const daysOf = (n, unit) => Math.round(n * (/week/.test(unit) ? 5 : /month/.test(unit) ? 21 : /year/.test(unit) ? 250 : 1));

  // Each entry: [regex, builder(match) -> {label, line}] ; applied in order, matched text is removed before the next.
  const PATTERNS = [
    [new RegExp(`\\bgolden cross\\b`), () => ({ label: 'Golden cross: 50-day average rose above 200-day', line: 'sma(close,50) crosses above sma(close,200)' })],
    [new RegExp(`\\bdeath cross\\b`), () => ({ label: 'Death cross: 50-day average fell below 200-day', line: 'sma(close,50) crosses below sma(close,200)' })],
    [new RegExp(`(?:price |close |closing |stock |trading )*${ABOVE} (?:its |the |a )?${NUM}[- ]?${MA}`), m => { const n = num(m[2]), k = /ema/.test(m[3]) ? 'ema' : 'sma', c = isCross(m[1]); return { label: `Price ${c ? 'crossed above' : 'is above'} its ${n}-day ${k === 'ema' ? 'EMA' : 'average'}`, line: `close ${c ? 'crosses above' : '>'} ${maFn(k, n)}` }; }],
    [new RegExp(`(?:price |close |closing |stock |trading )*${BELOW} (?:its |the |a )?${NUM}[- ]?${MA}`), m => { const n = num(m[2]), k = /ema/.test(m[3]) ? 'ema' : 'sma', c = isCross(m[1]); return { label: `Price ${c ? 'crossed below' : 'is below'} its ${n}-day ${k === 'ema' ? 'EMA' : 'average'}`, line: `close ${c ? 'crosses below' : '<'} ${maFn(k, n)}` }; }],
    [new RegExp(`\\brsi(?: ?\\(?14\\)?)? (?:is |was )?(?:crossing |crossed |crosses )?(above|over|greater than|>|below|under|less than|<|at least|at most) ${NUM}`), m => { const up = /above|over|greater|>|at least/.test(m[1]); return { label: `RSI ${up ? 'above' : 'below'} ${m[2]}`, line: `rsi(14) ${up ? '>' : '<'} ${num(m[2])}` }; }],
    [/\boversold\b/, () => ({ label: 'RSI below 30 (oversold)', line: 'rsi(14) < 30' })],
    [/\boverbought\b/, () => ({ label: 'RSI above 70 (overbought)', line: 'rsi(14) > 70' })],
    [/\bmacd (?:turned |turning |is |has )?(?:bullish|positive|crossed up|crossover|cross(?:ed|ing)? above)(?: crossover| cross)?/, () => ({ label: 'MACD turned bullish', line: 'macd(12,26,9) crosses above macd_signal(12,26,9)' })],
    [/\bmacd (?:turned |turning |is |has )?(?:bearish|negative|crossed down|cross(?:ed|ing)? below)(?: crossover| cross)?/, () => ({ label: 'MACD turned bearish', line: 'macd(12,26,9) crosses below macd_signal(12,26,9)' })],
    [new RegExp(`(?:\\bvolume|\\bvol) (?:is |at least |of |>|above |over )*${NUM} ?(?:x|times|×)(?: the| its)?(?: 20[- ]?day)?(?: average| avg)?`), m => ({ label: `Volume is ${m[1]}× the 20-day average`, line: `volume > ${num(m[1])} * sma(volume,20)` })],
    [new RegExp(`${NUM} ?(?:x|times|×)(?: the| its)?(?: 20[- ]?day)? (?:average )?volume`), m => ({ label: `Volume is ${m[1]}× the 20-day average`, line: `volume > ${num(m[1])} * sma(volume,20)` })],
    [/\b(?:volume (?:spike|surge|breakout|jump|shock)|high volume|heavy volume|volume (?:is )?(?:high|surging|spiking)|unusual volume)\b/, () => ({ label: 'Volume is 2× the 20-day average', line: 'volume > 2 * sma(volume,20)' })],
    [new RegExp(`(?:turnover|traded value|trading value|liquidity|liquid)(?: of)? (?:is |at least |above |over |more than |>)*${rupee}${NUM} ?(?:crores|crore|cr)\\b`), m => ({ label: `Trades over ₹${m[1]} crore a day`, line: `sma(close,20) * sma(volume,20) > ${num(m[1])}cr` })],
    [new RegExp(`(?:within|inside|under|less than|near|close to) ${NUM} ?% (?:of|from|below) (?:its |the |a )?52[- ]?(?:week|wk|w) high`), m => ({ label: `Within ${m[1]}% of its 52-week high`, line: `close >= ${+(1 - num(m[1]) / 100).toFixed(4)} * max(250, high)` })],
    [new RegExp(`(?:within|inside|under|less than|near|close to) ${NUM} ?% (?:of|from|above) (?:its |the |a )?52[- ]?(?:week|wk|w) low`), m => ({ label: `Within ${m[1]}% of its 52-week low`, line: `close <= ${+(1 + num(m[1]) / 100).toFixed(4)} * min(250, low)` })],
    [/\b(?:new|fresh|making|hitting|at|breaking|broke|breakout (?:to|of)|crossed) (?:a |an |its |the )?(?:new )?52[- ]?(?:week|wk|w) high/, () => ({ label: 'New 52-week high', line: 'close > 1 day ago max(250, high)' })],
    [/\b(?:new|fresh|making|hitting|at|breaking|broke) (?:a |an |its |the )?(?:new )?52[- ]?(?:week|wk|w) low/, () => ({ label: 'New 52-week low', line: 'close < 1 day ago min(250, low)' })],
    [/\b(?:near|close to|around|nearing|approaching) (?:its |the |a )?52[- ]?(?:week|wk|w) high/, () => ({ label: 'Within 3% of its 52-week high', line: 'close >= 0.97 * max(250, high)' })],
    [/\b(?:near|close to|around|nearing|approaching) (?:its |the |a )?52[- ]?(?:week|wk|w) low/, () => ({ label: 'Within 10% of its 52-week low', line: 'close <= 1.1 * min(250, low)' })],
    [new RegExp(`(?:new |fresh |broke |breaking |breakout (?:above|of|to) )(?:its |the |a )?(?:above )?${NUM}[- ]?(?:day|d|session)s? high`), m => ({ label: `Broke above its ${m[1]}-day high`, line: `close > 1 day ago max(${num(m[1])}, high)` })],
    [new RegExp(`(?:new |fresh |broke |breaking |breakout (?:below|of|to) )(?:its |the |a )?(?:below )?${NUM}[- ]?(?:day|d|session)s? low`), m => ({ label: `Broke below its ${m[1]}-day low`, line: `close < 1 day ago min(${num(m[1])}, low)` })],
    [/\b(?:breakout|breaking out|broke out|breakouts)\b/, () => ({ label: 'Broke above its 20-day high', line: 'close > 1 day ago max(20, high)' })],
    [new RegExp(`\\bgap(?:ped|ping)? up(?: ${NUM} ?%)?`), m => ({ label: `Gapped up ${m[1] || 2}% or more`, line: `open > 1 day ago high * ${+(1 + (m[1] ? num(m[1]) : 2) / 100).toFixed(4)}` })],
    [new RegExp(`\\bgap(?:ped|ping)? down(?: ${NUM} ?%)?`), m => ({ label: `Gapped down ${m[1] || 2}% or more`, line: `open < 1 day ago low * ${+(1 - (m[1] ? num(m[1]) : 2) / 100).toFixed(4)}` })],
    [new RegExp(`\\b(?:up|gain(?:ed|ing)?|risen|rising|rose|higher|gainers?|jump(?:ed|ing)?|surg(?:ed|ing)) (?:by |more than |over |at least |above |of )*${NUM} ?%(?: in| over| during| within)? (?:the )?(?:last |past |previous )?(?:(\\d+) )?(day|week|month|year)s?`), m => { const d = daysOf(m[2] ? num(m[2]) : 1, m[3]); return { label: `Up ${m[1]}% or more in ${m[2] || 1} ${m[3]}${(m[2] || 1) == 1 ? '' : 's'}`, line: `change(${d}) >= ${num(m[1])}` }; }],
    [new RegExp(`\\b(?:down|fell|fall(?:en|ing)?|lost|losing|dropped|dropping|lower|losers?|declin(?:ed|ing)|crashed) (?:by |more than |over |at least |above |of )*${NUM} ?%(?: in| over| during| within)? (?:the )?(?:last |past |previous )?(?:(\\d+) )?(day|week|month|year)s?`), m => { const d = daysOf(m[2] ? num(m[2]) : 1, m[3]); return { label: `Down ${m[1]}% or more in ${m[2] || 1} ${m[3]}${(m[2] || 1) == 1 ? '' : 's'}`, line: `change(${d}) <= -${num(m[1])}` }; }],
    [new RegExp(`\\b(?:up|gain(?:ed|ing)?|risen|rising|rose|higher|gainers?|jump(?:ed|ing)?|surg(?:ed|ing)) (?:by |more than |over |at least |above |of )*${NUM} ?%(?: today)?`), m => ({ label: `Up ${m[1]}% or more today`, line: `change(1) >= ${num(m[1])}` })],
    [new RegExp(`\\b(?:down|fell|fall(?:en|ing)?|lost|losing|dropped|dropping|lower|losers?|declin(?:ed|ing)|crashed) (?:by |more than |over |at least |above |of )*${NUM} ?%(?: today)?`), m => ({ label: `Down ${m[1]}% or more today`, line: `change(1) <= -${num(m[1])}` })],
    [/\b(?:(\d) (?:days?|sessions?) (?:in a row|straight|consecutive(?:ly)?)(?: (?:up|higher|green|gain(?:ing)?))?|(?:up|higher|green|rising) (?:for )?(\d) (?:days?|sessions?) (?:in a row|straight|running|consecutive(?:ly)?))/, m => { const n = Math.min(5, Math.max(2, +(m[1] || m[2]))); const parts = []; for (let k = 0; k < n; k++) parts.push(k === 0 ? 'close > 1 day ago close' : `${k} day${k > 1 ? 's' : ''} ago close > ${k + 1} days ago close`); return { label: `Closed higher ${n} days in a row`, line: parts.join(' and ') }; }],
    [/\bbollinger.{0,20}(?:upper|top|above)|\babove (?:the )?(?:upper )?bollinger/, () => ({ label: 'Closed above the upper Bollinger band', line: 'close > bb_upper(20,2)' })],
    [/\bbollinger.{0,20}(?:lower|bottom|below)|\bbelow (?:the )?(?:lower )?bollinger/, () => ({ label: 'Closed below the lower Bollinger band', line: 'close < bb_lower(20,2)' })],
    [/\binside (?:day|candle|bar)\b/, () => ({ label: 'Inside day', line: 'high < 1 day ago high and low > 1 day ago low' })],
    [/\b(?:green|bullish) (?:candle|day)\b/, () => ({ label: 'Green candle (closed above open)', line: 'close > open' })],
    [/\b(?:red|bearish) (?:candle|day)\b/, () => ({ label: 'Red candle (closed below open)', line: 'close < open' })],
    [/\bweekly (?:trend|uptrend)(?: is)?(?: up)?\b|\bweekly (?:chart )?(?:is )?(?:bullish|up)\b/, () => ({ label: 'Weekly trend is up', line: 'weekly close > weekly sma(close,10)' })],
    [/\b(?:in an? )?(?:strong )?up[- ]?trend\b|\btrending up\b|\bbullish trend\b/, () => ({ label: 'Uptrend: price above the 50-day average, which is above the 200-day', line: 'close > sma(close,50)\nsma(close,50) > sma(close,200)' })],
    [/\b(?:in an? )?(?:strong )?down[- ]?trend\b|\btrending down\b|\bbearish trend\b/, () => ({ label: 'Downtrend: price below the 50-day average, which is below the 200-day', line: 'close < sma(close,50)\nsma(close,50) < sma(close,200)' })],
    [new RegExp(`\\b(?:price |close |priced |trading )?(?:is )?between ${rupee}${NUM}(k)? (?:and|to|-) ${rupee}${NUM}(k)?`), m => { const a = num(m[1]) * (m[2] ? 1000 : 1), b = num(m[3]) * (m[4] ? 1000 : 1); return { label: `Price between ₹${a} and ₹${b}`, line: `close > ${Math.min(a, b)}\nclose < ${Math.max(a, b)}` }; }],
    [new RegExp(`\\b(?:price |close |priced |trading |share price )?(?:is )?(?:under|below|less than|cheaper than|<) ${rupee}${NUM}(k)?(?: rupees?| rs\\.?| inr)?(?! ?%)(?![\\d.]* ?(?:day|d)\\b)`), m => ({ label: `Price under ₹${num(m[1]) * (m[2] ? 1000 : 1)}`, line: `close < ${num(m[1]) * (m[2] ? 1000 : 1)}` })],
    [new RegExp(`\\b(?:price |close |priced |trading |share price )?(?:is )?(?:over|above|more than|greater than|costlier than|>) ${rupee}${NUM}(k)?(?: rupees?| rs\\.?| inr)?(?! ?%)(?![\\d.]* ?(?:day|d)\\b)`), m => ({ label: `Price over ₹${num(m[1]) * (m[2] ? 1000 : 1)}`, line: `close > ${num(m[1]) * (m[2] ? 1000 : 1)}` })],
  ];
  const STOP = new Set('a an the and or with that which who whose where are is was be been being its it of for to in on at by from has have had having show me find give list stock stocks share shares scrip scrips companies company please also but only any all those these today now currently recent recently price prices closing close trading traded than more less least most and also then plus very quite super near'.split(' '));

  /** Turns a sentence into scan rules. Returns {rules:[{label,line}], unknown:[words]}. */
  function parseDescription(text) {
    let t = ' ' + String(text || '').toLowerCase().replace(/[“”"']/g, '').replace(/&/g, ' and ').replace(/(\d),(\d)/g, '$1$2').replace(/\s+/g, ' ') + ' ';
    const rules = [], seen = new Set();
    for (const [re, build] of PATTERNS) {
      const g = new RegExp(re.source, 'g'); let m;
      while ((m = g.exec(t))) {
        const r = build(m); if (!r) continue;
        if (!seen.has(r.line)) { seen.add(r.line); rules.push(r); }
        t = t.slice(0, m.index) + ' ¦ ' + t.slice(m.index + m[0].length); g.lastIndex = 0;
      }
    }
    const left = t.split('¦').join(' ').split(/[^a-z0-9%.₹]+/).filter(w => w && !STOP.has(w) && !/^\d+(\.\d+)?$/.test(w));
    return { rules, unknown: left };
  }

  /* ===================== chart analysis ===================== */
  function pivots(s, k, from) {
    const hi = [], lo = [], N = s.c.length;
    for (let i = Math.max(k, from || 0); i <= N - 1 - k; i++) {
      let isH = fin(s.h[i]), isL = fin(s.l[i]);
      for (let j = 1; j <= k && (isH || isL); j++) {
        if (!(s.h[i] > s.h[i - j]) || !(s.h[i] >= s.h[i + j])) isH = false;
        if (!(s.l[i] < s.l[i - j]) || !(s.l[i] <= s.l[i + j])) isL = false;
      }
      if (isH) hi.push({ i, p: s.h[i] }); if (isL) lo.push({ i, p: s.l[i] });
    }
    return { hi, lo };
  }
  function clusterLevels(pts, tol) {
    const sorted = pts.slice().sort((a, b) => a.p - b.p), out = [];
    for (const q of sorted) {
      const last = out[out.length - 1];
      if (last && Math.abs(q.p - last.p) / last.p <= tol) { last.pts.push(q); last.p = last.pts.reduce((x, y) => x + y.p, 0) / last.pts.length; }
      else out.push({ p: q.p, pts: [q] });
    }
    return out.map(c => ({ p: c.p, touches: c.pts.length, last: Math.max(...c.pts.map(x => x.i)) }));
  }
  /** Support and resistance from swing highs and lows over the last `look` sessions. */
  function levels(s, i, look) {
    look = look || 250; const from = Math.max(0, i - look), sub = { h: s.h.slice(0, i + 1), l: s.l.slice(0, i + 1), c: s.c.slice(0, i + 1) };
    const pv = pivots(sub, 4, from), c = s.c[i], all = clusterLevels(pv.hi.concat(pv.lo), 0.015).filter(l => l.touches >= 2);
    const above = all.filter(l => l.p > c * 1.002).sort((a, b) => a.p - b.p).slice(0, 3), below = all.filter(l => l.p < c * 0.998).sort((a, b) => b.p - a.p).slice(0, 3);
    return { resistance: above, support: below, pivots: pv };
  }
  function lineThrough(a, b) { return { i1: a.i, p1: a.p, i2: b.i, p2: b.p, slope: (b.p - a.p) / (b.i - a.i) }; }
  /** Trendlines through the last two swing lows (rising) and last two swing highs (falling) when no close breaks them. */
  function trendlines(s, i, look) {
    look = look || 120; const pv = pivots({ h: s.h.slice(0, i + 1), l: s.l.slice(0, i + 1), c: s.c.slice(0, i + 1) }, 3, Math.max(0, i - look)), out = [];
    const valid = (ln, up) => { for (let k = ln.i1; k <= i; k++) { const y = ln.p1 + ln.slope * (k - ln.i1), cl = s.c[k]; if (fin(cl) && (up ? cl < y * 0.985 : cl > y * 1.015)) return false; } return true; };
    for (let n = pv.lo.length - 1; n >= 1; n--) { const ln = lineThrough(pv.lo[n - 1], pv.lo[n]); if (ln.slope > 0 && pv.lo[n].i - pv.lo[n - 1].i >= 8 && valid(ln, true)) { out.push(Object.assign(ln, { kind: 'support', dir: 'rising' })); break; } }
    for (let n = pv.hi.length - 1; n >= 1; n--) { const ln = lineThrough(pv.hi[n - 1], pv.hi[n]); if (ln.slope < 0 && pv.hi[n].i - pv.hi[n - 1].i >= 8 && valid(ln, false)) { out.push(Object.assign(ln, { kind: 'resistance', dir: 'falling' })); break; } }
    return out;
  }
  const pct = (a, b) => (a / b - 1) * 100;
  /** Plain-language reading of the chart at session i. Returns {notes:[{tag,text,tone}], levels, lines}. Descriptive only. */
  function analyze(s, i) {
    const notes = [], c = s.c[i], N = i + 1, add = (tag, text, tone) => notes.push({ tag, text, tone: tone || '' });
    const sma = n => { if (i + 1 < n) return NaN; let a = 0; for (let k = i - n + 1; k <= i; k++) a += s.c[k]; return a / n; };
    const s20 = sma(20), s50 = sma(50), s200 = sma(200);
    if (fin(s200)) add('Trend', `Price is ${c > s200 ? 'above' : 'below'} its 200-day average (${Math.abs(pct(c, s200)).toFixed(1)}% ${c > s200 ? 'above' : 'below'}) and ${c > s50 ? 'above' : 'below'} its 50-day average.`, c > s200 ? 'up' : 'down');
    else if (fin(s50)) add('Trend', `Price is ${c > s50 ? 'above' : 'below'} its 50-day average. There is not enough history for a 200-day average.`, c > s50 ? 'up' : 'down');
    const lv = levels(s, i, 250), pv = lv.pivots;
    const hs = pv.hi.slice(-2), ls = pv.lo.slice(-2);
    if (hs.length === 2 && ls.length === 2) {
      const hh = hs[1].p > hs[0].p * 1.005, lh = hs[1].p < hs[0].p * 0.995, hl = ls[1].p > ls[0].p * 1.005, ll = ls[1].p < ls[0].p * 0.995;
      if (hh && hl) add('Structure', 'The last two swing highs and the last two swing lows are each higher than the ones before: an uptrend pattern.', 'up');
      else if (lh && ll) add('Structure', 'The last two swing highs and lows are each lower than the ones before: a downtrend pattern.', 'down');
      else add('Structure', 'Swing highs and lows are not stepping clearly in one direction: a sideways or unclear pattern.', '');
    }
    const r = lv.resistance[0], su = lv.support[0];
    if (r) add('Levels', `Nearest resistance (a price where it turned down ${r.touches} times before): about ₹${r.p.toFixed(2)}, ${pct(r.p, c).toFixed(1)}% above.`, '');
    if (su) add('Levels', `Nearest support (a price where it turned up ${su.touches} times before): about ₹${su.p.toFixed(2)}, ${Math.abs(pct(su.p, c)).toFixed(1)}% below.`, '');
    if (!r && !su) add('Levels', 'No price level with two or more past turning points was found near the current price.', '');
    const tl = trendlines(s, i, 120);
    for (const ln of tl) {
      const v = ln.p1 + ln.slope * (i - ln.i1);
      add('Trendline', ln.kind === 'support' ? `A rising trendline through the last two swing lows is at about ₹${v.toFixed(2)} today (${Math.abs(pct(c, v)).toFixed(1)}% ${c >= v ? 'below price' : 'above price: price is under it'}).` : `A falling trendline through the last two swing highs is at about ₹${v.toFixed(2)} today (${Math.abs(pct(v, c)).toFixed(1)}% ${v >= c ? 'above price' : 'below price: price is over it'}).`, ln.kind === 'support' ? 'up' : 'down');
    }
    // 52-week position
    let hi = -Infinity, lo = Infinity; for (let k = Math.max(0, i - 249); k <= i; k++) { if (s.h[k] > hi) hi = s.h[k]; if (s.l[k] < lo) lo = s.l[k]; }
    if (i >= 120) add('Range', `Price is ${Math.abs(pct(c, hi)).toFixed(1)}% below its ${i >= 249 ? '52-week' : N + '-session'} high and ${pct(c, lo).toFixed(1)}% above its low.`, '');
    // breakout / breakdown
    if (i >= 60) {
      let mx = -Infinity, mn = Infinity; for (let k = i - 50; k < i; k++) { if (s.h[k] > mx) mx = s.h[k]; if (s.l[k] < mn) mn = s.l[k]; }
      if (c > mx) add('Pattern', `Price closed above the highest high of the previous 50 sessions (₹${mx.toFixed(2)}): a range breakout.`, 'up');
      else if (c < mn) add('Pattern', `Price closed below the lowest low of the previous 50 sessions (₹${mn.toFixed(2)}): a range breakdown.`, 'down');
    }
    // double top / bottom from the last two swing points
    if (hs.length === 2) {
      const [a, b] = hs, between = pv.lo.filter(x => x.i > a.i && x.i < b.i).sort((x, y) => x.p - y.p)[0];
      if (Math.abs(b.p / a.p - 1) < 0.02 && b.i - a.i >= 10 && between && between.p < Math.min(a.p, b.p) * 0.95 && i - b.i < 40 && c <= Math.max(a.p, b.p) * 1.01) add('Pattern', `Two swing highs near ₹${((a.p + b.p) / 2).toFixed(0)} with a dip to ₹${between.p.toFixed(0)} between them form a possible double top${c < between.p ? ', and price has closed below the dip (the pattern is complete)' : ', which completes only on a close below the dip'}.`, 'down');
    }
    if (ls.length === 2) {
      const [a, b] = ls, between = pv.hi.filter(x => x.i > a.i && x.i < b.i).sort((x, y) => y.p - x.p)[0];
      if (Math.abs(b.p / a.p - 1) < 0.02 && b.i - a.i >= 10 && between && between.p > Math.max(a.p, b.p) * 1.05 && i - b.i < 40 && c >= Math.min(a.p, b.p) * 0.99) add('Pattern', `Two swing lows near ₹${((a.p + b.p) / 2).toFixed(0)} with a rise to ₹${between.p.toFixed(0)} between them form a possible double bottom${c > between.p ? ', and price has closed above that rise (the pattern is complete)' : ', which completes only on a close above that rise'}.`, 'up');
    }
    // squeeze: Bollinger bandwidth near its 6-month low
    if (i >= 140) {
      const bw = []; for (let k = i - 120; k <= i; k++) { let m = 0; for (let j = k - 19; j <= k; j++) m += s.c[j]; m /= 20; let v = 0; for (let j = k - 19; j <= k; j++) v += (s.c[j] - m) ** 2; bw.push(4 * Math.sqrt(v / 20) / m); }
      const cur = bw[bw.length - 1], rank = bw.filter(x => x <= cur).length / bw.length;
      if (rank <= 0.1) add('Pattern', 'The Bollinger bands are the narrowest in about 6 months: price has been unusually quiet. Quiet spells are often followed by bigger moves, in either direction.', '');
    }
    // moving-average crosses in the last 10 sessions
    if (i >= 215) {
      const sm = (n, k) => { let a = 0; for (let j = k - n + 1; j <= k; j++) a += s.c[j]; return a / n; };
      for (let k = i - 9; k <= i; k++) { const a0 = sm(50, k - 1) - sm(200, k - 1), a1 = sm(50, k) - sm(200, k); if (a0 <= 0 && a1 > 0) { add('Trend', `The 50-day average crossed above the 200-day average ${i - k === 0 ? 'today' : (i - k) + ' sessions ago'} (a "golden cross").`, 'up'); break; } if (a0 >= 0 && a1 < 0) { add('Trend', `The 50-day average crossed below the 200-day average ${i - k === 0 ? 'today' : (i - k) + ' sessions ago'} (a "death cross").`, 'down'); break; } }
    }
    // momentum: RSI
    if (i >= 15) {
      const rs = E.rsi(s.c.slice(0, i + 1), 14), v = rs[i];
      if (fin(v)) add('Momentum', `RSI (14) is ${v.toFixed(0)}${v >= 70 ? ': in the overbought zone (above 70)' : v <= 30 ? ': in the oversold zone (below 30)' : ': in the middle range'}.`, v >= 70 ? 'down' : v <= 30 ? 'up' : '');
    }
    // volume
    if (i >= 21) { let a = 0; for (let k = i - 20; k < i; k++) a += s.v[k]; a /= 20; if (a > 0 && fin(s.v[i])) { const x = s.v[i] / a; add('Volume', `Today's volume is ${x.toFixed(1)}× its 20-day average${x >= 2 ? ': unusually heavy' : x <= 0.5 ? ': unusually light' : ''}.`, ''); } }
    // candle
    if (i >= 1) {
      const o = s.o[i], h = s.h[i], l = s.l[i], p = i - 1, body = Math.abs(c - o), rng = h - l;
      if (rng > 0) {
        if (c > o && s.c[p] < s.o[p] && c >= s.o[p] && o <= s.c[p] && body > Math.abs(s.c[p] - s.o[p])) add('Candle', 'Today is a bullish engulfing candle: a green candle whose body covers yesterday\'s red one.', 'up');
        else if (c < o && s.c[p] > s.o[p] && c <= s.o[p] && o >= s.c[p] && body > Math.abs(s.c[p] - s.o[p])) add('Candle', 'Today is a bearish engulfing candle: a red candle whose body covers yesterday\'s green one.', 'down');
        else if (body / rng < 0.1) add('Candle', 'Today is a doji: the open and close were almost the same, which shows indecision.', '');
        else if ((Math.min(o, c) - l) / rng > 0.6 && body / rng < 0.35) add('Candle', 'Today is a hammer-shaped candle: a long lower shadow and a small body.', '');
        else if (h < s.h[p] && l > s.l[p]) add('Candle', 'Today is an inside day: its range is within yesterday\'s range.', '');
      }
    }
    return { notes, levels: lv, lines: tl };
  }

  /* ===================== draw to scan ===================== */
  function resample(arr, m) {
    const n = arr.length, out = new Array(m);
    for (let k = 0; k < m; k++) { const x = k * (n - 1) / (m - 1), a = Math.floor(x), b = Math.min(n - 1, a + 1), f = x - a; out[k] = arr[a] * (1 - f) + arr[b] * f; }
    return out;
  }
  function zscore(a) {
    const n = a.length; let m = 0; for (const x of a) m += x; m /= n; let v = 0; for (const x of a) v += (x - m) ** 2; const sd = Math.sqrt(v / n);
    return sd > 1e-12 ? a.map(x => (x - m) / sd) : null;
  }
  const M_PTS = 40;
  /** Compares a drawn shape with the last `len` closes (ending at session `end`) of every stock. Higher similarity is better (0 to 100). */
  function windowScore(c, end, len, shapeZ) {
    const st = end - len + 1; if (st < 0) return NaN;
    const w = []; for (let k = st; k <= end; k++) { if (!fin(c[k])) return NaN; w.push(c[k]); }
    const z = zscore(resample(w, M_PTS)); if (!z) return NaN;
    let d = 0; for (let k = 0; k < M_PTS; k++) d += (z[k] - shapeZ[k]) ** 2; return Math.sqrt(d / M_PTS);
  }
  const toSim = rmse => Math.max(0, Math.round((1 - rmse / 2) * 100));
  function matchShape(stocks, shape, o) {
    o = o || {}; const len = o.len || 60, any = o.mode === 'any', sz = zscore(resample(shape, M_PTS)); if (!sz) return [];
    const out = [];
    for (const s of stocks) {
      const N = s.c.length;
      if (!any) { const d = windowScore(s.c, N - 1, len, sz); if (fin(d)) out.push({ sym: s.sym, s, end: N - 1, d, sim: toSim(d) }); continue; }
      let best = NaN, be = -1; const first = Math.max(len - 1, N - 1 - (o.back || 250)), last = N - 1 - 5;
      for (let e = last; e >= first; e -= 2) { const d = windowScore(s.c, e, len, sz); if (fin(d) && (!fin(best) || d < best)) { best = d; be = e; } }
      if (fin(best)) {
        const f = h => (be + h < N && fin(s.c[be + h]) ? s.c[be + h] / s.c[be] - 1 : NaN);
        out.push({ sym: s.sym, s, end: be, d: best, sim: toSim(best), f5: f(5), f10: f(10), f20: f(20) });
      }
    }
    out.sort((a, b) => a.d - b.d); return out.slice(0, o.top || 24);
  }
  const PRESETS = {
    'Cup and handle': () => { const a = []; for (let k = 0; k < 40; k++) { const x = k / 39; a.push(x < 0.7 ? 1 - Math.sin(x / 0.7 * Math.PI) * 0.35 : 1 - 0.06 * Math.sin((x - 0.7) / 0.3 * Math.PI)); } return a; },
    'Double bottom': () => { const a = []; for (let k = 0; k < 40; k++) { const x = k / 39; a.push(x < 0.25 ? 1 - x * 2 : x < 0.5 ? 0.5 + (x - 0.25) * 1.2 : x < 0.75 ? 0.8 - (x - 0.5) * 1.2 : 0.5 + (x - 0.75) * 2.2); } return a; },
    'Double top': () => PRESETS['Double bottom']().map(v => 1.3 - v),
    'Bull flag': () => { const a = []; for (let k = 0; k < 40; k++) { const x = k / 39; a.push(x < 0.5 ? x * 2 : 1 - (x - 0.5) * 0.3 + Math.sin(k) * 0.01); } return a; },
    'V recovery': () => { const a = []; for (let k = 0; k < 40; k++) { const x = k / 39; a.push(x < 0.5 ? 1 - x * 1.6 : 0.2 + (x - 0.5) * 1.6); } return a; },
    'Steady uptrend': () => Array.from({ length: 40 }, (_, k) => 1 + k * 0.03 + Math.sin(k * 0.9) * 0.02),
    'Steady downtrend': () => Array.from({ length: 40 }, (_, k) => 2 - k * 0.03 + Math.sin(k * 0.9) * 0.02),
    'Ascending triangle': () => { const a = []; for (let k = 0; k < 40; k++) { const x = k / 39, top = 1, bot = 0.5 + x * 0.45, ph = Math.sin(k * 0.9); a.push(ph > 0 ? top - (1 - ph) * 0.01 : bot + (1 + ph) * 0.02); } return a; },
    'Head and shoulders': () => { const a = []; for (let k = 0; k < 40; k++) { const x = k / 39; const g = (c, w, h) => h * Math.exp(-((x - c) ** 2) / (2 * w * w)); a.push(1 + g(0.2, 0.07, 0.6) + g(0.5, 0.08, 1) + g(0.8, 0.07, 0.6)); } return a; },
  };

  /* ===================== portfolio mixer ===================== */
  function stats(R) {
    const T = R.length, n = R[0].length, mu = new Array(n).fill(0);
    for (const r of R) for (let j = 0; j < n; j++) mu[j] += r[j] / T;
    const cov = Array.from({ length: n }, () => new Array(n).fill(0));
    for (const r of R) for (let a = 0; a < n; a++) for (let b = a; b < n; b++) cov[a][b] += (r[a] - mu[a]) * (r[b] - mu[b]) / (T - 1);
    for (let a = 0; a < n; a++) for (let b = 0; b < a; b++) cov[a][b] = cov[b][a];
    return { mu: mu.map(x => x * 252), cov: cov.map(r => r.map(x => x * 252)) };
  }
  /** Projects v onto {w >= 0, w <= cap, sum w = 1}. */
  function project(v, cap) {
    const n = v.length; cap = Math.max(cap, 1 / n + 1e-9);
    let lo = Math.min(...v) - cap - 1, hi = Math.max(...v) + 1;
    for (let it = 0; it < 80; it++) { const mid = (lo + hi) / 2; let s = 0; for (const x of v) s += Math.min(cap, Math.max(0, x - mid)); if (s > 1) lo = mid; else hi = mid; }
    const l = (lo + hi) / 2; const w = v.map(x => Math.min(cap, Math.max(0, x - l)));
    const s = w.reduce((a, b) => a + b, 0); return w.map(x => x / s);
  }
  const quad = (w, S) => { let q = 0; for (let a = 0; a < w.length; a++) for (let b = 0; b < w.length; b++) q += w[a] * S[a][b] * w[b]; return q; };
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const mv = (S, w) => S.map(r => dot(r, w));
  function portStats(w, mu, S, rf) { const ret = dot(w, mu), vol = Math.sqrt(Math.max(0, quad(w, S))); return { ret, vol, sharpe: vol > 0 ? (ret - rf) / vol : NaN }; }
  function minVol(S, cap) {
    const n = S.length; let w = new Array(n).fill(1 / n), L = 0; for (let a = 0; a < n; a++) L = Math.max(L, S[a].reduce((x, y) => x + Math.abs(y), 0)); const step = 0.5 / (2 * L + 1e-12);
    for (let it = 0; it < 4000; it++) { const g = mv(S, w).map(x => 2 * x); w = project(w.map((x, k) => x - step * g[k]), cap); }
    return w;
  }
  function maxSharpe(mu, S, rf, cap, seeds) {
    const n = mu.length; let best = null, bs = -Infinity;
    for (const w0 of seeds) {
      let w = project(w0, cap), f = portStats(w, mu, S, rf).sharpe, step = 0.5;
      for (let it = 0; it < 1500 && step > 1e-9; it++) {
        const sv = mv(S, w), vol = Math.sqrt(Math.max(1e-18, dot(w, sv))), exc = dot(w, mu) - rf, g = mu.map((m, k) => m / vol - exc * sv[k] / (vol ** 3));
        const w2 = project(w.map((x, k) => x + step * g[k]), cap), f2 = portStats(w2, mu, S, rf).sharpe;
        if (f2 > f) { w = w2; f = f2; step *= 1.2; } else step *= 0.5;
      }
      if (f > bs) { bs = f; best = w; }
    }
    return best;
  }
  /** returns: array of rows (one per date) of daily simple returns, one column per stock. */
  function optimize(R, o) {
    o = o || {}; const n = R[0].length, cap = Math.min(1, o.cap || 0.4), rf = o.rf == null ? 0.065 : o.rf, { mu, cov } = stats(R);
    const eq = project(new Array(n).fill(1 / n), cap), mvw = minVol(cov, cap);
    const vol = cov.map((r, k) => Math.sqrt(r[k])), ivw = project(vol.map(v => 1 / v).map((x, _, a) => x / a.reduce((s, y) => s + y, 0)), cap);
    let seed = 12345; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const seeds = [eq, mvw, ivw]; for (let k = 0; k < 8; k++) seeds.push(project(Array.from({ length: n }, () => rnd()), cap));
    const msw = maxSharpe(mu, cov, rf, cap, seeds);
    const plans = { equal: eq, minvol: mvw, sharpe: msw, parity: ivw };
    const out = { mu, vol, plans, stats: {}, curves: {}, cloud: [] };
    for (const k in plans) out.stats[k] = portStats(plans[k], mu, cov, rf);
    for (let k = 0; k < 2500; k++) { const w = project(Array.from({ length: n }, () => -Math.log(1 - rnd() * 0.999)), cap), st = portStats(w, mu, cov, rf); out.cloud.push([st.vol, st.ret]); }
    for (const k in plans) { let v = 100, peak = 100, dd = 0; const line = [100]; for (const r of R) { v *= 1 + dot(plans[k], r); line.push(v); if (v > peak) peak = v; dd = Math.min(dd, v / peak - 1); } out.curves[k] = line; out.stats[k].maxDD = dd; out.stats[k].growth = v / 100 - 1; }
    return out;
  }
  /** Aligned daily returns for the chosen stocks over the last `days` sessions (dates where any stock lacks a price are dropped). */
  function returnsMatrix(stocks, days) {
    const N = stocks[0].c.length, start = Math.max(1, N - days), R = [], dates = [];
    for (let i = start; i < N; i++) {
      const row = []; let ok = true;
      for (const s of stocks) { const a = s.c[i], b = s.c[i - 1]; if (!fin(a) || !fin(b) || b <= 0) { ok = false; break; } const r = a / b - 1; if (Math.abs(r) > 0.35) { ok = false; break; } row.push(r); }
      if (ok) { R.push(row); dates.push(stocks[0].dates[i]); }
    }
    return { R, dates };
  }

  return { parseDescription, pivots, levels, trendlines, analyze, resample, zscore, matchShape, PRESETS, optimize, returnsMatrix, project, stats };
});
