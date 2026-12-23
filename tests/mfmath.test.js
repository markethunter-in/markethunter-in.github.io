const M=require('../site/mfmath.js'),assert=require('assert');let n=0;
const ok=(c,m)=>{assert(c,m);n++;}, near=(a,b,t,m)=>{assert(Math.abs(a-b)<=t,(m||'')+` got ${a} want ${b}`);n++;};
const D=(s)=>M.fromIso(s);
// dates
ok(M.iso(M.addMonths(D('2024-01-31'),-1))==='2023-12-31','addMonths -1');
ok(M.iso(M.addMonths(D('2024-03-31'),-1))==='2024-02-29','clamp to leap Feb');
ok(M.iso(M.addMonths(D('2023-03-31'),-1))==='2023-02-28','clamp Feb');
ok(M.iso(M.addMonths(D('2024-02-29'),-12))==='2023-02-28','leap day -12M');
ok(M.iso(M.addMonths(D('2024-11-15'),3))==='2025-02-15','forward across year');
// build a daily (weekday) series with constant daily log growth g
function mk(start,days,g,vol){const d=[],nv=[];let day=D(start),v=10,i=0,sgn=1;while(d.length<days){const dow=new Date(day*864e5).getUTCDay();if(dow>0&&dow<6){d.push(day);nv.push(v);v*=Math.exp(g+(vol?sgn*vol:0));sgn=-sgn;}day++;}return {d,n:nv};}
const g=Math.log(1.12)/365.25; // 12% a year per calendar day; weekdays only, so use calendar-aware series below
function cal(start,years,rate){const d=[],nv=[],t0=D(start),N=Math.round(years*365.25);for(let k=0;k<=N;k++){d.push(t0+k);nv.push(10*Math.pow(1+rate,k/365.25));}return {d,n:nv};}
const s12=cal('2010-01-01',12,0.12);
// returns
const pr=M.periodReturns(s12);
near(pr['1Y'],0.12,1e-3,'1Y');near(pr['3Y'],0.12,1e-3,'3Y');near(pr['5Y'],0.12,1e-3,'5Y');near(pr['10Y'],0.12,1e-3,'10Y');near(pr['1M'],Math.pow(1.12,1/12)-1,2e-3,'1M plain');near(pr.since,0.12,1e-3,'since');ok(pr.sinceIsCagr,'since is cagr');
const young=cal('2025-06-01',1.2,0.10);ok(M.periodReturns(young)['5Y']===null,'no 5Y when fund is young');
// rolling
const r3=M.rolling(s12,3);ok(r3.length>0&&r3[0].d>=s12.d[0]+3*365,'rolling starts after 3y');
const st=M.rollingStats(r3,0.1);near(st.median,0.12,1e-3,'rolling median');near(st.min,0.12,1e-3);ok(st.pctNegative===0&&st.pctAbove===1,'pct');
ok(M.rolling(s12,15).length===0,'no rolling when window longer than history');
// volatility: alternating +-1% log returns => sd ~ 0.01 => 0.1587 annualised
const alt=mk('2020-01-01',400,0,0.01); near(M.volatility(alt,0),0.01*Math.sqrt(252),0.002,'vol');
ok(M.volatility(cal('2025-06-01',0.05,0.1),12)===null,'vol null if too short');
// drawdown
const dd={d:[1,2,3,4,5,6],n:[100,120,90,110,130,100]};
let m=M.maxDrawdown(dd);near(m.dd,-0.25,1e-12,'dd');ok(m.peak===2&&m.trough===3&&m.recovered===5,'dd dates '+JSON.stringify(m));
near(M.currentDrawdown(dd),100/130-1,1e-12,'current dd');
ok(M.maxDrawdown({d:[1,2,3],n:[1,2,3]}).dd===0,'no drawdown');
// best/worst
const bw=M.bestWorst(s12,12);near(bw.best.v,0.12,2e-3);
// xirr
near(M.xirr([{day:0,amt:-1000},{day:365,amt:1100}]),0.10,1e-6,'xirr 10%');
near(M.xirr([{day:D('2020-01-01'),amt:-10000},{day:D('2022-01-01'),amt:12100}]),Math.pow(1.21,365/731)-1,1e-6,'xirr leap');
ok(M.xirr([{day:0,amt:-1},{day:10,amt:-1}])===null,'xirr none positive');
near(M.xirr([{day:0,amt:-100},{day:365,amt:50}]),-0.5,1e-6,'xirr loss');
// SIP on flat NAV: xirr 0, value = invested
const flat={d:s12.d,n:s12.d.map(()=>10)};
let sp=M.sip(flat,{amount:5000,dom:5,startDay:D('2015-01-01'),endDay:D('2017-12-31')});
ok(sp.count===36,'36 instalments '+sp.count);near(sp.value,sp.invested,1e-6);near(sp.xirr,0,1e-6,'flat sip xirr');ok(sp.invested===180000,'invested');
// SIP on 12% series: xirr ~ 12%
sp=M.sip(s12,{amount:5000,dom:10,startDay:D('2012-01-01'),endDay:D('2020-01-01')});near(sp.xirr,0.12,0.004,'sip xirr 12%');
// SIP uses first NAV on/after date (weekend gap)
const gap={d:[D('2020-01-03'),D('2020-01-06'),D('2020-02-05')],n:[10,11,12]};
sp=M.sip(gap,{amount:1000,dom:4,startDay:D('2020-01-01'),endDay:D('2020-02-10')});ok(sp.count===2,'two instalments');
near(sp.units,1000/11+1000/12,1e-9,'units at next NAV');
// step up
sp=M.sip(flat,{amount:1000,dom:1,startDay:D('2015-01-01'),endDay:D('2016-12-31'),stepUp:0.10});near(sp.invested,12*1000+12*1100,1e-6,'step-up');
// lumpsum
const ls=M.lumpsum(s12,{amount:100000,startDay:D('2012-01-01'),endDay:D('2017-01-01')});near(ls.cagr,0.12,2e-3,'lumpsum cagr');near(ls.value,100000*Math.pow(1.12,5),600,'lumpsum value');
ok(M.lumpsum(s12,{amount:1,startDay:D('2030-01-01'),endDay:D('2031-01-01')})===null,'lumpsum outside data');
// projection
near(M.projectSip(1000,1,0),12000,1e-9,'proj 0%');near(M.projectSip(10000,10,0.12),10000*((Math.pow(1+(Math.pow(1.12,1/12)-1),120)-1)/(Math.pow(1.12,1/12)-1))*(Math.pow(1.12,1/12)),1e-4,'proj fv');
// series decode + search
const sr=M.series({c:1,d:[100,1,2,1],n:[1,2,3,4]});ok(JSON.stringify(sr.d)===JSON.stringify([100,101,103,104]),'decode deltas');
ok(M.idxOnOrBefore(sr,102)===1&&M.idxOnOrBefore(sr,99)===-1&&M.idxOnOrAfter(sr,102)===2&&M.idxOnOrAfter(sr,105)===-1,'bisect');
console.log('mf maths tests passed:',n);
