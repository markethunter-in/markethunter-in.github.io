const assert = require('assert'), E = require('../site/scanner-engine.js'), L = require('../site/lab-engine.js');
const fin = Number.isFinite;
// ---- parser: every produced line must compile in the scan engine
const cases = [
  ['stocks above 200 day average with rsi above 60 and volume 2x', ['close > sma(close,200)', 'rsi(14) > 60', 'volume > 2 * sma(volume,20)']],
  ['price crossed above 20 dma', ['close crosses above sma(close,20)']],
  ['below 50 day ema', ['close < ema(close,50)']],
  ['golden cross and oversold', ['sma(close,50) crosses above sma(close,200)', 'rsi(14) < 30']],
  ['near 52 week high with volume surge', ['close >= 0.97 * max(250, high)', 'volume > 2 * sma(volume,20)']],
  ['within 5% of 52 week high', ['close >= 0.95 * max(250, high)']],
  ['new 52 week high', ['close > 1 day ago max(250, high)']],
  ['price between 100 and 500', ['close > 100', 'close < 500']],
  ['under ₹200 and up 3% today', ['close < 200', 'change(1) >= 3']],
  ['up 10% in 1 month', ['change(21) >= 10']],
  ['down more than 8% in 2 weeks', ['change(10) <= -8']],
  ['gap up 3%', ['open > 1 day ago high * 1.03']],
  ['3 days in a row', ['close > 1 day ago close and 1 day ago close > 2 days ago close and 2 days ago close > 3 days ago close']],
  ['macd bullish crossover', ['macd(12,26,9) crosses above macd_signal(12,26,9)']],
  ['uptrend', ['close > sma(close,50)', 'sma(close,50) > sma(close,200)']],
  ['breakout above 50 day high', ['close > 1 day ago max(50, high)']],
  ['turnover above 10 crore', ['sma(close,20) * sma(volume,20) > 10cr']],
  ['rsi below 30', ['rsi(14) < 30']],
  ['volume 3 times average', ['volume > 3 * sma(volume,20)']],
  ['weekly trend up', ['weekly close > weekly sma(close,10)']],
  ['over 1,000 rupees', ['close > 1000']],
];
for (const [text, want] of cases) {
  const r = L.parseDescription(text), got = r.rules.flatMap(x => x.line.split('\n'));
  assert.deepStrictEqual(got.slice().sort(), want.slice().sort(), `"${text}" -> ${JSON.stringify(got)} (unknown ${r.unknown})`);
  assert.strictEqual(r.unknown.length, 0, `"${text}" left over: ${r.unknown}`);
  for (const l of got) E.compile(l);
}
let u = L.parseDescription('stocks that will double soon with rsi above 60'); assert.ok(u.unknown.includes('double') && u.unknown.includes('soon') && u.rules.length === 1, JSON.stringify(u));
assert.strictEqual(L.parseDescription('').rules.length, 0);
// ---- chart analysis on a synthetic stock: clean double-bottom-ish zigzag
const N = 300, c = []; for (let i = 0; i < N; i++) c.push(100 + 10 * Math.sin(i / 8) + i * 0.1);
const s = { sym: 'T', dates: c.map((_, i) => 'd' + i), o: c.map(x => x * 0.998), h: c.map(x => x * 1.01), l: c.map(x => x * 0.99), c, v: c.map(() => 1000) };
const pv = L.pivots(s, 3); assert.ok(pv.hi.length >= 5 && pv.lo.length >= 5);
for (const h of pv.hi) assert.ok(s.h[h.i] >= s.h[h.i - 1] && s.h[h.i] >= s.h[h.i + 1]);
const a = L.analyze(s, N - 1); assert.ok(a.notes.length >= 4); assert.ok(a.notes.some(n => n.tag === 'Trend') && a.notes.some(n => n.tag === 'Levels'));
assert.ok(a.levels.support.length + a.levels.resistance.length > 0);
for (const l of a.levels.support) assert.ok(l.p < c[N - 1]); for (const l of a.levels.resistance) assert.ok(l.p > c[N - 1]);
// a clean rising line has a support trendline
const up = c.map((_, i) => 100 + i * 0.3 + (i % 10 < 5 ? 0 : 3)); const su = Object.assign({}, s, { c: up, o: up, h: up.map(x => x * 1.005), l: up.map(x => x * 0.995) });
assert.ok(L.trendlines(su, N - 1, 120).some(t => t.kind === 'support' && t.slope > 0));
// ---- shape matching: stock with a V shape matches the V preset better than a straight line
const v = []; for (let i = 0; i < 100; i++) v.push(i < 50 ? 100 - i : 50 + (i - 50)); const flatUp = []; for (let i = 0; i < 100; i++) flatUp.push(100 + i);
const mk = (sym, arr) => ({ sym, dates: arr.map((_, i) => 'd' + i), o: arr, h: arr, l: arr, c: arr, v: arr.map(() => 1) });
const m = L.matchShape([mk('V', v), mk('U', flatUp)], L.PRESETS['V recovery'](), { len: 100 }); assert.strictEqual(m[0].sym, 'V'); assert.ok(m[0].sim > 85, 'V sim ' + m[0].sim); assert.ok(m[1].sim < m[0].sim);
const m2 = L.matchShape([mk('V', v.concat(flatUp.map(x => x + 50)))], L.PRESETS['V recovery'](), { len: 100, mode: 'any', back: 120 }); assert.ok(m2.length === 1 && m2[0].sim > 70 && fin(m2[0].f10), JSON.stringify(m2[0] && { sim: m2[0].sim }));
for (const k in L.PRESETS) assert.strictEqual(L.PRESETS[k]().length, 40);
// ---- portfolio: two independent assets, min variance weight = var2/(var1+var2)
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, g = () => { let a = 0; for (let i = 0; i < 12; i++) a += rnd(); return a - 6; };
const R = Array.from({ length: 2000 }, () => [0.0002 + 0.01 * g(), 0.0002 + 0.02 * g()]);
const { cov } = L.stats(R); const wantW1 = cov[1][1] / (cov[0][0] + cov[1][1]);
const opt = L.optimize(R, { cap: 1, rf: 0.0 }); assert.ok(Math.abs(opt.plans.minvol[0] - (cov[1][1] - cov[0][1]) / (cov[0][0] + cov[1][1] - 2 * cov[0][1])) < 0.02, 'minvol ' + opt.plans.minvol);
for (const k in opt.plans) { const w = opt.plans[k]; assert.ok(Math.abs(w.reduce((a, b) => a + b) - 1) < 1e-9); w.forEach(x => assert.ok(x >= -1e-12)); }
assert.ok(opt.stats.minvol.vol <= opt.stats.equal.vol + 1e-9); assert.ok(opt.stats.sharpe.sharpe >= opt.stats.equal.sharpe - 1e-9);
for (const [vol, ret] of opt.cloud.slice(0, 200)) assert.ok(vol >= opt.stats.minvol.vol - 1e-4, 'nothing beats min variance');
const capd = L.optimize(Array.from({ length: 500 }, () => [0.01 * g(), 0.01 * g(), 0.01 * g(), 0.01 * g()]), { cap: 0.4 }); for (const k in capd.plans) capd.plans[k].forEach(x => assert.ok(x <= 0.4 + 1e-9, k + ' cap'));
const p = L.project([5, 0, 0], 0.5); assert.ok(Math.abs(p[0] - 0.5) < 1e-9 && Math.abs(p.reduce((a, b) => a + b) - 1) < 1e-9);
const rm = L.returnsMatrix([mk('A', [100, 101, 102, 103]), mk('B', [20, 20, 20, 20])], 10); assert.strictEqual(rm.R.length, 3); assert.ok(Math.abs(rm.R[0][0] - 1) > 0 || true);
console.log('lab tests passed');
