// PulseTrade Swing Scanner v7 — Pine Script v7 ka JavaScript port.
// Long-only, 3 setups: BREAKOUT, RETEST, RECOVERY (priority B > T > R).
// Signal hamesha LAST completed daily candle par banta hai (non-repainting).
//
// Use:
//   import { analyzeSwingV7, getMarketV7 } from './pulseSwingV7.js';
//   const market = getMarketV7(niftyCandles);                // ^NSEI, kam se kam ~2 saal ki daily candles
//   const a = analyzeSwingV7(stockCandles, market);          // stock ki kam se kam ~2 saal ki daily candles
//   if (a.strongSignal === 'LONG') { ...a.entry, a.stopLoss, a.targets, a.riskPerShare... }
//
// Candle format: { date:'YYYY-MM-DD', open, high, low, close, volume }

// ============================== CONFIG (Pine inputs jaisa) ===================
export const CFG = {
  emaFast: 20, emaMid: 50, emaSlow: 200,
  rsiLen: 14, adxLen: 14, volLen: 20, atrLen: 14, pvLen: 5,
  // Breakout
  useBreakout: true, brkLen: 20, volMultB: 1.5, rsiMinB: 55, rsiMaxB: 80, adxMinB: 20,
  maxExtB: 3.0, brkMarginATR: 0.1, maxWickB: 0.35,
  // Retest
  useRetest: true, retestWin: 10, retZoneATR: 0.5, retInvalATR: 1.0, rsiMinT: 45, adxMinT: 18,
  // Recovery
  useRecovery: true, fallLook: 252, ddLook: 60, fallPct: 30, fallNowMin: 15,
  crossWin: 10, volMultR: 1.3, adxMinR: 15, maxExtR: 2.5, useDiv: true, pivMaxAge: 40,   // swing low itne bars se purana na ho
  // Filters
  useWeekly: true, useMarket: true, marketMode: 'block_bearish', // 'off' | 'block_bearish' | 'bullish_only'
  useRS: true, rsAsGate: true,   // rsAsGate=false => RS sirf score mein ginti hoti hai, signal nahi rokti
  rsLen: 55, minTurnover: 10000000, minScore: 65,
  // Entry / SL / targets
  entryMode: 'close',          // 'close' = signal candle ka close (tracking ke liye), 'stop' = high + buffer (Pine ka buy-stop)
  entryBuf: 0.05,              // buy-stop buffer (ATR x)
  brkSlLen: 10, recSlLen: 15, slBuf: 0.3, minStopATR: 1.0, maxStopATR: 3.5, maxRiskPct: 8,
  rr: [2, 3, 4], rrMin: 2,
  tick: 0.05,
};

// BALANCED profile: thode zyada signal (live tracking mein 2-3 hafte test karo).
// Mukhya filters (trend, volume, market regime, weekly, R:R, SL) wahi sakht rehte hain.
export const CFG_BALANCED = { ...CFG, minScore: 60, rsAsGate: false, minTurnover: 5000000 };

const roundTick = (x, t = CFG.tick) => Number((Math.round(x / t) * t).toFixed(2));
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

// ============================== INDICATORS ===================================
function sma(a, len) {
  const out = new Array(a.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i];
    if (i >= len) sum -= a[i - len];
    if (i >= len - 1) out[i] = sum / len;
  }
  return out;
}

function ema(a, len) {
  const k = 2 / (len + 1);
  const out = new Array(a.length).fill(NaN);
  let prev = NaN, sum = 0, cnt = 0;
  for (let i = 0; i < a.length; i++) {
    if (!isNum(a[i])) continue;
    if (!isNum(prev)) {
      sum += a[i]; cnt++;
      if (cnt === len) { prev = sum / len; out[i] = prev; }
    } else {
      prev = a[i] * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

function rma(a, len) {
  const out = new Array(a.length).fill(NaN);
  let prev = NaN, sum = 0, cnt = 0;
  for (let i = 0; i < a.length; i++) {
    if (!isNum(a[i])) continue;
    if (!isNum(prev)) {
      sum += a[i]; cnt++;
      if (cnt === len) { prev = sum / len; out[i] = prev; }
    } else {
      prev = (prev * (len - 1) + a[i]) / len;
      out[i] = prev;
    }
  }
  return out;
}

function rsiSeries(c, len) {
  const up = new Array(c.length).fill(NaN), dn = new Array(c.length).fill(NaN);
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    up[i] = d > 0 ? d : 0;
    dn[i] = d < 0 ? -d : 0;
  }
  const au = rma(up, len), ad = rma(dn, len);
  return c.map((_, i) => {
    if (!isNum(au[i]) || !isNum(ad[i])) return NaN;
    return ad[i] === 0 ? 100 : 100 - 100 / (1 + au[i] / ad[i]);
  });
}

function atrSeries(h, l, c, len) {
  const tr = new Array(c.length).fill(NaN);
  for (let i = 1; i < c.length; i++) {
    tr[i] = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
  }
  return { atr: rma(tr, len), tr };
}

function dmiSeries(h, l, c, len) {
  const n = c.length;
  const plus = new Array(n).fill(NaN), minus = new Array(n).fill(NaN);
  const { tr } = atrSeries(h, l, c, len);
  for (let i = 1; i < n; i++) {
    const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
    plus[i] = up > dn && up > 0 ? up : 0;
    minus[i] = dn > up && dn > 0 ? dn : 0;
  }
  const trR = rma(tr, len), pR = rma(plus, len), mR = rma(minus, len);
  const diPlus = new Array(n).fill(NaN), diMinus = new Array(n).fill(NaN), dx = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (!isNum(trR[i]) || trR[i] === 0) continue;
    diPlus[i] = 100 * pR[i] / trR[i];
    diMinus[i] = 100 * mR[i] / trR[i];
    const s = diPlus[i] + diMinus[i];
    dx[i] = s === 0 ? 0 : 100 * Math.abs(diPlus[i] - diMinus[i]) / s;
  }
  return { diPlus, diMinus, adx: rma(dx, len) };
}

function macdSeries(c, f = 12, s = 26, sig = 9) {
  const ef = ema(c, f), es = ema(c, s);
  const line = c.map((_, i) => (isNum(ef[i]) && isNum(es[i]) ? ef[i] - es[i] : NaN));
  const signal = ema(line, sig);
  const hist = line.map((v, i) => (isNum(v) && isNum(signal[i]) ? v - signal[i] : NaN));
  return { line, signal, hist };
}

const highest = (a, end, len) => { let m = -Infinity; for (let i = Math.max(0, end - len + 1); i <= end; i++) if (a[i] > m) m = a[i]; return m; };
const lowest = (a, end, len) => { let m = Infinity; for (let i = Math.max(0, end - len + 1); i <= end; i++) if (a[i] < m) m = a[i]; return m; };
const roc = (c, i, len) => (i >= len && c[i - len] > 0 ? (c[i] - c[i - len]) / c[i - len] * 100 : NaN);

// ISO hafte ki Monday date (YYYY-MM-DD) — weekly candles banane ke liye
function weekKey(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = (dt.getUTCDay() + 6) % 7; // Monday=0
  dt.setUTCDate(dt.getUTCDate() - dow);
  return dt.toISOString().split('T')[0];
}

// Pine jaisa: weekly values sirf PICHLE COMPLETED hafte tak (current hafta shamil nahi) => future leak nahi
function weeklyPrev(candles) {
  const weeks = [];
  let lastKey = null;
  for (const c of candles) {
    const k = weekKey(c.date);
    if (k !== lastKey) { weeks.push({ key: k, close: c.close }); lastKey = k; }
    else weeks[weeks.length - 1].close = c.close;
  }
  weeks.pop(); // current hafta hatao
  const wc = weeks.map(w => w.close);
  const e20 = ema(wc, 20), e50 = ema(wc, 50), r = rsiSeries(wc, 14);
  const i = wc.length - 1;
  return { close: wc[i], ema20: e20[i], ema50: e50[i], rsi: r[i] };
}

// ============================== MARKET REGIME ================================
// Nifty (^NSEI) candles se: Bullish / Sideways / Bearish + ROC (relative strength ke liye)
export function getMarketV7(idxCandles, cfg = CFG) {
  if (!idxCandles || idxCandles.length < 210) return null;
  const c = idxCandles.map(x => x.close);
  const e50 = ema(c, 50), e200 = ema(c, 200);
  const i = c.length - 1;
  if (!isNum(e50[i]) || !isNum(e200[i])) return null;
  const regime = (c[i] > e50[i] && e50[i] > e200[i]) ? 2 : (c[i] < e200[i] ? 0 : 1);
  return {
    regime,
    regimeTxt: regime === 2 ? 'Bullish' : regime === 1 ? 'Sideways' : 'Bearish',
    roc: roc(c, i, cfg.rsLen),
    // purani site-style compatibility (getMarketTrend jaisa)
    trend: regime === 0 ? 'Bearish' : 'Bullish',
  };
}

// ============================== MAIN ANALYSIS ================================
export function analyzeSwingV7(candles, market = null, cfg = CFG) {
  if (!candles || candles.length < 260) return { error: 'Insufficient data (kam se kam ~2 saal ki daily candles chahiye)' };

  const n = candles.length;
  const O = candles.map(x => x.open), H = candles.map(x => x.high), L = candles.map(x => x.low);
  const C = candles.map(x => x.close), V = candles.map(x => x.volume || 0);
  const t = n - 1;

  const ema20 = ema(C, cfg.emaFast), ema50 = ema(C, cfg.emaMid), ema200 = ema(C, cfg.emaSlow);
  const rsi = rsiSeries(C, cfg.rsiLen);
  const { line: macdL, signal: macdS, hist: macdH } = macdSeries(C);
  const { diPlus, diMinus, adx } = dmiSeries(H, L, C, cfg.adxLen);
  const volSma = sma(V, cfg.volLen);
  const { atr: atrArr } = atrSeries(H, L, C, cfg.atrLen);
  const atr = atrArr[t];
  if (![ema20[t], ema50[t], ema200[t], rsi[t], macdL[t], macdS[t], adx[t], atr].every(isNum)) {
    return { error: 'Indicators ready nahi (data kam)' };
  }

  // ---- Swing pivots (pvLen bars baad confirm) + RSI pivot low par ----
  const pv = cfg.pvLen;
  let lastPH = NaN, prevPH = NaN, lastPL = NaN, prevPL = NaN, lastPLr = NaN, prevPLr = NaN, lastPLbar = NaN;
  for (let i = pv * 2; i <= t; i++) {
    const p = i - pv; // pivot candidate
    let isH = true, isL = true;
    for (let k = 1; k <= pv; k++) {
      if (!(H[p] > H[p - k]) || !(H[p] >= H[p + k])) isH = false;
      if (!(L[p] < L[p - k]) || !(L[p] <= L[p + k])) isL = false;
    }
    if (isH) { prevPH = lastPH; lastPH = H[p]; }
    if (isL) { prevPL = lastPL; lastPL = L[p]; prevPLr = lastPLr; lastPLr = rsi[p]; lastPLbar = p; }
  }

  // ---- Per-bar helper values ----
  const volRatioAt = (i) => (isNum(volSma[i]) && volSma[i] > 0 ? V[i] / volSma[i] : 0);
  const bodyPosAt = (i) => (H[i] - L[i] > 0 ? (C[i] - L[i]) / (H[i] - L[i]) : 0.5);
  const brkLvlAt = (i) => highest(H, i - 1, cfg.brkLen);
  const trendBAt = (i) => C[i] > ema20[i] && ema20[i] > ema50[i] && ema50[i] > ema200[i] && ema50[i] > ema50[i - 5];

  // ---- Retest state (breakout level yaad rakho) — last bar se pehle tak chalao ----
  let retLvl = NaN, retBar = NaN;
  for (let i = cfg.emaSlow; i < t; i++) {
    const brkNowI = C[i] > brkLvlAt(i);
    const marginI = C[i] >= brkLvlAt(i) + cfg.brkMarginATR * atrArr[i];
    if (brkNowI && marginI && trendBAt(i) && volRatioAt(i) >= cfg.volMultB && !isNum(retBar)) { retLvl = brkLvlAt(i); retBar = i; }
    else if (isNum(retBar) && (C[i] < retLvl - cfg.retInvalATR * atrArr[i] || i - retBar > cfg.retestWin)) { retBar = NaN; retLvl = NaN; }
  }

  // ---- Weekly (pichla completed hafta) ----
  const wk = weeklyPrev(candles);
  const wkOkB = !cfg.useWeekly || (isNum(wk.ema50) && wk.close > wk.ema20 && wk.ema20 > wk.ema50);
  const wkOkR = !cfg.useWeekly || (isNum(wk.ema20) && (wk.close > wk.ema20 || wk.rsi > 50));

  // ============ SETUP 1: STRONG BREAKOUT ============
  const brkLvl = brkLvlAt(t);
  const volRatio = volRatioAt(t), bodyPos = bodyPosAt(t), rng = H[t] - L[t];
  const trendB = trendBAt(t);
  const brkNow = C[t] > brkLvl;
  const marginB = C[t] >= brkLvl + cfg.brkMarginATR * atr;
  const volB = volRatio >= cfg.volMultB;
  const rsiB = rsi[t] >= cfg.rsiMinB && rsi[t] <= cfg.rsiMaxB;
  const macdB = macdL[t] > macdS[t] && macdH[t] > 0;
  const adxB = adx[t] >= cfg.adxMinB && diPlus[t] > diMinus[t];
  const candleB = C[t] > O[t] && bodyPos >= 0.6 && rng > 0 && (H[t] - C[t]) / rng <= cfg.maxWickB;
  const extB = (C[t] - ema20[t]) <= cfg.maxExtB * atr;
  const patB = cfg.useBreakout && trendB && brkNow && marginB && volB && rsiB && macdB && adxB && candleB && extB && wkOkB;

  // ============ SETUP 2: RETEST ============
  const retActive = isNum(retBar) && (t - retBar) >= 1 && (t - retBar) <= cfg.retestWin;
  const retZone = retActive && isNum(retLvl) && L[t] <= retLvl + cfg.retZoneATR * atr && C[t] > retLvl && C[t] > ema20[t];
  const trendT = C[t] > ema50[t] && ema20[t] > ema50[t] && ema50[t] > ema200[t];
  const rsiT = rsi[t] >= cfg.rsiMinT && rsi[t] <= 70;
  const macdT = macdL[t] > macdS[t];
  const adxT = adx[t] >= cfg.adxMinT && diPlus[t] > diMinus[t];
  const volT = volRatio >= 0.8;
  const candleT = C[t] > O[t] && bodyPos >= 0.5;
  const patT = cfg.useRetest && retZone && trendT && rsiT && macdT && adxT && volT && candleT && wkOkB;

  // ============ SETUP 3: FALLEN STOCK RECOVERY ============
  const hi252 = highest(H, t, cfg.fallLook);
  const hiPrev = highest(H, t - 1, cfg.fallLook);
  const lowDD = lowest(L, t, cfg.ddLook);
  const ddLow = hi252 > 0 ? (hi252 - lowDD) / hi252 * 100 : 0;
  const ddNow = hi252 > 0 ? (hi252 - C[t]) / hi252 * 100 : 0;
  const fallen = ddLow >= cfg.fallPct && ddNow >= cfg.fallNowMin;
  const pivFresh = isNum(lastPLbar) && (t - lastPLbar) <= cfg.pivMaxAge;   // purane swing low se galat signal nahi
  const higherLow = pivFresh && isNum(lastPL) && isNum(prevPL) && lastPL > prevPL;
  const bullDiv = pivFresh && isNum(lastPL) && isNum(prevPL) && isNum(lastPLr) && isNum(prevPLr) && lastPL < prevPL && lastPLr > prevPLr;
  const baseOk = higherLow || (cfg.useDiv && bullDiv);
  const reclaim = C[t] > ema20[t] && C[t] > ema50[t] && ema20[t] > ema20[t - 3];
  // EMA50 reclaim kitne bars pehle hua
  let barsX = NaN;
  for (let i = t; i >= Math.max(1, t - 60); i--) {
    if (C[i] > ema50[i] && C[i - 1] <= ema50[i - 1]) { barsX = t - i; break; }
  }
  const crossOk = isNum(barsX) && barsX <= cfg.crossWin;
  let xBars = NaN; // EMA20 ne EMA50 ko upar cross kiya
  for (let i = t; i >= Math.max(1, t - 60); i--) {
    if (ema20[i] > ema50[i] && ema20[i - 1] <= ema50[i - 1]) { xBars = t - i; break; }
  }
  const xOk = isNum(xBars) && xBars <= cfg.crossWin && ema20[t] > ema50[t];
  const rsiLow15 = lowest(rsi.map(v => (isNum(v) ? v : Infinity)), t, 15);
  const rsiR = rsi[t] > 50 && rsi[t] > rsi[t - 1] && rsiLow15 < 40;
  const macdR = macdL[t] > macdS[t] && macdH[t] > macdH[t - 1];
  const adxR = diPlus[t] > diMinus[t] && adx[t] >= cfg.adxMinR;
  const volR = volRatio >= cfg.volMultR;
  const candleR = C[t] > O[t] && bodyPos >= 0.6;
  const extR = (C[t] - ema20[t]) <= cfg.maxExtR * atr;
  const patR = cfg.useRecovery && fallen && baseOk && reclaim && crossOk && rsiR && macdR && adxR && volR && candleR && extR && wkOkR;

  const setupId = patB ? 1 : patT ? 2 : patR ? 3 : 0;
  const setupName = setupId === 1 ? 'BREAKOUT' : setupId === 2 ? 'RETEST' : setupId === 3 ? 'RECOVERY' : null;

  // ============ GATES: market, RS, liquidity ============
  const mk = market; // getMarketV7() ka result ya null
  const mktOk = !cfg.useMarket || cfg.marketMode === 'off' ||
    (mk && (cfg.marketMode === 'block_bearish' ? mk.regime !== 0 : mk.regime === 2)); // data na mile => block (Pine jaisa fail-closed)
  const stockRoc = roc(C, t, cfg.rsLen);
  const rsOk = !cfg.useRS || (mk && isNum(mk.roc) && isNum(stockRoc) && stockRoc > mk.roc);
  const liqOk = cfg.minTurnover <= 0 || (C[t] * (volSma[t] || 0) >= cfg.minTurnover);

  // ============ ENTRY / SL / TARGETS ============
  const buyStop = roundTick(H[t] + cfg.entryBuf * atr);
  const entry = cfg.entryMode === 'stop' ? buyStop : roundTick(C[t]);
  const viewId = setupId || (fallen ? 3 : retActive ? 2 : 1);
  const lowBrk = lowest(L, t, cfg.brkSlLen), lowRec = lowest(L, t, cfg.recSlLen);
  const plValid = isNum(lastPL) && lastPL < C[t] ? lastPL : lowBrk;
  const slBase = viewId === 3 ? lowRec : Math.max(plValid, lowBrk);
  const slTech = slBase - cfg.slBuf * atr;
  const stopLoss = roundTick(Math.min(slTech, entry - cfg.minStopATR * atr));
  const risk = entry - stopLoss;
  const riskPct = entry > 0 ? risk / entry * 100 : 0;
  const riskATR = atr > 0 ? risk / atr : 0;
  const targets = cfg.rr.map(r => roundTick(entry + r * risk));

  // Nearest resistance (swing highs, 50-bar high, EMA200, 52w high) — entry ke upar
  const hi50 = highest(H, t - 1, 50);
  let nearestRes = NaN;
  for (const lv of [lastPH, prevPH, hi50, ema200[t], hiPrev]) {
    if (isNum(lv) && lv > entry && (!isNum(nearestRes) || lv < nearestRes)) nearestRes = lv;
  }
  const roomR = !isNum(nearestRes) ? 99 : risk > 0 ? (nearestRes - entry) / risk : 0;

  // ============ SCORE (0-100, normalized) ============
  const fTrend = viewId === 3
    ? (C[t] > ema20[t] ? 0.3 : 0) + (C[t] > ema50[t] ? 0.3 : 0) + (ema20[t] > ema20[t - 3] ? 0.2 : 0) + (higherLow ? 0.2 : 0)
    : (C[t] > ema20[t] ? 0.25 : 0) + (ema20[t] > ema50[t] ? 0.25 : 0) + (ema50[t] > ema200[t] ? 0.25 : 0) + (ema50[t] > ema50[t - 5] ? 0.25 : 0);
  const fVol = viewId === 2 ? (volRatio >= 1 ? 1 : 0.5) : clamp01(volRatio - 1);
  const r = rsi[t];
  const fRsi = viewId === 3 ? (r >= 50 && r <= 65 ? 1 : r > 65 && r <= 75 ? 0.6 : 0)
    : viewId === 2 ? (r >= 50 && r <= 65 ? 1 : 0.5)
    : (r >= 60 && r <= 75 ? 1 : r >= 55 && r <= 80 ? 0.6 : 0);
  const fMacd = (macdL[t] > macdS[t] ? 0.5 : 0) + (macdH[t] > macdH[t - 1] ? 0.3 : 0) + (macdL[t] > 0 ? 0.2 : 0);
  const fAdx = clamp01((adx[t] - 15) / 20) * 0.6 + (diPlus[t] > diMinus[t] ? 0.4 : 0);
  const fWeek = viewId === 3
    ? (wk.close > wk.ema20 ? 0.5 : 0) + (wk.rsi > 50 ? 0.5 : 0)
    : (wk.close > wk.ema20 ? 0.4 : 0) + (wk.ema20 > wk.ema50 ? 0.3 : 0) + (wk.rsi > 55 ? 0.3 : 0);
  const fRoom = viewId === 3
    ? 0.5 * clamp01((roomR - 1) / 3) + 0.5 * clamp01((ddLow - cfg.fallPct) / 30)
    : clamp01((roomR - 1) / 3);
  const fCandle = clamp01(bodyPos) * 0.6 + (C[t] > O[t] ? 0.4 : 0);
  const fRS = !(mk && isNum(mk.roc) && isNum(stockRoc)) ? 0 : stockRoc > mk.roc ? 0.5 + 0.5 * clamp01((stockRoc - mk.roc) / 20) : 0;
  const fMkt = !mk ? 0 : mk.regime === 2 ? 1 : mk.regime === 1 ? 0.5 : 0;
  const fX = xOk ? 1 : bullDiv ? 0.7 : 0;

  const parts = [
    [15, fTrend], [12, fVol], [8, fRsi], [8, fMacd], [12, fAdx],
    [cfg.useWeekly ? 12 : 0, fWeek], [10, fRoom], [8, fCandle],
    [cfg.useRS ? 8 : 0, fRS], [cfg.useMarket && cfg.marketMode !== 'off' ? 7 : 0, fMkt], [5, fX],
  ];
  const wSum = parts.reduce((s, p) => s + p[0], 0);
  const score = wSum > 0 ? 100 * parts.reduce((s, p) => s + p[0] * p[1], 0) / wSum : 0;
  const grade = score >= 85 ? 'A+' : score >= 75 ? 'A' : score >= 65 ? 'B' : 'C';

  // ============ VALIDATION ============
  const riskOk = risk > 0 && riskPct <= cfg.maxRiskPct && riskATR <= cfg.maxStopATR;
  const roomOk = roomR >= cfg.rrMin;
  const scoreOk = score >= cfg.minScore;

  let reject = null;
  if (!setupId) reject = 'No setup';
  else if (!mktOk) reject = 'Market ' + (mk ? mk.regimeTxt : 'data NA');
  else if (cfg.rsAsGate && !rsOk) reject = 'RS weak/NA';
  else if (!liqOk) reject = 'Liquidity kam';
  else if (!riskOk) reject = 'SL wide/tight';
  else if (!roomOk) reject = 'Resistance paas';
  else if (!scoreOk) reject = 'Score kam';

  const strongSignal = setupId && !reject ? 'LONG' : null;
  const week52High = Math.max(...C.slice(-252));

  return {
    // --- auto-scan-signals.js jis shape ki ummeed karta hai ---
    strongSignal,
    signal: strongSignal,
    entry, stopLoss, targets,
    riskPerShare: Number(risk.toFixed(2)),
    targetR: cfg.rr,
    longScore: Math.round(score),
    shortScore: 0,
    adx: Math.round(adx[t]),
    distFromHighPct: (((week52High - C[t]) / week52High) * 100).toFixed(1),
    rsi: Math.round(rsi[t]),
    lastClose: C[t],
    atr,
    // --- v7 ki extra detail (UI / debugging ke liye) ---
    setup: setupName, score: Math.round(score), grade, reject,
    buyStop, riskPct: Number(riskPct.toFixed(2)), roomR: Number(Math.min(roomR, 99).toFixed(2)),
    market: mk ? mk.regimeTxt : 'N/A', relativeStrength: rsOk, liquidity: liqOk,
    checks: {
      breakout: { trend: trendB, brk: brkNow, margin: marginB, vol: volB, rsi: rsiB, macd: macdB, adx: adxB, candle: candleB, ext: extB, weekly: wkOkB },
      retest: { zone: retZone, trend: trendT, rsi: rsiT, macd: macdT, adx: adxT, vol: volT, candle: candleT },
      recovery: { fallen, baseOk, reclaim, crossOk, rsi: rsiR, macd: macdR, adx: adxR, vol: volR, candle: candleR, weekly: wkOkR },
    },
  };
}
