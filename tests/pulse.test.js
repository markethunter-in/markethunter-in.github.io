const assert = require('assert'), E = require('../site/scanner-engine.js'), P = require('../site/pulse-engine.js');
const N = 400, dates = Array.from({ length: N }, (_, i) => 'd' + i);
const mk = (sym, f, vf) => { const c = Array.from({ length: N }, (_, i) => f(i)); return { sym, dates, o: c, h: c.map(x => x * 1.01), l: c.map(x => x * 0.99), c, v: c.map((_, i) => (vf ? vf(i) : 1000)) }; };
// stages
const up = mk('UP', i => 100 + i * 0.5), down = mk('DN', i => 400 - i * 0.5);
const top = mk('TOP', i => i < 300 ? 100 + i * 0.5 : 250 - (i - 300) * 0.2 + 0);          // 150-day average still rising, price now below it? check below
const base = mk('BASE', i => i < 300 ? 400 - i * 0.8 : 160 + (i - 300) * 0.4);
P.prep([up, down, top, base]);
assert.strictEqual(P.stageAt(up, N - 1), 2); assert.strictEqual(P.stageAt(down, N - 1), 4);
assert.strictEqual(P.stageAt(up, 200), 2); assert.strictEqual(P.stageAt(up, 50), 0, 'not enough history gives 0');
const sTop = P.stageAt(top, N - 1); assert.ok(sTop === 3 || sTop === 4, 'falling from a high: topping or declining, got ' + sTop);
assert.strictEqual(P.stageAt(base, N - 1), 1, 'recovering from lows below a still-falling/flat average is basing');
// strength ranks: faster riser ranks higher
const f1 = mk('F1', i => 100 * Math.pow(1.004, i)), f2 = mk('F2', i => 100 * Math.pow(1.002, i)), f3 = mk('F3', i => 100 * Math.pow(0.999, i));
const r = P.strength([f1, f2, f3], N - 1); assert.ok(r.rank[0] > r.rank[1] && r.rank[1] > r.rank[2]); assert.strictEqual(r.rank[0], 99); assert.strictEqual(r.rank[2], 1);
// board
const b = P.board([f1, f2, f3, up], N - 1, { F1: 'Tech' }); assert.strictEqual(b.length, 4); assert.strictEqual(b[0].sector, 'Tech'); assert.ok(Math.abs(b[0].r1m - (Math.pow(1.004, 21) - 1)) < 1e-9);
assert.ok(b[0].hasYear && Math.abs(b[0].fromHigh) < 0.02, 'at its high');
// breakouts: flat then jump on volume
const bo = mk('BO', i => i < 390 ? 100 : 110, i => i < 390 ? 1000 : (i === 390 ? 3000 : 1000)); bo.c[389] = 100; bo.h = bo.c.map(x => x * 1.005); bo.l = bo.c.map(x => x * 0.995);
const opts = { lookback: 50, volx: 1.5, minPrice: 10, trend: false, within: 3 };
bo.c = bo.c.map((x, i) => (i >= 390 ? 110 : 100)); bo.h = bo.c.map(x => x * 1.005);
P.prep([bo]); assert.ok(P.isBreakout(bo, 390, opts), 'jump on 3x volume breaks out');
assert.ok(!P.isBreakout(bo, 391, opts), 'a second day above is not fresh');
assert.ok(!P.isBreakout(bo, 390, Object.assign({}, opts, { volx: 5 })), 'volume filter works');
const fb = P.findBreakouts([bo, up], N - 1, Object.assign({}, opts, { within: 12 })); assert.ok(fb.some(x => x.sym === 'BO' && x.back === 9));
// history: forward returns; split-like jump excluded
const h = P.breakoutHistory([bo], Object.assign({}, opts), [5]); assert.strictEqual(h.events >= 0, true);
const sp = mk('SP', i => i < 200 ? 100 : (i < 250 ? 100 : 400), i => i === 250 ? 5000 : 1000); P.prep([sp]);
assert.strictEqual(P.breakoutHistory([sp], { lookback: 50, volx: 1.5, minPrice: 10, trend: false }, [5]).events, 0, '4x one-day jump treated as split');
// real-looking events: steady uptrend with pops; forward return average computed
const pops = mk('POP', i => 100 + i * 0.1 + (i % 60 >= 30 ? 3 : 0), i => (i % 60 === 30 ? 4000 : 1000)); P.prep([pops]);
const hh = P.breakoutHistory([pops], { lookback: 20, volx: 2, minPrice: 10, trend: false }, [5, 10]); assert.ok(hh.events > 3); assert.ok(hh.byHorizon[0].n > 0 && fin(hh.byHorizon[0].avg));
function fin(x) { return Number.isFinite(x); }
// breadth + sectors
const bs = P.breadthSeries([up, down, f1], 50); assert.strictEqual(bs.dates.length, 50); assert.ok(Math.abs(bs.a50[49] - 2 / 3) < 1e-9); assert.ok(bs.ew[49] > 0);
const st = P.sectorTable(P.board([up, down, f1, f2], N - 1, { UP: 'A', DN: 'A', F1: 'B', F2: 'B' })); assert.strictEqual(st.length, 2);
assert.strictEqual(st.find(x => x.sector === 'A').stage2, 0.5);
console.log('pulse tests passed');
