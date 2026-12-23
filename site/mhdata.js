/* Shared loader for the stored price history: one download and one parse for every tab. */
(function () {
  let p = null;
  window.MHData = {
    load() {
      if (p) return p;
      p = Promise.all([
        fetch('data/history.json').then(r => { if (!r.ok) throw new Error('history'); return r.json(); }),
        fetch('data/screener.json').then(r => r.json()).catch(() => []),
      ]).then(([h, scr]) => {
        const stocks = window.MHScan.prepare(h), sec = Object.assign({}, h.sec || {});
        for (const x of scr || []) if (x.sector && !sec[x.sym]) sec[x.sym] = x.sector;
        return { H: h, stocks, bySym: new Map(stocks.map(s => [s.sym, s])), fno: new Set((scr || []).map(x => x.sym)), n50: new Set(h.n50 || (scr || []).filter(x => x.nifty50).map(x => x.sym)), sec };
      }).catch(e => { p = null; throw e; });
      return p;
    },
  };
})();
