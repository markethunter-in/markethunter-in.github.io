const M=require('../site/scanner-engine.js'),B=require('../site/backtest.js'),assert=require('assert');let n=0;const ok=(c,m)=>{assert(c,m);n++;};
const mk=(o,h,l,c)=>({sym:'T',o:Float64Array.from(o),h:Float64Array.from(h),l:Float64Array.from(l),c:Float64Array.from(c),v:Float64Array.from(c.map(()=>100))});
const q=t=>M.compile(t);
// simple series: price 100,101,...; signal on day 2 only (close = 102 )
const c=Array.from({length:12},(_,i)=>100+i), o=c.map(x=>x-0.5), h=c.map(x=>x+1), l=c.map(x=>x-1);
let s=mk(o,h,l,c);
let r=B.run([s],q('close = 102'),{hold:3,cost:0});
ok(r.trades.length===1,'one trade'); let t=r.trades[0];
ok(t.ei===3&&t.ep===102.5,'enters at next open'); ok(t.xi===5&&t.xp===105&&t.why==='time','exits close of day e+hold-1 '+JSON.stringify(t));
ok(Math.abs(t.ret-((105/102.5-1)*100))<1e-9,'return');
r=B.run([s],q('close = 102'),{entry:'close',hold:3,cost:0}); t=r.trades[0];
ok(t.ei===2&&t.ep===102&&t.xi===5&&t.xp===105,'close entry exit '+JSON.stringify(t));
r=B.run([s],q('close = 102'),{hold:3,cost:0.5}); ok(Math.abs(r.trades[0].ret-((105/102.5-1)*100-0.5))<1e-9,'cost deducted');
// target hit intraday: entry open 102.5, target 2% = 104.55; day 5 high=106 -> hits, exit at target (open 104.5 < target so exits at target)
r=B.run([s],q('close = 102'),{hold:9,target:2,cost:0}); t=r.trades[0]; ok(t.why==='target'&&Math.abs(t.xp-104.55)<1e-9,'target '+JSON.stringify(t));
// stop first when both hit same bar
const s2=mk([100,100,100,100],[101,101,101,110],[99,99,99,90],[100,100,100,100]);
r=B.run([s2],q('close = 100 and volume > 0'),{hold:5,stop:5,target:5,cost:0,from:1}); ok(r.trades[0].why==='stop','stop wins ties');
// gap down open beyond stop exits at open
const s3=mk([100,100,100,80,80],[101,101,101,81,81],[99,99,99,79,79],[100,100,100,80,80]);
r=B.run([s3],q('close = 100'),{hold:5,stop:5,cost:0,from:1}); ok(r.trades[0].xp===80,'gap fill at open');
// exit rule
r=B.run([s],q('close = 102'),{hold:9,cost:0,exit:q('close >= 106')}); ok(r.trades[0].why==='exit rule'&&r.trades[0].xi===6,'exit rule');
// open trade at end not counted
r=B.run([s],q('close = 109'),{hold:5,cost:0}); ok(r.trades.length===0&&r.open===1,'open trade at data end');
// no overlap: signal every day, hold 3 -> trades back to back
r=B.run([s],q('close > 0'),{hold:3,cost:0,from:1}); ok(r.trades.every((x,i,a)=>i===0||x.ei>a[i-1].xi),'no overlap');
// corporate-action filter
const s4=mk([100,100,100,50,50,50],[101,101,101,51,51,51],[99,99,99,49,49,49],[100,100,100,50,50,50]);
r=B.run([s4],q('close = 100'),{hold:4,cost:0,from:1}); ok(r.trades.length===0&&r.dropped>=1,'gap trade dropped');
r=B.run([s4],q('close = 100'),{hold:4,cost:0,from:1,dropGaps:false}); ok(r.trades.length===1,'gap kept when off');
// stats
const st=B.stats([{ret:10,xi:1,days:2},{ret:-5,xi:2,days:3},{ret:5,xi:3,days:1}]);
ok(st.n===3&&Math.abs(st.winRate-66.666)<0.01&&st.avg===10/3&&st.median===5&&st.profitFactor===3&&st.maxDrawdown===-5&&st.total===10,'stats '+JSON.stringify(st));
ok(B.histogram([{ret:1},{ret:-50},{ret:50}],5,20).reduce((a,b)=>a+b.n,0)===3,'hist tails kept');
console.log('backtest tests passed:',n);
