import { createClient } from '@supabase/supabase-js';
import { analyzeStock, getMarketTrend } from '../src/technicalAnalysis.js';
import { analyzeSwingV7, getMarketV7, CFG_BALANCED } from '../src/pulseSwingV7.js';
import { analyzeSimple } from '../src/pulseSimple.js';

// Service-role key sirf server (Vercel env) mein rehti hai — RLS bypass karti hai, code/GitHub mein kabhi nahi.
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://okxbdzepfzysbnxmmysx.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const supabase = SUPABASE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } })
  : null;

// ---- Config ----
// USE_V7 = true: naya PulseTrade Swing Scanner v7 (Breakout + Retest + Recovery, TradingView Pine jaisa). false = purana scanner.
const USE_V7 = true;
// USE_SIMPLE = true: TradingView Pine "PulseTrade SR + Trend Pro" wala simple logic (zone breakout + EMA + volume, 2nd swing).
// Isme koi ADX / Nifty regime / RS / 52w-high ka sakht filter nahi hai. false = purana v7 (tight) scanner.
const USE_SIMPLE = true;
// V7_PROFILE: 'balanced' = thode zyada signal (min score 60, RS sirf score mein) | 'strict' = original sakht filters
const V7_PROFILE = 'balanced';
const MAX_HOLD_DAYS = USE_V7 ? 20 : 10;    // itne trading din mein exit na mile to time-exit (v7: max 20 din)
const COST_PCT = 0.001;      // brokerage+STT+slippage ka andaaza (0.1% round trip) — apne hisaab se badlo
const MAX_OPEN_TOTAL = Infinity;  // koi limit nahi: jitne signal bante hain sab save hote hain (limit chahiye to number daalo, jaise 6)
const MAX_PER_SECTOR = Infinity;  // ek sector ki koi limit nahi (limit chahiye to number daalo, jaise 2)

// ---- EXPERIMENT (backtest ke baad): sirf LONG + 52-hafte high ke paas + volume confirm ----
// Backtest (3 saal, 208 stocks): is filter ke saath avg R ~ +0.06 (holdout), random entry ~ -0.035.
// Edge chhota hai aur pakka nahi — isliye ise live tracking se parkho. Band karna ho to ONLY_LONG=false,
// MAX_DIST_FROM_HIGH=100, MIN_VOL_RATIO=0 kar do.
const ONLY_LONG = true;             // SHORT signal skip (delivery me short nahi hota)
const MAX_DIST_FROM_HIGH = 10;      // close, 52-hafte ke high se max itne % neeche ho
const MIN_VOL_RATIO = 1.5;          // aaj ka volume >= itne guna pichle ~20 din ke average ka

// NIFTY 200 (approx) — daily scan list, diversified large + mid cap universe
const NIFTY_50 = [
  'RELIANCE', 'TCS', 'HDFCBANK', 'ICICIBANK', 'INFY', 'ITC', 'SBIN', 'BHARTIARTL',
  'LT', 'KOTAKBANK', 'AXISBANK', 'HINDUNILVR', 'BAJFINANCE', 'MARUTI', 'ASIANPAINT',
  'SUNPHARMA', 'TITAN', 'ULTRACEMCO', 'NESTLEIND', 'WIPRO', 'ADANIENT', 'ADANIPORTS',
  'ONGC', 'NTPC', 'POWERGRID', 'TATAMOTORS', 'TATASTEEL', 'JSWSTEEL', 'HCLTECH',
  'TECHM', 'BAJAJFINSV', 'DIVISLAB', 'DRREDDY', 'CIPLA', 'GRASIM', 'BRITANNIA',
  'EICHERMOT', 'HEROMOTOCO', 'BAJAJ-AUTO', 'HINDALCO', 'COALINDIA', 'SBILIFE',
  'HDFCLIFE', 'INDUSINDBK', 'BPCL', 'APOLLOHOSP', 'UPL', 'SHREECEM', 'M&M',
  'TATACONSUM', 'VEDL',
  // NIFTY Next 50 + additional large/mid caps for a bigger, more diverse universe
  'ADANIGREEN', 'ADANIPOWER', 'AMBUJACEM', 'DLF', 'GODREJCP', 'HAVELLS', 'ICICIGI',
  'ICICIPRULI', 'IOC', 'IRCTC', 'JINDALSTEL', 'LTIM', 'NAUKRI', 'PIDILITIND',
  'PNB', 'SIEMENS', 'TATAPOWER', 'TORNTPHARM', 'TVSMOTOR', 'VBL', 'ZOMATO',
  'ZYDUSLIFE', 'ABB', 'ADANIENSOL', 'ALKEM', 'ASHOKLEY', 'AUROPHARMA', 'BANDHANBNK',
  'BANKBARODA', 'BEL', 'BERGEPAINT', 'BIOCON', 'BOSCHLTD', 'CANBK', 'CHOLAFIN',
  'COLPAL', 'CONCOR', 'CUMMINSIND', 'DABUR', 'DIXON', 'GAIL', 'GLAND', 'GODREJPROP',
  'HAL', 'HDFCAMC', 'HINDPETRO', 'IDFCFIRSTB', 'INDHOTEL', 'INDIGO', 'IGL',
  'JSWENERGY', 'JUBLFOOD', 'LICHSGFIN', 'LODHA', 'LUPIN', 'MARICO', 'MOTHERSON',
  'MRF', 'MUTHOOTFIN', 'NHPC', 'OBEROIRLTY', 'OFSS', 'PAGEIND', 'PATANJALI',
  'PERSISTENT', 'PETRONET', 'PFC', 'PGHH', 'PIIND', 'POLYCAB', 'RECLTD', 'SAIL',
  'SBICARD', 'SRF', 'SUNTV', 'SUPREMEIND', 'SYNGENE', 'TATACHEM',
  'TATACOMM', 'TATAELXSI', 'TIINDIA', 'TORNTPOWER', 'TRENT', 'UBL', 'UNITDSPR',
  'VOLTAS', 'YESBANK', 'ZEEL', 'AARTIIND', 'ABCAPITAL', 'ABFRL', 'ACC', 'AJANTPHARM',
  'APLAPOLLO', 'ASTRAL', 'ATUL', 'BALKRISIND', 'BATAINDIA', 'BHARATFORG', 'BHEL',
  'BSOFT', 'CANFINHOME', 'CROMPTON', 'CUB', 'DALBHARAT', 'DEEPAKNTR', 'DELTACORP',
  'EMAMILTD', 'ESCORTS', 'EXIDEIND', 'FEDERALBNK', 'FSL', 'GLENMARK', 'GMRINFRA',
  'GNFC', 'GRANULES', 'GSPL', 'GUJGASLTD', 'HFCL', 'HINDCOPPER', 'HONAUT',
  'IBULHSGFIN', 'IDEA', 'IEX', 'INDIAMART', 'INDUSTOWER', 'IPCALAB', 'JKCEMENT',
  'JSL', 'KANSAINER', 'KEI', 'L&TFH', 'LALPATHLAB', 'LAURUSLABS', 'LTTS',
  'MANAPPURAM', 'MAXHEALTH', 'MFSL', 'MGL', 'MPHASIS', 'NATIONALUM', 'NAVINFLUOR',
  'NMDC', 'OIL', 'PEL', 'PHOENIXLTD', 'PRESTIGE', 'RADICO', 'RAIN', 'RAJESHEXPO',
  'RAMCOCEM', 'RATNAMANI', 'RBLBANK', 'SCHAEFFLER', 'SONACOMS', 'SUMICHEM',
  'SUNDARMFIN', 'SUNDRMFAST', 'SUPRAJIT', 'SUZLON', 'TATAINVEST', 'TRIDENT',
  'TTKPRESTIG', 'VGUARD', 'VINATIORGA', 'WHIRLPOOL', 'ZFCVINDIA',
];

// ---- NSE ke saare stocks scan karne ka setup ----
const ALL_NSE = true;                    // true: NSE ke saare EQ stocks (~2000+) | false: sirf upar wali 218 list
const CHUNK_SIZE = 150;                  // ek baar me itne stock (Vercel 60 sec limit ki wajah se tukdon me scan)
const SIMPLE_MIN_TURNOVER = 100000000;   // roz ka avg turnover (close x volume, 20 din) kam se kam Rs 10 Crore — isse kam = illiquid/penny, skip
const SIMPLE_MIN_PRICE = 100;            // Rs 100 se sasta stock skip (penny stock nahi chahiye)
const ADMIN_EMAIL = 'prabhat3300@gmail.com';
let _universeCache = null;

// ---- Stock list ke sources (upar se neeche try hote hain, jo pehle chale wahi use hota hai) ----
// NSE ki site aksar Vercel/server IP ko block karti hai, isliye backup sources rakhe hain.
// Teeno fail hon tabhi 218 wali built-in list chalti hai (aur uska naam response ke "source" mein dikhta hai).
const UNIVERSE_SOURCES = [
  { name: 'NSE EQUITY_L.csv (saare EQ stocks)', url: 'https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv', min: 500, needEq: true },
  { name: 'Nifty Total Market (~750)', url: 'https://www.niftyindices.com/IndexConstituent/ind_niftytotalmarket_list.csv', min: 400, needEq: false },
  { name: 'Nifty 500', url: 'https://www.niftyindices.com/IndexConstituent/ind_nifty500list.csv', min: 300, needEq: false },
];

// CSV ki ek line todo (quotes ke andar ke comma ignore karke)
function parseCsvLine(line) {
  const out = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { inQ = !inQ; continue; }
    if (ch === ',' && !inQ) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

async function fetchSymbolsFrom(src) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(src.url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', Accept: 'text/csv,*/*', Referer: 'https://www.nseindia.com/' },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const lines = (await res.text()).split(/\r?\n/).filter(Boolean);
    const head = parseCsvLine(lines[0]).map(h => h.trim().toUpperCase());
    const iSym = head.indexOf('SYMBOL');
    const iSer = head.indexOf('SERIES');
    if (iSym < 0) throw new Error('CSV format badla');
    const syms = [];
    for (let k = 1; k < lines.length; k++) {
      const c = parseCsvLine(lines[k]);
      if (src.needEq && iSer >= 0 && (c[iSer] || '').trim() !== 'EQ') continue;
      syms.push((c[iSym] || '').trim());
    }
    const uniq = [...new Set(syms.filter(Boolean))].sort();
    if (uniq.length < src.min) throw new Error('list chhoti aayi: ' + uniq.length);
    return uniq;
  } finally {
    clearTimeout(t);
  }
}

async function loadUniverse() {
  if (!ALL_NSE) return { symbols: NIFTY_50, source: 'built-in list' };
  if (_universeCache) return _universeCache;
  const fails = [];
  for (const src of UNIVERSE_SOURCES) {
    try {
      const symbols = await fetchSymbolsFrom(src);
      _universeCache = { symbols, source: src.name };
      console.log('[auto-scan] universe:', src.name, symbols.length);
      return _universeCache;
    } catch (e) {
      fails.push(`${src.name}: ${e.message}`);
    }
  }
  console.log('[auto-scan] universe FALLBACK 218 list —', fails.join(' | '));
  return { symbols: NIFTY_50, source: 'fallback 218 list (sab sources fail: ' + fails.join(' | ') + ')' };
}

// Agla tukda khud trigger karo (sirf request bhejni hai, jawab ka wait nahi)
async function triggerNext(req, chunk, size) {
  try {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const url = `https://${host}/api/auto-scan-signals?mode=all&chunk=${chunk}&size=${size}&chain=1`;
    const headers = process.env.CRON_SECRET ? { authorization: `Bearer ${process.env.CRON_SECRET}` } : {};
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 3000);
    await fetch(url, { headers, signal: ctrl.signal }).catch(() => {});
  } catch { /* ignore */ }
}

// Cron secret ya admin ka login token — dono chalte hain
async function isAuthorized(req) {
  if (!process.env.CRON_SECRET) return { ok: true };
  const h = req.headers['authorization'] || '';
  if (h === `Bearer ${process.env.CRON_SECRET}`) return { ok: true };
  if (!h.startsWith('Bearer ')) return { ok: false, reason: 'login token nahi mila (logout karke dobara login karo)' };
  if (!supabase) return { ok: false, reason: 'SUPABASE_SERVICE_ROLE_KEY Vercel mein missing hai' };
  try {
    const { data, error } = await supabase.auth.getUser(h.slice(7));
    if (error || !data?.user) return { ok: false, reason: 'login token invalid/expire: ' + (error?.message || 'user nahi mila') };
    if (data.user.email === ADMIN_EMAIL) return { ok: true };
    return { ok: false, reason: 'email match nahi hua: ' + data.user.email };
  } catch (e) {
    return { ok: false, reason: 'auth check fail: ' + e.message };
  }
}

// Sector map — ek sector ke saare stocks ek saath girte hain, isliye max MAX_PER_SECTOR open signals
const SECTORS = {
  Financials: ['HDFCBANK', 'ICICIBANK', 'KOTAKBANK', 'AXISBANK', 'SBIN', 'INDUSINDBK', 'BANKBARODA', 'PNB', 'CANBK', 'IDFCFIRSTB', 'FEDERALBNK', 'BANDHANBNK', 'RBLBANK', 'YESBANK', 'CUB', 'BAJFINANCE', 'BAJAJFINSV', 'CHOLAFIN', 'MUTHOOTFIN', 'MANAPPURAM', 'LICHSGFIN', 'PFC', 'RECLTD', 'SBICARD', 'SUNDARMFIN', 'ABCAPITAL', 'IBULHSGFIN', 'CANFINHOME', 'PEL', 'HDFCAMC', 'MFSL', 'L&TFH', 'TATAINVEST', 'SBILIFE', 'HDFCLIFE', 'ICICIGI', 'ICICIPRULI'],
  IT: ['TCS', 'INFY', 'WIPRO', 'HCLTECH', 'TECHM', 'LTIM', 'LTTS', 'MPHASIS', 'PERSISTENT', 'OFSS', 'BSOFT', 'TATAELXSI', 'NAUKRI', 'INDIAMART'],
  Auto: ['MARUTI', 'TATAMOTORS', 'EICHERMOT', 'HEROMOTOCO', 'BAJAJ-AUTO', 'M&M', 'TVSMOTOR', 'ASHOKLEY', 'BALKRISIND', 'ESCORTS', 'MOTHERSON', 'BOSCHLTD', 'BHARATFORG', 'MRF', 'EXIDEIND', 'SONACOMS', 'SCHAEFFLER', 'SUNDRMFAST', 'ZFCVINDIA', 'SUPRAJIT', 'TIINDIA'],
  Pharma: ['SUNPHARMA', 'DIVISLAB', 'DRREDDY', 'CIPLA', 'APOLLOHOSP', 'LUPIN', 'TORNTPHARM', 'ZYDUSLIFE', 'ALKEM', 'AUROPHARMA', 'BIOCON', 'GLAND', 'GLENMARK', 'GRANULES', 'IPCALAB', 'LAURUSLABS', 'SYNGENE', 'AJANTPHARM', 'MAXHEALTH', 'LALPATHLAB'],
  FMCG: ['HINDUNILVR', 'ITC', 'NESTLEIND', 'BRITANNIA', 'TATACONSUM', 'DABUR', 'GODREJCP', 'MARICO', 'COLPAL', 'PGHH', 'UBL', 'UNITDSPR', 'VBL', 'EMAMILTD', 'RADICO', 'PATANJALI'],
  Energy: ['RELIANCE', 'ONGC', 'BPCL', 'IOC', 'HINDPETRO', 'GAIL', 'PETRONET', 'IGL', 'MGL', 'GUJGASLTD', 'GSPL', 'OIL', 'COALINDIA'],
  Power: ['NTPC', 'POWERGRID', 'TATAPOWER', 'ADANIGREEN', 'ADANIPOWER', 'ADANIENSOL', 'JSWENERGY', 'NHPC', 'TORNTPOWER', 'SUZLON'],
  Metals: ['TATASTEEL', 'JSWSTEEL', 'HINDALCO', 'VEDL', 'JINDALSTEL', 'SAIL', 'NMDC', 'NATIONALUM', 'HINDCOPPER', 'JSL', 'APLAPOLLO', 'RATNAMANI'],
  CementInfra: ['ULTRACEMCO', 'GRASIM', 'AMBUJACEM', 'SHREECEM', 'ACC', 'DALBHARAT', 'JKCEMENT', 'RAMCOCEM', 'LT', 'ADANIPORTS', 'ADANIENT', 'GMRINFRA', 'CONCOR'],
  Realty: ['DLF', 'GODREJPROP', 'LODHA', 'OBEROIRLTY', 'PHOENIXLTD', 'PRESTIGE'],
  Consumer: ['TITAN', 'ASIANPAINT', 'BERGEPAINT', 'KANSAINER', 'PIDILITIND', 'HAVELLS', 'VOLTAS', 'WHIRLPOOL', 'CROMPTON', 'POLYCAB', 'KEI', 'DIXON', 'VGUARD', 'PAGEIND', 'BATAINDIA', 'TRENT', 'ABFRL', 'JUBLFOOD', 'INDHOTEL', 'IRCTC', 'INDIGO', 'ZOMATO', 'TTKPRESTIG', 'SUPREMEIND', 'ASTRAL'],
  Industrials: ['SIEMENS', 'ABB', 'BHEL', 'BEL', 'HAL', 'CUMMINSIND', 'HONAUT', 'HFCL'],
  Chemicals: ['UPL', 'PIIND', 'SRF', 'AARTIIND', 'ATUL', 'DEEPAKNTR', 'NAVINFLUOR', 'VINATIORGA', 'TATACHEM', 'GNFC', 'SUMICHEM', 'RAIN'],
  TelecomMedia: ['BHARTIARTL', 'IDEA', 'INDUSTOWER', 'TATACOMM', 'SUNTV', 'ZEEL'],
};
const SECTOR_OF = {};
for (const [sec, syms] of Object.entries(SECTORS)) syms.forEach(sym => { SECTOR_OF[sym] = sec; });
const sectorOf = (sym) => SECTOR_OF[sym] || null; // map mein nahi = koi sector limit nahi

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };

// IST ke hisaab se date/time (Vercel server UTC pe chalta hai)
const IST_MS = 5.5 * 60 * 60 * 1000;
const istDate = (ms) => new Date(ms + IST_MS).toISOString().split('T')[0];

// range: '1y' scan ke liye, '6mo' open signals check ke liye
// live=true (3 PM scan): aaj ki adhuri candle rakhi jaati hai aur uska volume poore din ke hisaab se scale hota hai
async function fetchCandles(symbol, range = '1y', live = false) {
  const sym = symbol.startsWith('^') ? symbol : symbol + '.NS';
  const res = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=${range}&interval=1d`,
    { headers: UA }
  );
  const data = await res.json();
  const result = data.chart?.result?.[0];
  if (!result) return null;
  const timestamps = result.timestamp || [];
  const quote = result.indicators?.quote?.[0] || {};
  const candles = timestamps
    .map((ts, i) => ({
      time: ts,
      date: istDate(ts * 1000),
      open: quote.open?.[i], high: quote.high?.[i],
      low: quote.low?.[i], close: quote.close?.[i], volume: quote.volume?.[i],
    }))
    .filter(c => c.close != null && c.high != null && c.low != null);

  // Market chal raha ho (3:45pm IST se pehle) to aaj ki adhuri candle hata do —
  // adhuri candle se galat entry, volume aur exit nikalte hain.
  const nowIst = new Date(Date.now() + IST_MS);
  const mins = nowIst.getUTCHours() * 60 + nowIst.getUTCMinutes();
  const todayIst = nowIst.toISOString().split('T')[0];
  if (candles.length && candles[candles.length - 1].date === todayIst && mins < 15 * 60 + 45) {
    if (!live) {
      candles.pop();
    } else if (mins < 15 * 60 + 30) {
      // Adhure din ka volume poore din ke andaaze mein badlo (9:15 se ab tak ke minutes / 375 total)
      const elapsed = Math.min(375, Math.max(30, mins - (9 * 60 + 15)));
      const last = candles[candles.length - 1];
      if (last.volume != null) last.volume = last.volume * (375 / elapsed);
    }
  }
  return candles;
}

// Market regime: Nifty 50-DMA ke upar = Bullish, neeche = Bearish (fail ho to null = filter off)
async function fetchMarketTrend(live = false) {
  try {
    if (USE_V7) return getMarketV7(await fetchCandles('^NSEI', '2y', false)); // v7: Nifty regime + RS ke liye (object)
    const candles = await fetchCandles('^NSEI', '1y', live);
    return getMarketTrend(candles);
  } catch {
    return null;
  }
}

const round2 = (x) => Number(x.toFixed(2));

// Volume ratio — technicalAnalysis.js ke volume formula jaisa (backtest me bhi yahi tha)
function volumeRatio(candles) {
  const n = candles.length;
  const vp = Math.min(20, n - 1);
  if (vp < 1) return 0;
  let sum = 0;
  for (let i = n - vp; i < n - 1; i++) sum += candles[i].volume || 0;
  const avg = sum / vp;
  return avg > 0 ? (candles[n - 1].volume || 0) / avg : 0;
}

// ---- Ek open signal ko daily candles pe chalao (Pine v7 jaisa: 40/30/30 booking) ----
// Rules: SL pehle check (same candle mein SL aur target dono ho to SL maana jata hai — conservative).
// T1 hit -> 40% book, SL entry pe (breakeven). T2 hit -> 30% book, SL T1 pe (profit lock).
// T3 hit -> baaki 30% book. SL / time-exit pe jo bacha ho poora close.
// Exit price level pe (SL/target), gap ho to open pe.
// EVAL_START
const BOOK_T1 = 0.4, BOOK_T2 = 0.3;   // baaki (30%) T3 / SL / time-exit par
function evaluateSignal(s, candles) {
  const dir = s.signal === 'LONG' ? 1 : -1;
  const entry = Number(s.entry_price);
  const sl = Number(s.stop_loss);
  const t1 = Number(s.target1), t2 = Number(s.target2), t3 = Number(s.target3);
  const risk = Number(s.risk_per_share) || Math.abs(entry - sl);
  if (!entry || !sl || !t1 || !risk) return null;

  const hitDown = (bar, lvl) => dir === 1 ? bar.low <= lvl : bar.high >= lvl;   // level ulta side pe touch
  const hitUp = (bar, lvl) => dir === 1 ? bar.high >= lvl : bar.low <= lvl;     // level seedhi side pe touch
  const gapFill = (bar, lvl) => {                                                // SL pe gap ho to open pe fill
    if (bar.open == null) return lvl;
    return dir === 1 ? Math.min(bar.open, lvl) : Math.max(bar.open, lvl);
  };

  let t1Hit = !!s.t1_hit, t2Hit = !!s.t2_hit;
  const startedT1 = t1Hit, startedT2 = t2Hit;
  let held = 0, exit = null;

  const bars = candles.filter(c => c.date > s.signal_date);
  for (const bar of bars) {
    held++;
    // Active stop: T1 se pehle SL, T1 ke baad entry (breakeven), T2 ke baad T1 (profit lock)
    const stop = t2Hit ? t1 : t1Hit ? entry : sl;
    if (hitDown(bar, stop)) {
      exit = { price: gapFill(bar, stop), reason: t2Hit ? 'lock_sl' : t1Hit ? 'trail_sl' : 'sl', date: bar.date };
      break;
    }
    if (!t1Hit && hitUp(bar, t1)) t1Hit = true;
    if (t1Hit && !t2Hit && t2 && hitUp(bar, t2)) t2Hit = true;
    if (t1Hit && t3 && hitUp(bar, t3)) { exit = { price: t3, reason: 't3', date: bar.date }; break; }
    if (held >= MAX_HOLD_DAYS) { exit = { price: bar.close, reason: 'time_exit', date: bar.date }; break; }
  }

  if (!exit) {
    if (t1Hit !== startedT1 || t2Hit !== startedT2) return { type: 'progress', t1_hit: t1Hit, t2_hit: t2Hit };
    return null;
  }

  const legR = (p) => dir * (p - entry) / risk;
  const w1 = t1Hit ? BOOK_T1 : 0;
  const w2 = t2Hit ? BOOK_T2 : 0;
  const grossR = w1 * legR(t1) + w2 * legR(t2) + (1 - w1 - w2) * legR(exit.price);
  const r = round2(grossR - (entry * COST_PCT) / risk);

  return {
    type: 'closed',
    status: r > 0 ? 'win' : 'loss',
    closed_price: round2(exit.price),
    exit_price: round2(exit.price),
    closed_date: exit.date,
    r_multiple: r,
    risk_per_share: round2(risk),
    close_reason: exit.reason,
    t1_hit: t1Hit,
    t2_hit: t2Hit,
    t3_hit: exit.reason === 't3',
    sl_hit: exit.reason === 'sl',
    pnl_pct: round2((r * risk / entry) * 100),
  };
}
// EVAL_END

// Purane open signals ka result check karo
async function checkOpenSignals() {
  const stats = { checked: 0, closed: 0, progressed: 0, errors: [] };
  const { data: openSignals } = await supabase
    .from('signal_tracking')
    .select('*')
    .eq('status', 'open');

  if (!openSignals || openSignals.length === 0) return stats;

  const uniqueSymbols = [...new Set(openSignals.map(s => s.stock_symbol))];
  const candleMap = {};
  const batchSize = 15;
  for (let i = 0; i < uniqueSymbols.length; i += batchSize) {
    await Promise.all(uniqueSymbols.slice(i, i + batchSize).map(async (sym) => {
      try { candleMap[sym] = await fetchCandles(sym, '6mo'); } catch { candleMap[sym] = null; }
    }));
  }

  for (const s of openSignals) {
    stats.checked++;
    const candles = candleMap[s.stock_symbol];
    if (!candles || candles.length === 0) continue;

    const result = evaluateSignal(s, candles);
    if (!result) continue;

    const { type, ...payload } = result;
    const { error } = await supabase.from('signal_tracking').update(payload).eq('id', s.id);
    if (error) { stats.errors.push(`${s.stock_symbol} update failed: ${error.message}`); continue; }
    if (type === 'closed') stats.closed++; else stats.progressed++;
  }
  return stats;
}

// NIFTY 200 scan karke naye signals banao — batch mein.
// Pehle saare strong signals ikattha hote hain, phir score se rank karke limits ke andar hi save hote hain:
// total open <= MAX_OPEN_TOTAL aur ek sector ke <= MAX_PER_SECTOR.
async function scanNewSignals(live = false, symbols = NIFTY_50) {
  const stats = {
    scanned: 0, strongRaw: 0, filteredOut: 0, strongFound: 0, signalsFound: 0,
    skippedDuplicate: 0, skippedSectorLimit: 0, skippedTotalLimit: 0,
    openAfter: 0, errors: [],
  };

  // v7 sirf CLOSED candle par signal deta hai (adhuri candle = repaint), isliye live hamesha false
  if (USE_V7) live = false;
  const marketTrend = USE_SIMPLE ? null : await fetchMarketTrend(live);
  stats.marketTrend = USE_SIMPLE ? 'n/a (Pine simple logic)' : USE_V7 ? (marketTrend ? marketTrend.regimeTxt : null) : marketTrend;
  if (USE_V7) stats.rejects = {};

  const candidates = [];
  const batchSize = 10;
  for (let i = 0; i < symbols.length; i += batchSize) {
    const batch = symbols.slice(i, i + batchSize);
    await Promise.all(batch.map(async (symbol) => {
      try {
        stats.scanned++;
        const candles = await fetchCandles(symbol, USE_V7 ? '2y' : '1y', live);
        if (!candles || candles.length < (USE_V7 ? 260 : 50)) return;

        if (USE_SIMPLE) {
          // Illiquid / penny stock ke signal kaam ke nahi — skip
          const tail = candles.slice(-20);
          const turnover = tail.reduce((a, c) => a + (c.close || 0) * (c.volume || 0), 0) / tail.length;
          if (!(candles[candles.length - 1].close >= SIMPLE_MIN_PRICE) || turnover < SIMPLE_MIN_TURNOVER) {
            stats.illiquid = (stats.illiquid || 0) + 1;
            return;
          }
        }

        const analysis = USE_SIMPLE ? analyzeSimple(candles) : USE_V7 ? analyzeSwingV7(candles, marketTrend, V7_PROFILE === 'balanced' ? CFG_BALANCED : undefined) : analyzeStock(candles, marketTrend);
        if (USE_V7 && analysis.reject && analysis.reject !== 'No setup') {
          stats.rejects[analysis.reject] = (stats.rejects[analysis.reject] || 0) + 1;   // setup bana par filter ne roka
        }
        if (analysis.error || !analysis.strongSignal) return;
        stats.strongRaw++;

        if (!USE_V7) {
          // EXPERIMENT filter (sirf purane scanner ke liye): LONG + 52w high ke paas + volume confirm
          if (ONLY_LONG && analysis.strongSignal !== 'LONG') { stats.filteredOut++; return; }
          const dist = Number(analysis.distFromHighPct);
          if (!(dist <= MAX_DIST_FROM_HIGH)) { stats.filteredOut++; return; }
          if (volumeRatio(candles) < MIN_VOL_RATIO) { stats.filteredOut++; return; }
        }

        const dirScore = analysis.strongSignal === 'LONG' ? analysis.longScore : analysis.shortScore;
        candidates.push({
          symbol,
          analysis,
          signalDate: candles[candles.length - 1].date,
          score: (Number(dirScore) || 0) * 1000 + (Number(analysis.adx) || 0),
        });
      } catch (e) {
        stats.errorCount = (stats.errorCount || 0) + 1;
        if (stats.errors.length < 10) stats.errors.push(`${symbol}: ${e.message}`);
      }
    }));
  }
  stats.strongFound = candidates.length;

  // Abhi kitne signals open hain aur kis sector ke
  const { data: openRows } = await supabase
    .from('signal_tracking')
    .select('stock_symbol')
    .eq('status', 'open');
  const openSymbols = new Set((openRows || []).map(r => r.stock_symbol));
  const sectorCount = {};
  for (const sym of openSymbols) {
    const sec = sectorOf(sym);
    if (sec) sectorCount[sec] = (sectorCount[sec] || 0) + 1;
  }

  // Sabse mazboot signal pehle
  candidates.sort((a, b) => b.score - a.score);

  for (const c of candidates) {
    if (openSymbols.has(c.symbol)) { stats.skippedDuplicate++; continue; }
    if (openSymbols.size >= MAX_OPEN_TOTAL) { stats.skippedTotalLimit++; continue; }
    const sec = sectorOf(c.symbol);
    if (sec && (sectorCount[sec] || 0) >= MAX_PER_SECTOR) { stats.skippedSectorLimit++; continue; }

    const a = c.analysis;
    const { error } = await supabase.from('signal_tracking').insert({
      stock_symbol: c.symbol,
      signal: a.strongSignal,
      entry_price: a.entry,
      stop_loss: a.stopLoss,
      target1: a.targets?.[0],
      target2: a.targets?.[1],
      target3: a.targets?.[2],
      risk_per_share: a.riskPerShare,
      // Signal usi candle ki date ka hai jis pe bana (aaj ki date nahi, weekend/holiday pe galat hota)
      signal_date: c.signalDate,
      status: 'open',
    });
    if (error) { stats.errors.push(`${c.symbol} insert failed: ${error.message}`); continue; }

    openSymbols.add(c.symbol);
    if (sec) sectorCount[sec] = (sectorCount[sec] || 0) + 1;
    stats.signalsFound++;
  }

  stats.openAfter = openSymbols.size;
  return stats;
}

export const config = {
  maxDuration: 60,
};

export default async function handler(req, res) {
  const auth = await isAuthorized(req);
  if (!auth.ok) {
    return res.status(401).json({ error: 'Unauthorized — ' + auth.reason });
  }

  if (!supabase) {
    return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY env var missing hai (Vercel > Settings > Environment Variables)' });
  }

  const today = istDate(Date.now());

  // ?mode=scan -> 3 PM scan: sirf naye signals (adhuri candle ke saath). Win/Loss check 4 PM pe hi hota hai.
  if (req.query?.mode === 'scan') {
    const scanOnly = await scanNewSignals(true);
    return res.status(200).json({ success: true, mode: 'scan', date: today, newSignalsScan: scanOnly });
  }

  // ?mode=all&chunk=N -> NSE ke saare stocks, 150-150 ke tukdon me (chain=1 ho to agla tukda khud chalta hai)
  if (req.query?.mode === 'all') {
    const chunk = Math.max(0, parseInt(req.query.chunk || '0', 10) || 0);
    const size = Math.min(300, Math.max(20, parseInt(req.query.size || String(CHUNK_SIZE), 10) || CHUNK_SIZE));
    const uni = await loadUniverse();
    const chunks = Math.ceil(uni.symbols.length / size);
    const part = uni.symbols.slice(chunk * size, (chunk + 1) * size);
    const stats = part.length ? await scanNewSignals(false, part) : null;
    if (req.query.chain === '1' && chunk + 1 < chunks) await triggerNext(req, chunk + 1, size);
    return res.status(200).json({ success: true, mode: 'all', date: today, chunk, chunks, total: uni.symbols.length, source: uni.source, newSignalsScan: stats });
  }

  // Default (4 PM): pehle purane open signals (SL/target/time-exit), phir naye signals
  const checkResults = await checkOpenSignals();
  let scanResults;
  if (USE_SIMPLE && ALL_NSE) {
    const uni = await loadUniverse();
    scanResults = await scanNewSignals(false, uni.symbols.slice(0, CHUNK_SIZE));
    scanResults.universe = { total: uni.symbols.length, source: uni.source };
    if (uni.symbols.length > CHUNK_SIZE) await triggerNext(req, 1, CHUNK_SIZE);
  } else {
    scanResults = await scanNewSignals();
  }

  return res.status(200).json({
    success: true,
    date: today,
    resultsChecked: checkResults,
    newSignalsScan: scanResults,
  });
}
