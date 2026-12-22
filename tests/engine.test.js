const M=require('../site/scanner-engine.js');
const assert=require('assert');
let n=0;const ok=(c,m)=>{assert(c,m);n++;};
// helper stock
const mk=(c,v)=>{const N=c.length;return {sym:'T',o:Float64Array.from(c),h:Float64Array.from(c.map(x=>x+1)),l:Float64Array.from(c.map(x=>x-1)),c:Float64Array.from(c),v:Float64Array.from(v||c.map(()=>1000))};};
const run=(q,s)=>M.scan(M.compile(q),[s]).length===1;
// sma / ema
const lin=Array.from({length:30},(_,i)=>i+1);
ok(Math.abs(M.sma(Float64Array.from(lin),5)[29]-28)<1e-9,'sma');
ok(isNaN(M.sma(Float64Array.from(lin),5)[3]),'sma warmup');
ok(run('close > sma(close,5)',mk(lin)),'close>sma rising');
ok(!run('close < sma(close,5)',mk(lin)),'close<sma');
// ago
ok(run('close = 1 day ago close + 1',mk(lin)),'ago');
ok(run('2 days ago close = 28',mk(lin)),'2 days ago');
ok(run('prev close = 29',mk(lin)),'prev');
ok(run('latest close = 30',mk(lin)),'latest');
// crosses
const x=[...Array(20).fill(10),9,9,12];
ok(run('close crosses above sma(close,5)',mk(x)),'cross above');
ok(!run('close crosses below sma(close,5)',mk(x)),'cross below false');
ok(run('close crosses below 10',mk([11,11,9])),'cross below const');
// max/min both arg orders
ok(run('max(5, high) = 31',mk(lin)),'max n,src');
ok(run('max(high, 5) = 31',mk(lin)),'max src,n');
ok(run('min(5, low) = 25',mk(lin)),'min');
ok(run('max(close, open) = 30',mk(lin)),'elementwise max');
ok(run('close > 1 day ago max(5, high) - 1',mk(lin)),'ago max');
// rsi on rising series = 100; falling = 0
ok(run('rsi(14) = 100',mk(lin)),'rsi up');
ok(run('rsi(14) = 0',mk([...lin].reverse())),'rsi down');
ok(run('rsi(14) < 50',mk([...lin].reverse())),'rsi default');
// rsi known value (Wilder, classic dataset)
const cl=[44.34,44.09,44.15,43.61,44.33,44.83,45.10,45.42,45.84,46.08,45.89,46.03,45.61,46.28,46.28,46.00,46.03,46.41,46.22,45.64];
const r=M.rsi(Float64Array.from(cl),14); ok(Math.abs(r[14]-70.53)<0.1,'rsi known '+r[14]);
// atr
ok(run('atr(5) > 1.9 and atr(5) < 2.1',mk(lin)),'atr ~2');
// macd
ok(run('macd(12,26,9) > 0',mk(Array.from({length:80},(_,i)=>i))),'macd up');
ok(run('macd_hist() = macd() - macd_signal()',mk(Array.from({length:80},(_,i)=>Math.sin(i/5)*10+i))),'macd parts (zip)') ;
// bb
ok(run('close < bb_upper(20,2)',mk(Array.from({length:40},(_,i)=>10+Math.sin(i)))),'bb');
// suffix numbers
ok(run('volume > 0.5k and volume <= 1k and volume < 1l',mk(lin)),'suffix');
ok(run('close * volume > 0.0001cr',mk(lin)),'cr');
// precedence / logic
ok(run('not close < 5 and (close > 100 or close = 30)',mk(lin)),'logic');
ok(run('-close < 0',mk(lin)),'neg');
ok(run('close - 1 = 29 and close / 2 = 15',mk(lin)),'arith');
// stoch
ok(run('stoch_k(14) > 90',mk(lin)),'stoch');
// change
ok(run('change(5) > 19.9 and change(5) < 20.1',mk(lin)),'change%');
// NaN safe: not enough history
ok(!run('sma(close,200) > 0',mk(lin)),'insufficient history false');
// errors
var bad=(q,re)=>{try{M.compile(q);ok(false,'should fail: '+q);}catch(e){ok(e instanceof M.ScanError&&re.test(e.message),q+' -> '+e.message);}};
bad('',/Type a scan/);
bad('close >',/ends too early/);
bad('close > > 3',/Unexpected/);
bad('clos > 3',/Unknown word/);
bad('sma(close,20',/Expected "\)"/);
bad('foo(3)',/Unknown function/);
bad('sma(close,x)',/Unknown word|plain number/);
bad('sma(close,2.5)',/whole number/);
bad('1 < close < 3',/Chained/);
bad('close crosses 3',/crosses above/);
bad('close > 3 close',/Unexpected/);
bad('close $ 3',/Unexpected character/);
bad('sma > 3',/is a function/);
bad('x'.repeat(2100),/too long/);
console.log('engine tests passed:',n);
// ---- timeframes
{
  // 3 weeks of weekdays: Mon 2026-11-02 .. Fri 2026-11-20 (15 days); close rises 1/day
  const dates=[];for(let d=new Date('2026-11-02T00:00:00Z');dates.length<15;d=new Date(d.getTime()+864e5)){if(d.getUTCDay()%6)dates.push(d.toISOString().slice(0,10));}
  const c=Array.from({length:15},(_,i)=>100+i);
  const st={sym:'W',dates,o:Float64Array.from(c),h:Float64Array.from(c.map(x=>x+1)),l:Float64Array.from(c.map(x=>x-1)),c:Float64Array.from(c),v:Float64Array.from(c.map(()=>10))};
  const w=M.resample(st,'w');
  ok(w.c.length===3,'3 weekly bars '+w.c.length); ok(w.c[0]===104&&w.c[2]===114,'weekly close'); ok(w.v[0]===50,'weekly volume sum'); ok(w.h[1]===110,'weekly high');ok(w.o[1]===105,'weekly open');
  ok(w.map[14]===2&&w.map[12]===1&&w.map[9]===1,'no look-ahead map (midweek shows previous complete week)');
  const sc=q=>M.scan(M.compile(q),[st]).length===1;
  ok(sc('weekly close = 114'),'weekly latest partial/complete bar on last day');
  ok(sc('weekly 1 day ago close = 109'),'weekly ago counts bars');
  ok(sc('1 week ago close = 109'),'n weeks ago');
  ok(sc('weekly close > weekly 1 day ago close'),'weekly compare');
  ok(sc('monthly close = 114'),'monthly');
  ok(!sc('weekly close < 100'),'weekly false');
  // evaluating historical day index 12 (Wed of week 3) must see week 2 close (109), not week 3
  const hit=M.scan(M.compile('weekly close = 109'),[st],12).length===1; ok(hit,'historical day sees finished week only');
  bad('weekly weekly close > 1',/nested/);
  bad('weekly (monthly close) > 1',/nested/);
}
console.log('timeframe tests passed');
// ---- multi-line scans
{
  const st=mk(lin);
  const sc=(q,s=st)=>M.scan(M.compile(q),[s]).length===1;
  ok(sc('close > 5\nvolume > 100\n# a comment\nclose < 100'),'lines are ANDed');
  ok(!sc('close > 5\nclose < 10'),'all must hold');
  ok(sc('# match any\nclose < 10\nclose > 20'),'any mode');
  ok(!sc('# match all\nclose < 10\nclose > 20'),'explicit all');
  ok(sc('close > 5 and\nvolume > 100'),'trailing and continues');
  ok(sc('close > 5\nand volume > 100'),'leading and continues');
  ok(sc('close >\n 5'),'trailing operator continues');
  ok(sc('close > 5 # note\n\n\nvolume > 100'),'blank lines and inline comments');
  const c=M.compile('close > 5\nclose < 10\nvolume > 1');
  ok(c.parts.length===3&&c.mode==='all','parts');
  ok(JSON.stringify(M.countEach(c,[st]))==='[1,0,1]','countEach');
  try{M.compile('close > 5\nclos < 3');ok(false,'x');}catch(e){ok(/Condition 2/.test(e.message)&&e.src==='clos < 3','error names condition: '+e.message);}
  try{M.compile('clos < 3');}catch(e){ok(!/Condition/.test(e.message),'single line has no prefix');}
  ok(sc('# only a comment\nclose > 1'),'comment-only line ignored');
}
console.log('multi-line tests passed');
