PulseTrade Simple Scanner — TradingView Pine "PulseTrade SR + Trend Pro" ka JS port.
// Daily candles par chalta hai. Signal sirf CLOSED candle par (repaint nahi).
//
// Setups (Pine jaisa):
//  1) ZONE_BREAKOUT : pivot se bana resistance/support zone toota + EMA trend saath + volume OK
//  2) 2ND_SWING     : 200 MA ke neeche (ya upar) 2 swing, chhoti bar, uska high/low toota
// SL = ATR x slMult (ya 2nd-swing me setup bar ka low), Targets = T1/T2/T3 = 1R / 2R / 3R

export const CFG_SIMPLE = {
  emaFast: 9, emaSlow: 21,
  pivotLen: 10, zoneMult: 0.5, maxZones: 4,
  atrLen: 14, slMult: 1.5, rStep: 1.0,
  useVol: true, volMult: 1.2, volLen: 20,
  useSwing: true, maLen: 200, touchTol: 0.5, awayMult: 1.5, smallMult: 0.8, maxWait: 10,
  allowShort: false,   // delivery me short nahi hota; true karoge to SHORT signal bhi aayenge
};

const r2 = (x) => Number(x.toFixed(2));

function smaArr(arr, n) {
  const out = new Array(arr.length).fill(null);
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    sum += arr[i] || 0;
    if (i >= n) sum -= arr[i - n] || 0;
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

function emaArr(arr, n) {
  const out = new Array(arr.length).fill(null);
  const a = 2 / (n + 1);
  let prev = null, sum = 0;
  for (let i = 0; i < arr.length; i++) {
    if (i < n - 1) { sum += arr[i]; continue; }
    if (i === n - 1) { sum += arr[i]; prev = sum / n; out[i] = prev; continue; }
    prev = a * arr[i] + (1 - a) * prev;
    out[i] = prev;
  }
  return out;
}

// Wilder RMA (Pine ta.rma / ta.atr / ta.rsi jaisa)
function rmaArr(arr, n) {
  const out = new Array(arr.length).fill(null);
  let prev = null, sum = 0;
  for (let i = 0; i < arr.length; i++) {
    if (i < n - 1) { sum += arr[i]; continue; }
    if (i === n - 1) { sum += arr[i]; prev = sum / n; out[i] = prev; continue; }
    prev = (prev * (n - 1) + arr[i]) / n;
    out[i] = prev;
  }
  return out;
}

function rsiArr(close, n) {
  const up = [0], dn = [0];
  for (let i = 1; i < close.length; i++) {
    const ch = close[i] - close[i - 1];
    up.push(Math.max(ch, 0));
    dn.push(Math.max(-ch, 0));
  }
  const ru = rmaArr(up, n), rd = rmaArr(dn, n);
  return close.map((_, i) => {
    if (ru[i] == null || rd[i] == null) return null;
    return rd[i] === 0 ? 100 : 100 - 100 / (1 + ru[i] / rd[i]);
  });
}

// Poori history par chalao — saare signal events + aakhri bar ki state wapas deta hai
export function simpleSignals(candles, cfg = CFG_SIMPLE) {
  const n = candles.length;
  const open = candles.map(c => c.open ?? c.close);
  const high = candles.map(c => c.high);
  const low = candles.map(c => c.low);
  const close = candles.map(c => c.close);
  const vol = candles.map(c => c.volume || 0);

  const tr = close.map((_, i) => i === 0
    ? high[0] - low[0]
    : Math.max(high[i] - low[i], Math.abs(high[i] - close[i - 1]), Math.abs(low[i] - close[i - 1])));
  const atr = rmaArr(tr, cfg.atrLen);
  const emaF = emaArr(close, cfg.emaFast);
  const emaS = emaArr(close, cfg.emaSlow);
  const ma = smaArr(close, cfg.maLen);
  const volAvg = smaArr(vol, cfg.volLen);
  const rsi = rsiArr(close, 14);

  const pl = cfg.pivotLen;
  const isPivotHigh = (c) => { for (let k = c - pl; k <= c + pl; k++) { if (k === c) continue; if (k < c ? high[k] > high[c] : high[k] >= high[c]) return false; } return true; };
  const isPivotLow  = (c) => { for (let k = c - pl; k <= c + pl; k++) { if (k === c) continue; if (k < c ? low[k] < low[c] : low[k] <= low[c]) return false; } return true; };

  let resBoxes = [], supBoxes = [];            // { top, bottom }
  let lSwings = 0, lAway = true, lSetHigh = null, lSetLow = null, lSetBar = 0;
  let sSwings = 0, sAway = true, sSetHigh = null, sSetLow = null, sSetBar = 0;
  let lastResBreak = -999, lastSupBreak = -999;
  const events = [];
  let last = {};

  for (let i = 0; i < n; i++) {
    if (atr[i] == null) continue;
    const A = atr[i];

    // ---- S/R zones (pivot confirm hone par) ----
    if (i >= 2 * pl) {
      const c = i - pl;
      if (isPivotHigh(c)) {
        resBoxes.push({ top: high[c], bottom: high[c] - A * cfg.zoneMult });
        if (resBoxes.length > cfg.maxZones) resBoxes.shift();
      }
      if (isPivotLow(c)) {
        supBoxes.push({ top: low[c] + A * cfg.zoneMult, bottom: low[c] });
        if (supBoxes.length > cfg.maxZones) supBoxes.shift();
      }
    }

    let resBreak = false, supBreak = false;
    for (let k = resBoxes.length - 1; k >= 0; k--) {
      const b = resBoxes[k];
      if (i > 0 && close[i] > b.top && close[i - 1] <= b.top) { resBreak = true; resBoxes.splice(k, 1); }
    }
    for (let k = supBoxes.length - 1; k >= 0; k--) {
      const b = supBoxes[k];
      if (i > 0 && close[i] < b.bottom && close[i - 1] >= b.bottom) { supBreak = true; supBoxes.splice(k, 1); }
    }
    if (resBreak) lastResBreak = i;
    if (supBreak) lastSupBreak = i;

    // ---- 2nd Swing (200 MA) ----
    let swBuy = false, swSell = false, swBuySL = null, swSellSL = null;
    if (cfg.useSwing && ma[i] != null) {
      const M = ma[i];
      const tol = A * cfg.touchTol, awayDist = A * cfg.awayMult;
      const smallBar = (high[i] - low[i]) < A * cfg.smallMult;

      // Long side (price MA ke neeche)
      if (lSetHigh != null && i > lSetBar) {
        if (close[i] > lSetHigh) { swBuy = true; swBuySL = lSetLow; lSetHigh = lSetLow = null; }
        else if (close[i] < lSetLow || i - lSetBar > cfg.maxWait) { lSetHigh = lSetLow = null; }
      }
      if (close[i] > M + tol) { lSwings = 0; lAway = true; lSetHigh = lSetLow = null; }
      else {
        if (close[i] < M - awayDist) lAway = true;
        const lTouch = high[i] >= M - tol && close[i] < M;
        if (lTouch && lAway) { lSwings++; lAway = false; }
        if (lSwings >= 2 && lTouch && close[i] < open[i] && smallBar && lSetHigh == null) { lSetHigh = high[i]; lSetLow = low[i]; lSetBar = i; }
      }

      // Short side (price MA ke upar)
      if (sSetLow != null && i > sSetBar) {
        if (close[i] < sSetLow) { swSell = true; swSellSL = sSetHigh; sSetHigh = sSetLow = null; }
        else if (close[i] > sSetHigh || i - sSetBar > cfg.maxWait) { sSetHigh = sSetLow = null; }
      }
      if (close[i] < M - tol) { sSwings = 0; sAway = true; sSetHigh = sSetLow = null; }
      else {
        if (close[i] > M + awayDist) sAway = true;
        const sTouch = low[i] <= M + tol && close[i] > M;
        if (sTouch && sAway) { sSwings++; sAway = false; }
        if (sSwings >= 2 && sTouch && close[i] > open[i] && smallBar && sSetLow == null) { sSetHigh = high[i]; sSetLow = low[i]; sSetBar = i; }
      }
    }

    // ---- Filters ----
    const bull = emaF[i] != null && emaS[i] != null && emaF[i] > emaS[i];
    const bear = emaF[i] != null && emaS[i] != null && emaF[i] < emaS[i];
    const volOk = !cfg.useVol || (volAvg[i] != null && vol[i] > volAvg[i] * cfg.volMult);

    const confBuy = resBreak && bull && volOk;
    const confSell = supBreak && bear && volOk;
    const goLong = confBuy || swBuy;
    const goShort = confSell || swSell;

    // ---- Score (0-100, Pine dashboard jaisa weighted) ----
    const aboveMa = ma[i] != null && close[i] > ma[i];
    const belowMa = ma[i] != null && close[i] < ma[i];
    const buyScore = (bull ? 20 : 0) + (aboveMa ? 20 : 0) + (volOk ? 15 : 0) + (i - lastResBreak <= 2 ? 25 : 0) + (rsi[i] > 50 ? 20 : 0);
    const sellScore = (bear ? 20 : 0) + (belowMa ? 20 : 0) + (volOk ? 15 : 0) + (i - lastSupBreak <= 2 ? 25 : 0) + (rsi[i] != null && rsi[i] < 50 ? 20 : 0);

    const mk = (side, setup, slOverride) => {
      const dir = side === 'LONG' ? 1 : -1;
      const entry = close[i];
      let sl = entry - dir * A * cfg.slMult;
      if (slOverride != null && (dir === 1 ? slOverride < entry : slOverride > entry)) sl = slOverride;
      const risk = Math.abs(entry - sl);
      if (!(risk > 0)) return;
      events.push({
        i, date: candles[i].date, side, setup,
        entry: r2(entry), stopLoss: r2(sl), riskPerShare: r2(risk),
        targets: [1, 2, 3].map(k => r2(entry + dir * risk * cfg.rStep * k)),
        score: side === 'LONG' ? buyScore : sellScore,
      });
    };
    if (goLong) mk('LONG', swBuy ? '2ND_SWING' : 'ZONE_BREAKOUT', swBuy ? swBuySL : null);
    if (goShort) mk('SHORT', swSell ? '2ND_SWING' : 'ZONE_BREAKOUT', swSell ? swSellSL : null);

    last = { resBreak, supBreak, bull, bear, volOk, buyScore, sellScore, swSetupArmed: lSetHigh != null };
  }
  return { events, last };
}

// Scanner ke liye: aakhri (closed) candle par signal hai ya nahi
export function analyzeSimple(candles, cfg = CFG_SIMPLE) {
  const n = candles.length;
  if (n < cfg.maLen + 20) return { error: 'Kam candles' };
  const { events, last } = simpleSignals(candles, cfg);
  const ev = events.filter(e => e.i === n - 1 && (e.side === 'LONG' || cfg.allowShort))
    .sort((a, b) => (a.setup === '2ND_SWING' ? -1 : 1))[0];
  if (ev) {
    return {
      strongSignal: ev.side,
      setup: ev.setup,
      entry: ev.entry,
      stopLoss: ev.stopLoss,
      targets: ev.targets,
      riskPerShare: ev.riskPerShare,
      longScore: ev.side === 'LONG' ? ev.score : 0,
      shortScore: ev.side === 'SHORT' ? ev.score : 0,
      adx: 0,
      reject: null,
    };
  }
  let reject = 'No setup';
  if (last.resBreak && !last.bull) reject = 'Breakout par EMA trend bearish';
  else if (last.resBreak && last.bull && !last.volOk) reject = 'Breakout par volume kam';
  return { strongSignal: null, reject };
      }
