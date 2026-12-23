# MarketHunter

Free end-of-day F&O screener and OI dashboard for NSE. A Python job downloads NSE's public end-of-day files, computes scanners and OI metrics, and writes JSON; the site (`site/index.html`) is plain HTML/JS with an interactive filter builder.

## Publish on GitHub Pages
1. Repo **Settings -> Pages -> Source: GitHub Actions** (one time).
2. **Actions -> "Build data and deploy site" -> Run workflow.** The first run downloads about a year of NSE files and takes several minutes. Later runs only fetch new days.
3. Site: `https://<your-username>.github.io/MarketHunter/`. It rebuilds every weekday evening (IST).

## Run locally
    pip install -r requirements.txt
    python pipeline/build.py --backfill 420
    python -m http.server -d site 8000

Offline test with synthetic data: `python pipeline/make_sample.py /tmp/s && python pipeline/build.py --local /tmp/s`

## Data files used
- NSE end-of-day bhavcopy (cash and F&O): prices, volume, futures and options OI.
- NSE index lists (Nifty 500, 50, Next 50, Bank): sector and index membership. Refreshed weekly; if a download fails the previous copy is used, or the field shows "Other".
- NSE bulk and block deal files: only the latest day is published, so history builds up in the Actions cache from the first run.

## Things to check after the first real run
- NSE may block or change files. The file URLs and column names are in `pipeline/build.py`.
- Confirm NSE's terms for showing derived data on an ad-supported site.
- The interface is end-of-day only. Live data (user's own broker) is a later feature.

Not investment advice. Not affiliated with NSE or any broker.

## Mutual funds (AMFI data only)

`pipeline/mf.py` downloads NAV history from AMFI India's official report (`portal.amfiindia.com`), keeps Growth options only (dividend/IDCW NAVs leave out payouts, so their returns would be wrong), and writes `site/data/mf/`. The first run fetches 10 years in 85-day pieces and can take a long time. Later runs fetch only recent days. If the step fails, the rest of the site still deploys, and the Mutual Funds tab shows a "not available yet" message. All calculations (returns, rolling returns, volatility, drawdown, SIP, XIRR) are done in the browser by `site/mfmath.js` and covered by `node tests/mfmath.test.js`.

## Market Pulse

`site/pulse-engine.js` and `site/pulse.js` work out market breadth, a 1 to 99 strength rank, 30-week-average stages (and stage changes), fresh breakouts with the stored-history results of similar setups, sector tables and a local watchlist, all in the browser from `history.json` (which now also carries each stock's sector and the Nifty 50 list). Tests: `node tests/pulse.test.js`.

## Navigation and Stock Lab

Tabs: Screener, Scanner (rules, Describe it, Draw a pattern, Backtest), Market (Market Pulse and F&O sector buildup), Stock Lab (chart analysis, portfolio mixer), Derivatives (stock OI, index OI, live OI), Institutions (FII/DII, bulk and block deals), Mutual Funds, About. Grouped tabs are defined in `GROUPS` in `site/index.html`.

`site/lab-engine.js` holds the plain-English rule parser (a fixed phrase list, no AI), support/resistance and trendline detection, pattern rules, shape matching for "Draw a pattern", and the long-only portfolio mixer (equal split, minimum variance, maximum Sharpe, inverse volatility, with a per-stock cap). Tests: `node tests/lab.test.js`. `site/mhdata.js` downloads and parses the price history once for every tab.
