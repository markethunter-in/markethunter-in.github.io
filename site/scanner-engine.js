/* MarketHunter scan engine: a small query language for end-of-day price scans.
   Runs entirely in the browser (or Node, for tests). No eval, no external code. */
(function (root) {
  'use strict';

  class ScanError extends Error { constructor(msg, pos) { super(msg); this.pos = pos == null ? -1 : pos; } }

  /* ---------------- tokenizer ---------------- */
  const SUFFIX = { k: 1e3, l: 1e5, lakh: 1e5, cr: 1e7, crore: 1e7 };
  function tokenize(src) {
    if (src.length > 2000) throw new ScanError('Query is too long (limit 2000 characters).');
    const out = []; let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (/\s/.test(ch)) { i++; continue; }
      let m;
      if ((m = /^\d+(\.\d+)?|^\.\d+/.exec(src.slice(i)))) {
        let v = parseFloat(m[0]); let len = m[0].length;
        const sm = /^(crore|cr|lakh|k|l)(?![a-z0-9_])/i.exec(src.slice(i + len));
        if (sm) { v *= SUFFIX[sm[1].toLowerCase()]; len += sm[0].length; }
        out.push({ t: 'num', v, pos: i }); i += len; continue;
      }
      if ((m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i)))) { out.push({ t: 'id', v: m[0].toLowerCase(), pos: i }); i += m[0].length; continue; }
      if ((m = /^(>=|<=|==|!=|<>|>|<|=|\+|-|\*|\/|\(|\)|,)/.exec(src.slice(i)))) {
        let op = m[0]; if (op === '==') op = '='; if (op === '<>') op = '!=';
        out.push({ t: 'op', v: op, pos: i }); i += m[0].length; continue;
      }
      throw new ScanError('Unexpected character "' + ch + '"', i);
    }
    return out;
  }

  /* ---------------- parser ---------------- */
  const FIELDS = { open: 'o', high: 'h', low: 'l', close: 'c', volume: 'v', vol: 'v' };
  const CMP = ['>', '>=', '<', '<=', '=', '!='];

  function parse(src) {
    const toks = tokenize(src); let p = 0;
    const peek = (k = 0) => toks[p + k];
    const isId = (v, k = 0) => { const t = peek(k); return t && t.t === 'id' && t.v === v; };
    const isOp = (v, k = 0) => { const t = peek(k); return t && t.t === 'op' && t.v === v; };
    const where = t => (t ? t.pos : src.length);
    const expectOp = v => { if (!isOp(v)) throw new ScanError('Expected "' + v + '"' + (peek() ? ' but found "' + (peek().v) + '"' : ' at the end of the query'), where(peek())); p++; };

    function orExpr() { let a = andExpr(); while (isId('or')) { p++; a = { t: 'or', a, b: andExpr() }; } return a; }
    function andExpr() { let a = notExpr(); while (isId('and')) { p++; a = { t: 'and', a, b: notExpr() }; } return a; }
    function notExpr() { if (isId('not')) { p++; return { t: 'not', a: notExpr() }; } return cmpExpr(); }
    function cmpExpr() {
      const a = addExpr();
      const t = peek();
      if (t && t.t === 'op' && CMP.includes(t.v)) {
        p++; const b = addExpr();
        const n = peek();
        if (n && n.t === 'op' && CMP.includes(n.v)) throw new ScanError('Chained comparisons are not supported. Join them with "and".', n.pos);
        return { t: 'cmp', op: t.v, a, b };
      }
      if (t && t.t === 'id' && t.v === 'crosses') {
        p++; const d = peek();
        if (!d || d.t !== 'id' || (d.v !== 'above' && d.v !== 'below')) throw new ScanError('Write "crosses above" or "crosses below"', where(d));
        p++; const b = addExpr();
        return { t: 'cross', dir: d.v, a, b };
      }
      return a;
    }
    function addExpr() { let a = mulExpr(); while (isOp('+') || isOp('-')) { const op = peek().v; p++; a = { t: 'bin', op, a, b: mulExpr() }; } return a; }
    function mulExpr() { let a = unary(); while (isOp('*') || isOp('/')) { const op = peek().v; p++; a = { t: 'bin', op, a, b: unary() }; } return a; }
    function unary() { if (isOp('-')) { p++; return { t: 'neg', a: unary() }; } if (isOp('+')) { p++; return unary(); } return agoExpr(); }
    function agoExpr() {
      if (isId('latest') || isId('today')) { p++; return agoExpr(); }
      if (isId('daily')) { p++; return agoExpr(); }
      if (isId('weekly') || isId('monthly')) { const tf = peek().v === 'weekly' ? 'w' : 'm'; p++; return { t: 'tf', tf, e: agoExpr() }; }
      if (isId('prev') || isId('previous')) { p++; return { t: 'ago', n: 1, e: agoExpr() }; }
      const t = peek();
      const UNIT = { day: 'd', days: 'd', week: 'w', weeks: 'w', month: 'm', months: 'm' };
      if (t && t.t === 'num' && peek(1) && peek(1).t === 'id' && UNIT[peek(1).v] && isId('ago', 2)) {
        if (!Number.isInteger(t.v) || t.v < 0 || t.v > 400) throw new ScanError('"n days ago" needs a whole number between 0 and 400', t.pos);
        const u = UNIT[peek(1).v]; p += 3;
        const node = { t: 'ago', n: t.v, e: agoExpr() };
        return u === 'd' ? node : { t: 'tf', tf: u, e: node };
      }
      return primary();
    }
    function primary() {
      const t = peek();
      if (!t) throw new ScanError('The query ends too early. An expression is missing.', src.length);
      if (t.t === 'num') { p++; return { t: 'num', v: t.v }; }
      if (t.t === 'op' && t.v === '(') { p++; const e = orExpr(); expectOp(')'); return e; }
      if (t.t === 'id') {
        p++;
        if (isOp('(')) {
          p++; const args = [];
          if (!isOp(')')) { args.push(orExpr()); while (isOp(',')) { p++; args.push(orExpr()); } }
          expectOp(')');
          if (!FUNCS[t.v]) throw new ScanError('Unknown function "' + t.v + '"', t.pos);
          return { t: 'call', name: t.v, args, pos: t.pos };
        }
        if (FIELDS[t.v]) return { t: 'field', f: FIELDS[t.v] };
        if (FUNCS[t.v]) throw new ScanError('"' + t.v + '" is a function. Write it with brackets, for example ' + t.v + '(…)', t.pos);
        throw new ScanError('Unknown word "' + t.v + '". Use open, high, low, close, volume, or a function such as sma(close,20).', t.pos);
      }
      throw new ScanError('Unexpected "' + t.v + '"', t.pos);
    }

    if (!toks.length) throw new ScanError('Type a scan first.');
    const ast = orExpr();
    if (p < toks.length) throw new ScanError('Unexpected "' + toks[p].v + '". Did you forget "and" or "or"?', toks[p].pos);
    return ast;
  }

  /* ---------------- series maths ---------------- */
  const nanArr = n => new Float64Array(n).fill(NaN);
  const fin = Number.isFinite;

  function prefix(a) {
    const N = a.length, ps = new Float64Array(N + 1), bad = new Int32Array(N + 1);
    for (let i = 0; i < N; i++) { const f = fin(a[i]); ps[i + 1] = ps[i] + (f ? a[i] : 0); bad[i + 1] = bad[i] + (f ? 0 : 1); }
    return { ps, bad };
  }
  function sma(a, n) {
    const N = a.length, o = nanArr(N); if (n < 1) return o; const { ps, bad } = prefix(a);
    for (let i = n - 1; i < N; i++) if (bad[i + 1] - bad[i + 1 - n] === 0) o[i] = (ps[i + 1] - ps[i + 1 - n]) / n;
    return o;
  }
  function sum(a, n) {
    const N = a.length, o = nanArr(N); if (n < 1) return o; const { ps, bad } = prefix(a);
    for (let i = n - 1; i < N; i++) if (bad[i + 1] - bad[i + 1 - n] === 0) o[i] = ps[i + 1] - ps[i + 1 - n];
    return o;
  }
  function ema(a, n) {
    const N = a.length, o = nanArr(N); if (n < 1) return o;
    const m = sma(a, n); let s = -1;
    for (let i = 0; i < N; i++) if (fin(m[i])) { s = i; break; }
    if (s < 0) return o;
    const k = 2 / (n + 1); o[s] = m[s];
    for (let i = s + 1; i < N; i++) o[i] = fin(a[i]) && fin(o[i - 1]) ? a[i] * k + o[i - 1] * (1 - k) : NaN;
    return o;
  }
  function rolling(a, n, pick) {
    const N = a.length, o = nanArr(N); if (n < 1) return o;
    for (let i = n - 1; i < N; i++) {
      let r = a[i - n + 1], ok = fin(r);
      for (let j = i - n + 2; ok && j <= i; j++) { if (!fin(a[j])) ok = false; else r = pick(r, a[j]); }
      if (ok) o[i] = r;
    }
    return o;
  }
  const rmax = (a, n) => rolling(a, n, Math.max), rmin = (a, n) => rolling(a, n, Math.min);
  function stdev(a, n) {
    const N = a.length, o = nanArr(N), m = sma(a, n);
    for (let i = n - 1; i < N; i++) if (fin(m[i])) { let s = 0; for (let j = i - n + 1; j <= i; j++) s += (a[j] - m[i]) ** 2; o[i] = Math.sqrt(s / n); }
    return o;
  }
  function wilder(a, n, start) {          // Wilder smoothing, seeded with the mean of the first n valid values from `start`
    const N = a.length, o = nanArr(N); if (n < 1 || start + n > N) return o;
    let s = 0; for (let i = start; i < start + n; i++) { if (!fin(a[i])) return o; s += a[i]; }
    o[start + n - 1] = s / n;
    for (let i = start + n; i < N; i++) o[i] = fin(a[i]) && fin(o[i - 1]) ? (o[i - 1] * (n - 1) + a[i]) / n : NaN;
    return o;
  }
  function rsi(c, n) {
    const N = c.length, g = nanArr(N), l = nanArr(N);
    for (let i = 1; i < N; i++) if (fin(c[i]) && fin(c[i - 1])) { const d = c[i] - c[i - 1]; g[i] = d > 0 ? d : 0; l[i] = d < 0 ? -d : 0; }
    const ag = wilder(g, n, 1), al = wilder(l, n, 1), o = nanArr(N);
    for (let i = 0; i < N; i++) if (fin(ag[i]) && fin(al[i])) o[i] = al[i] === 0 ? 100 : 100 - 100 / (1 + ag[i] / al[i]);
    return o;
  }
  function atr(s, n) {
    const N = s.c.length, tr = nanArr(N);
    for (let i = 0; i < N; i++) {
      const h = s.h[i], l = s.l[i], pc = i ? s.c[i - 1] : NaN;
      if (fin(h) && fin(l)) tr[i] = fin(pc) ? Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)) : h - l;
    }
    return wilder(tr, n, 0);
  }
  const zip = (a, b, f) => { const N = a.length, o = nanArr(N); for (let i = 0; i < N; i++) o[i] = f(a[i], b[i]); return o; };
  const shift = (a, n) => { const N = a.length, o = nanArr(N); for (let i = n; i < N; i++) o[i] = a[i - n]; return o; };

  /* ---------------- function table ---------------- */
  // Each entry: (args, ctx) where args are AST nodes. `ev(node)` evaluates to a series, `num(node)` needs a literal.
  const isLit = n => n.t === 'num' || (n.t === 'neg' && n.a.t === 'num');
  const litVal = n => (n.t === 'num' ? n.v : -n.a.v);
  function need(name, args, min, max) {
    if (args.length < min || args.length > max) throw new ScanError(name + '() takes ' + (min === max ? min : min + ' to ' + max) + ' arguments');
  }
  function period(name, node, lo = 1, hi = 400) {
    if (!isLit(node)) throw new ScanError('The period in ' + name + '() must be a plain number, for example ' + name + '(close,20)');
    const v = litVal(node); if (!Number.isInteger(v) || v < lo || v > hi) throw new ScanError('The period in ' + name + '() must be a whole number from ' + lo + ' to ' + hi);
    return v;
  }
  function srcN(name, args, ev, dflt) {      // (src, n) or (n, src) or (n) -> [series, n]
    if (args.length === 1) return [ev({ t: 'field', f: 'c' }), period(name, args[0])];
    if (isLit(args[0]) && !isLit(args[1])) return [ev(args[1]), period(name, args[0])];
    return [ev(args[0]), period(name, args[1])];
  }
  const macdParts = (args, ctx, ev) => {
    need('macd', args, 0, 3);
    const f = args[0] ? period('macd', args[0]) : 12, s = args[1] ? period('macd', args[1]) : 26, g = args[2] ? period('macd', args[2]) : 9;
    const c = ctx.c, line = zip(ema(c, f), ema(c, s), (x, y) => x - y), sig = ema(line, g);
    return { line, sig, hist: zip(line, sig, (x, y) => x - y) };
  };
  const bb = (name, args, ctx, which) => {
    need(name, args, 0, 2);
    const n = args[0] ? period(name, args[0], 2) : 20; const k = args[1] ? (isLit(args[1]) ? litVal(args[1]) : (() => { throw new ScanError('The multiplier in ' + name + '() must be a plain number'); })()) : 2;
    const m = sma(ctx.c, n), sd = stdev(ctx.c, n);
    return which === 'mid' ? m : zip(m, sd, (a, b) => (which === 'up' ? a + k * b : a - k * b));
  };

  const FUNCS = {
    sma: (a, x, ev) => { need('sma', a, 1, 2); const [s, n] = srcN('sma', a, ev); return sma(s, n); },
    ema: (a, x, ev) => { need('ema', a, 1, 2); const [s, n] = srcN('ema', a, ev); return ema(s, n); },
    sum: (a, x, ev) => { need('sum', a, 1, 2); const [s, n] = srcN('sum', a, ev); return sum(s, n); },
    stdev: (a, x, ev) => { need('stdev', a, 1, 2); const [s, n] = srcN('stdev', a, ev); return stdev(s, n); },
    rsi: (a, x, ev) => { need('rsi', a, 0, 2); if (!a.length) return rsi(x.c, 14); const [s, n] = srcN('rsi', a, ev); return rsi(s, n); },
    atr: (a, x) => { need('atr', a, 0, 1); return atr(x, a.length ? period('atr', a[0]) : 14); },
    max: (a, x, ev) => {
      need('max', a, 2, 2);
      if (isLit(a[0]) || isLit(a[1])) { const [s, n] = srcN('max', a, ev); return rmax(s, n); }
      return zip(ev(a[0]), ev(a[1]), (p, q) => (fin(p) && fin(q) ? Math.max(p, q) : NaN));
    },
    min: (a, x, ev) => {
      need('min', a, 2, 2);
      if (isLit(a[0]) || isLit(a[1])) { const [s, n] = srcN('min', a, ev); return rmin(s, n); }
      return zip(ev(a[0]), ev(a[1]), (p, q) => (fin(p) && fin(q) ? Math.min(p, q) : NaN));
    },
    abs: (a, x, ev) => { need('abs', a, 1, 1); return ev(a[0]).map(Math.abs); },
    change: (a, x, ev) => {             // percent change of close over n sessions
      need('change', a, 1, 2); const [s, n] = srcN('change', a, ev);
      const p = shift(s, n); return zip(s, p, (u, v) => (fin(u) && fin(v) && v !== 0 ? (u / v - 1) * 100 : NaN));
    },
    macd: (a, x, ev) => macdParts(a, x, ev).line,
    macd_signal: (a, x, ev) => macdParts(a, x, ev).sig,
    macd_hist: (a, x, ev) => macdParts(a, x, ev).hist,
    bb_upper: (a, x) => bb('bb_upper', a, x, 'up'),
    bb_lower: (a, x) => bb('bb_lower', a, x, 'lo'),
    bb_mid: (a, x) => bb('bb_mid', a, x, 'mid'),
    stoch_k: (a, x) => {
      need('stoch_k', a, 0, 1); const n = a.length ? period('stoch_k', a[0]) : 14;
      const hh = rmax(x.h, n), ll = rmin(x.l, n), N = x.c.length, o = nanArr(N);
      for (let i = 0; i < N; i++) if (fin(hh[i]) && fin(ll[i]) && fin(x.c[i])) o[i] = hh[i] === ll[i] ? 50 : ((x.c[i] - ll[i]) / (hh[i] - ll[i])) * 100;
      return o;
    },
  };


  /* ---------------- weekly / monthly bars (no look-ahead) ---------------- */
  function groupKey(date, tf) {
    const d = new Date(date + 'T00:00:00Z');
    if (tf === 'm') return d.getUTCFullYear() * 100 + d.getUTCMonth();
    const dow = (d.getUTCDay() + 6) % 7, th = new Date(d.getTime() + (3 - dow) * 864e5);
    const jan4 = new Date(Date.UTC(th.getUTCFullYear(), 0, 4));
    const wk = 1 + Math.floor((th - jan4) / 864e5 / 7 + ((jan4.getUTCDay() + 6) % 7) / 7);
    return th.getUTCFullYear() * 100 + wk;
  }
  /** Bars for timeframe 'w' or 'm'. map[i] = index of the bar a scan run on day i may see:
      that day's own bar if the period is finished (or it is the latest day), otherwise the previous finished bar. */
  function resample(ctx, tf) {
    const dates = ctx.dates, N = ctx.c.length, keys = dates.map(d => groupKey(d, tf));
    const bars = { o: [], h: [], l: [], c: [], v: [], end: [] }, dayBar = new Int32Array(N);
    for (let i = 0; i < N; i++) {
      if (i === 0 || keys[i] !== keys[i - 1]) { bars.o.push(NaN); bars.h.push(NaN); bars.l.push(NaN); bars.c.push(NaN); bars.v.push(0); bars.end.push(dates[i]); }
      const b = bars.o.length - 1; dayBar[i] = b;
      if (fin(ctx.o[i]) && !fin(bars.o[b])) bars.o[b] = ctx.o[i];
      if (fin(ctx.h[i])) bars.h[b] = fin(bars.h[b]) ? Math.max(bars.h[b], ctx.h[i]) : ctx.h[i];
      if (fin(ctx.l[i])) bars.l[b] = fin(bars.l[b]) ? Math.min(bars.l[b], ctx.l[i]) : ctx.l[i];
      if (fin(ctx.c[i])) bars.c[b] = ctx.c[i];
      if (fin(ctx.v[i])) bars.v[b] += ctx.v[i];
      bars.end[b] = dates[i];
    }
    const map = new Int32Array(N);
    for (let i = 0; i < N; i++) { const done = i === N - 1 || keys[i + 1] !== keys[i]; map[i] = done ? dayBar[i] : dayBar[i] - 1; }
    const f = a => Float64Array.from(a);
    return { o: f(bars.o), h: f(bars.h), l: f(bars.l), c: f(bars.c), v: f(bars.v), end: bars.end, map, isTf: true };
  }
  function getTf(ctx, tf) {
    if (!ctx.dates) { const base = Date.UTC(2000, 0, 3); ctx = Object.assign({}, ctx, { dates: Array.from(ctx.c, (_, i) => new Date(base + i * 864e5).toISOString().slice(0, 10)) }); }
    const cache = ctx._tf || (ctx._tf = {});
    return cache[tf] || (cache[tf] = resample(ctx, tf));
  }

  /* ---------------- evaluator ---------------- */
  function evaluate(node, ctx) {
    const N = ctx.c.length;
    const ev = n => evaluate(n, ctx);
    switch (node.t) {
      case 'num': return new Float64Array(N).fill(node.v);
      case 'field': return ctx[node.f];
      case 'neg': return ev(node.a).map(v => -v);
      case 'ago': return shift(ev(node.e), node.n);
      case 'tf': {
        if (ctx.isTf) throw new ScanError('Weekly and monthly cannot be nested inside each other');
        const b = getTf(ctx, node.tf), r = evaluate(node.e, b), o = nanArr(N);
        for (let i = 0; i < N; i++) { const k = b.map[i]; if (k >= 0) o[i] = r[k]; }
        return o;
      }
      case 'call': return FUNCS[node.name](node.args, ctx, ev);
      case 'bin': {
        const a = ev(node.a), b = ev(node.b);
        return zip(a, b, node.op === '+' ? (x, y) => x + y : node.op === '-' ? (x, y) => x - y : node.op === '*' ? (x, y) => x * y : (x, y) => (y === 0 ? NaN : x / y));
      }
      case 'cmp': {
        const a = ev(node.a), b = ev(node.b), o = new Float64Array(N);
        for (let i = 0; i < N; i++) {
          const x = a[i], y = b[i]; if (!fin(x) || !fin(y)) continue;
          o[i] = (node.op === '>' ? x > y : node.op === '>=' ? x >= y : node.op === '<' ? x < y : node.op === '<=' ? x <= y : node.op === '=' ? x === y : x !== y) ? 1 : 0;
        }
        return o;
      }
      case 'cross': {
        const a = ev(node.a), b = ev(node.b), o = new Float64Array(N);
        for (let i = 1; i < N; i++) {
          if (!fin(a[i]) || !fin(b[i]) || !fin(a[i - 1]) || !fin(b[i - 1])) continue;
          o[i] = (node.dir === 'above' ? a[i] > b[i] && a[i - 1] <= b[i - 1] : a[i] < b[i] && a[i - 1] >= b[i - 1]) ? 1 : 0;
        }
        return o;
      }
      case 'and': { const a = ev(node.a), b = ev(node.b), o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = a[i] > 0 && b[i] > 0 ? 1 : 0; return o; }
      case 'or': { const a = ev(node.a), b = ev(node.b), o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = a[i] > 0 || b[i] > 0 ? 1 : 0; return o; }
      case 'not': { const a = ev(node.a), o = new Float64Array(N); for (let i = 0; i < N; i++) o[i] = a[i] > 0 ? 0 : 1; return o; }
    }
    throw new ScanError('Internal error: unknown node ' + node.t);
  }

  /* ---------------- public API ---------------- */
  const toArr = a => { const o = new Float64Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] == null ? NaN : a[i]; return o; };

  function prepare(history) {
    const out = [], dates = history.dates;
    for (const sym of Object.keys(history.s)) {
      const [o, h, l, c, v] = history.s[sym];
      out.push({ sym, dates, o: toArr(o), h: toArr(h), l: toArr(l), c: toArr(c), v: toArr(v) });
    }
    return out;
  }

  /** Splits a multi-line scan into conditions. One condition per line; a line that starts or ends with
      and/or/not/an operator/an open bracket continues the previous one. "#" starts a comment.
      A line "# match any" switches from all-conditions-must-hold to any-condition. */
  function splitScan(text) {
    let mode = 'all'; const parts = []; let buf = null;
    const lines = String(text).split(/\r?\n/);
    lines.forEach((raw, n) => {
      const d = /^\s*#\s*match\s+(all|any)\s*$/i.exec(raw);
      if (d) { mode = d[1].toLowerCase(); return; }
      const t = raw.replace(/#.*$/, '').trim(); if (!t) return;
      const cont = buf && (/(^|\s)(and|or|not)$|[-+*\/(,<>=!]$/i.test(buf.text) || /^(and|or)(\s|$)|^[)*\/,]/i.test(t));
      if (cont) buf.text += ' ' + t; else { buf = { text: t, line: n + 1 }; parts.push(buf); }
    });
    return { mode, parts };
  }

  function compile(text) {
    const { mode, parts } = splitScan(text);
    if (!parts.length) throw new ScanError('Type a scan first.');
    const z = new Float64Array(60).fill(1), done = [];
    for (const part of parts) {
      try {
        const ast = parse(part.text);
        // dry run on a tiny fake stock so unknown periods etc. fail with a message before scanning thousands of rows
        evaluate(ast, { o: z, h: z, l: z, c: z, v: z });
        done.push({ text: part.text, ast, line: part.line });
      } catch (e) {
        if (e instanceof ScanError) { if (parts.length > 1) e.message = 'Condition ' + (done.length + 1) + ': ' + e.message; e.src = part.text; }
        throw e;
      }
    }
    let ast = done[0].ast;
    for (let k = 1; k < done.length; k++) ast = { t: mode === 'any' ? 'or' : 'and', a: ast, b: done[k].ast };
    return { ast, text, parts: done, mode };
  }

  /** How many of `stocks` satisfy each condition on session idx (for the per-condition counts). */
  function countEach(compiled, stocks, idx) {
    return compiled.parts.map(p => { let n = 0; for (const s of stocks) { const i = idx == null ? s.c.length - 1 : idx; if (evaluate(p.ast, s)[i] > 0 && fin(s.c[i])) n++; } return n; });
  }

  /** Returns [{stock, i}] for every stock where the query is true on session index `idx` (default: last). */
  function scan(compiled, stocks, idx) {
    const hits = [];
    for (const s of stocks) {
      const i = idx == null ? s.c.length - 1 : idx;
      const r = evaluate(compiled.ast, s);
      if (r[i] > 0 && fin(s.c[i])) hits.push(s);
    }
    return hits;
  }

  const EXAMPLES = [
    ['Close above 20-day average', 'close crosses above sma(close,20)'],
    ['20-day breakout on volume', 'close > 1 day ago max(20, high) and volume > 2 * sma(volume,20)'],
    ['RSI bounces from oversold', 'rsi(14) crosses above 30'],
    ['Golden cross (50 over 200)', 'sma(close,50) crosses above sma(close,200)'],
    ['MACD bullish crossover', 'macd(12,26,9) crosses above macd_signal(12,26,9)'],
    ['Closes above upper Bollinger band', 'close > bb_upper(20,2)'],
    ['Gap up of 2% or more', 'open > 1 day ago high * 1.02'],
    ['Inside day', 'high < 1 day ago high and low > 1 day ago low'],
    ['Near 52-week high', 'close >= 0.97 * max(250, high)'],
    ['Volume shocker, price up', 'volume > 3 * sma(volume,20) and close > 1 day ago close'],
    ['Three rising closes', 'close > 1 day ago close and 1 day ago close > 2 days ago close and 2 days ago close > 3 days ago close'],
    ['Weekly close above 10-week average', 'weekly close crosses above weekly sma(close,10)'],
    ['Liquid and trending up', 'sma(close,20) * sma(volume,20) > 10cr and close > sma(close,50)'],
  ];

  const api = { compile, countEach, splitScan, scan, prepare, parse, evaluate, resample, getTf, sma, ema, rsi, atr, rmax, rmin, stdev, ScanError, EXAMPLES, FUNCS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MHScan = api;
})(typeof window !== 'undefined' ? window : globalThis);
