export type MarketRegimeType = 'TENDENCIA' | 'RANGO' | 'TRANSICIÓN';
export type LeaderEngineType = 'BREAKOUT' | 'GRID_DCA' | 'ESPERAR';
export type RegimeSignalAction = 'LONG' | 'SHORT' | 'HOLD';

export interface OhlcvCandle {
  time?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface RegimeEvaluation {
  coin: string;
  regime: MarketRegimeType;
  previousRegime: MarketRegimeType | null;
  hysteresisApplied: boolean;
  leaderEngine: LeaderEngineType;
  gridPaused: boolean;
  breakoutPaused: boolean;
  dcaConfirmationOnly: boolean;
  action: RegimeSignalAction;
  adx14: number;
  plusDi14: number;
  minusDi14: number;
  ema50_4h: number;
  bbWidth: number;
  bbUpper: number;
  bbLower: number;
  bbMiddle: number;
  donchianHigh: number;
  donchianLow: number;
  rsi14: number;
  volumeRatio: number;
  telemetryText: string;
  updatedAt: number;
}

function computeRsi14(candles: OhlcvCandle[]): number {
  if (candles.length < 15) return 50;
  const changes: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    changes.push(candles[i].close - candles[i - 1].close);
  }
  let avgGain = changes.slice(0, 14).reduce((a, b) => a + (b > 0 ? b : 0), 0) / 14;
  let avgLoss = changes.slice(0, 14).reduce((a, b) => a + (b < 0 ? Math.abs(b) : 0), 0) / 14;
  for (let i = 14; i < changes.length; i++) {
    const c = changes[i];
    avgGain = (avgGain * 13 + (c > 0 ? c : 0)) / 14;
    avgLoss = (avgLoss * 13 + (c < 0 ? Math.abs(c) : 0)) / 14;
  }
  if (avgLoss === 0) return 100;
  return Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
}

function computeEma(values: number[], period = 50): number {
  if (!values.length) return 0;
  const effectivePeriod = Math.min(period, values.length);
  const k = 2 / (effectivePeriod + 1);
  let ema = values.slice(0, effectivePeriod).reduce((s, v) => s + v, 0) / effectivePeriod;
  for (let i = effectivePeriod; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function computeBollingerWidth(candles: OhlcvCandle[], period = 20): {
  bbWidth: number;
  upper: number;
  lower: number;
  middle: number;
} {
  if (candles.length < 5) {
    const px = candles[candles.length - 1]?.close || 0;
    return { bbWidth: 0, upper: px, lower: px, middle: px };
  }
  const slice = candles.slice(-Math.min(period, candles.length));
  const closes = slice.map((c) => c.close);
  const middle = closes.reduce((s, v) => s + v, 0) / closes.length;
  const variance = closes.reduce((s, v) => s + Math.pow(v - middle, 2), 0) / closes.length;
  const stdDev = Math.sqrt(variance);
  const upper = middle + 2 * stdDev;
  const lower = middle - 2 * stdDev;
  const bbWidth = middle > 0 ? Number(((upper - lower) / middle).toFixed(4)) : 0;
  return { bbWidth, upper, lower, middle };
}

function computeAdx14(candles: OhlcvCandle[]): { adx: number; plusDi: number; minusDi: number } {
  const period = 14;
  if (candles.length < period * 2) {
    // Fallback Wilder approximation when fewer than 28 candles are available
    if (candles.length < 16) return { adx: 20, plusDi: 20, minusDi: 20 };
  }

  const trList: number[] = [];
  const plusDmList: number[] = [];
  const minusDmList: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];
    const upMove = curr.high - prev.high;
    const downMove = prev.low - curr.low;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
    trList.push(tr);
    plusDmList.push(plusDm);
    minusDmList.push(minusDm);
  }

  if (trList.length < period) {
    return { adx: 20, plusDi: 20, minusDi: 20 };
  }

  let smoothTr = trList.slice(0, period).reduce((s, v) => s + v, 0);
  let smoothPlusDm = plusDmList.slice(0, period).reduce((s, v) => s + v, 0);
  let smoothMinusDm = minusDmList.slice(0, period).reduce((s, v) => s + v, 0);

  const dxValues: number[] = [];
  let lastPlusDi = 0;
  let lastMinusDi = 0;

  for (let i = period; i < trList.length; i++) {
    smoothTr = smoothTr - smoothTr / period + trList[i];
    smoothPlusDm = smoothPlusDm - smoothPlusDm / period + plusDmList[i];
    smoothMinusDm = smoothMinusDm - smoothMinusDm / period + minusDmList[i];

    const plusDi = smoothTr > 0 ? (smoothPlusDm / smoothTr) * 100 : 0;
    const minusDi = smoothTr > 0 ? (smoothMinusDm / smoothTr) * 100 : 0;
    const diSum = plusDi + minusDi;
    const dx = diSum > 0 ? (Math.abs(plusDi - minusDi) / diSum) * 100 : 0;

    dxValues.push(dx);
    lastPlusDi = plusDi;
    lastMinusDi = minusDi;
  }

  if (!dxValues.length) {
    return { adx: 20, plusDi: Number(lastPlusDi.toFixed(1)), minusDi: Number(lastMinusDi.toFixed(1)) };
  }

  const adxInitCount = Math.min(period, dxValues.length);
  let adx = dxValues.slice(0, adxInitCount).reduce((s, v) => s + v, 0) / adxInitCount;
  for (let i = adxInitCount; i < dxValues.length; i++) {
    adx = (adx * (period - 1) + dxValues[i]) / period;
  }

  return {
    adx: Number(adx.toFixed(2)),
    plusDi: Number(lastPlusDi.toFixed(2)),
    minusDi: Number(lastMinusDi.toFixed(2)),
  };
}

export class RegimeOrchestrator {
  private previousRegimes = new Map<string, MarketRegimeType>();

  public clearState(): void {
    this.previousRegimes.clear();
  }

  public getPreviousRegime(coin: string): MarketRegimeType | null {
    return this.previousRegimes.get(coin.toUpperCase()) || null;
  }

  public evaluate(params: {
    coin: string;
    candlesActive: OhlcvCandle[];
    candles4h?: OhlcvCandle[];
    currentPrice?: number;
  }): RegimeEvaluation {
    const coin = String(params.coin || 'BTC')
      .trim()
      .toUpperCase()
      .replace('/USDC', '')
      .replace('-PERP', '');
    const candles = params.candlesActive || [];
    const candles4h = params.candles4h && params.candles4h.length ? params.candles4h : candles;
    const lastCandle = candles[candles.length - 1];
    const price =
      typeof params.currentPrice === 'number' && params.currentPrice > 0
        ? params.currentPrice
        : lastCandle?.close || 0;

    const prevRegime = this.previousRegimes.get(coin) || null;
    const now = Date.now();

    if (candles.length < 22 || price <= 0) {
      return {
        coin,
        regime: prevRegime || 'TRANSICIÓN',
        previousRegime: prevRegime,
        hysteresisApplied: false,
        leaderEngine: 'ESPERAR',
        gridPaused: false,
        breakoutPaused: true,
        dcaConfirmationOnly: true,
        action: 'HOLD',
        adx14: 0,
        plusDi14: 0,
        minusDi14: 0,
        ema50_4h: price,
        bbWidth: 0,
        bbUpper: price,
        bbLower: price,
        bbMiddle: price,
        donchianHigh: price,
        donchianLow: price,
        rsi14: 50,
        volumeRatio: 1,
        telemetryText: `Régimen: TRANSICIÓN · Sincronizando velas ${coin} (${candles.length}/22)`,
        updatedAt: now,
      };
    }

    const { adx, plusDi, minusDi } = computeAdx14(candles);
    const { bbWidth, upper: bbUpper, lower: bbLower, middle: bbMiddle } = computeBollingerWidth(candles, 20);
    const rsi14 = computeRsi14(candles);
    const ema50_4h = computeEma(
      candles4h.map((c) => c.close),
      50
    );

    // Use closed confirmation candle (-2 if forming candle is at tail, or -1 if already closed)
    // and strictly exclude the confirmation candle from the 20-period Donchian channel (no lookahead).
    const closedIdx = candles.length >= 23 ? candles.length - 2 : candles.length - 1;
    const closedCandle = candles[closedIdx];
    const donchianWindow = candles.slice(Math.max(0, closedIdx - 20), closedIdx);
    const donchianHigh = donchianWindow.length
      ? Math.max(...donchianWindow.map((c) => c.high))
      : closedCandle.high;
    const donchianLow = donchianWindow.length
      ? Math.min(...donchianWindow.map((c) => c.low))
      : closedCandle.low;
    const smaVol20 =
      donchianWindow.reduce((s, c) => s + c.volume, 0) / Math.max(1, donchianWindow.length) || 1;
    const volumeRatio = Number((closedCandle.volume / smaVol20).toFixed(2));

    // Price strictly outside EMA50 4H band (> 0.05% separation so flat cross doesn't trigger trend)
    const outsideEma50_4h =
      ema50_4h > 0 && Math.abs(price - ema50_4h) / ema50_4h > 0.0005;

    let regime: MarketRegimeType = 'TRANSICIÓN';
    let hysteresisApplied = false;

    if (adx >= 28 && outsideEma50_4h) {
      regime = 'TENDENCIA';
    } else if (adx <= 24 && bbWidth < 0.04) {
      regime = 'RANGO';
    } else if (adx > 24 && adx < 28) {
      // Transition band (ADX 25-27): hysteresis retains previous confirmed regime to prevent noise whipsaws
      if (prevRegime === 'TENDENCIA' || prevRegime === 'RANGO') {
        regime = prevRegime;
        hysteresisApplied = true;
      } else {
        regime = 'TRANSICIÓN';
      }
    } else {
      // Mixed state (e.g. ADX <= 24 but wide BB, or ADX >= 28 right on EMA50 4H)
      if (prevRegime === 'TENDENCIA' && adx >= 25) {
        regime = 'TENDENCIA';
        hysteresisApplied = true;
      } else if (prevRegime === 'RANGO' && adx <= 26 && bbWidth < 0.045) {
        regime = 'RANGO';
        hysteresisApplied = true;
      } else {
        regime = 'TRANSICIÓN';
      }
    }

    if (regime === 'TENDENCIA' || regime === 'RANGO') {
      this.previousRegimes.set(coin, regime);
    }

    let leaderEngine: LeaderEngineType = 'ESPERAR';
    let gridPaused = false;
    let breakoutPaused = false;
    let action: RegimeSignalAction = 'HOLD';
    let telemetryText = '';

    if (regime === 'TENDENCIA') {
      leaderEngine = 'BREAKOUT';
      gridPaused = true;
      breakoutPaused = false;

      // Strict breakout direction rule on closed candle (ZERO anticipated breakouts):
      // LONG only if price > ema50_4h && closedCandle.close > donchianHigh && price > donchianHigh && volume > 1.5 * smaVol20
      // SHORT only if price < ema50_4h && closedCandle.close < donchianLow && price < donchianLow && volume > 1.5 * smaVol20
      const confirmedLongBreakout =
        price > ema50_4h &&
        closedCandle.close > donchianHigh &&
        price > donchianHigh &&
        volumeRatio > 1.5;
      const confirmedShortBreakout =
        price < ema50_4h &&
        closedCandle.close < donchianLow &&
        price < donchianLow &&
        volumeRatio > 1.5;

      // DCA has NO veto; only validates RSI is not in opposite extreme (< 75 LONG, > 25 SHORT)
      if (confirmedLongBreakout) {
        if (rsi14 < 75) {
          action = 'LONG';
          telemetryText = `Régimen: TENDENCIA (ADX ${adx}${hysteresisApplied ? ' · Histéresis' : ''}) | Líder: Breakout (Grid pausado) | LONG Donchian confirmado · Vol ${volumeRatio}x · RSI ${rsi14}`;
        } else {
          action = 'HOLD';
          telemetryText = `Régimen: TENDENCIA (ADX ${adx}) | Líder: Breakout (Grid pausado) | Ruptura LONG bloqueada por DCA RSI extremo (${rsi14} >= 75)`;
        }
      } else if (confirmedShortBreakout) {
        if (rsi14 > 25) {
          action = 'SHORT';
          telemetryText = `Régimen: TENDENCIA (ADX ${adx}${hysteresisApplied ? ' · Histéresis' : ''}) | Líder: Breakout (Grid pausado) | SHORT Donchian confirmado · Vol ${volumeRatio}x · RSI ${rsi14}`;
        } else {
          action = 'HOLD';
          telemetryText = `Régimen: TENDENCIA (ADX ${adx}) | Líder: Breakout (Grid pausado) | Ruptura SHORT bloqueada por DCA RSI extremo (${rsi14} <= 25)`;
        }
      } else {
        action = 'HOLD';
        telemetryText = `Régimen: TENDENCIA (ADX ${adx}${hysteresisApplied ? ' · Histéresis' : ''}) | Líder: Breakout (Grid pausado) | Esperando ruptura confirmada Donchian + Vol >1.5x (actual ${volumeRatio}x)`;
      }
    } else if (regime === 'RANGO') {
      leaderEngine = 'GRID_DCA';
      gridPaused = false;
      breakoutPaused = true;

      // Grid + DCA mean-reversion evaluation inside range
      const nearLowerRange = price <= bbLower * 1.003 || (price < bbMiddle && rsi14 <= 38);
      const nearUpperRange = price >= bbUpper * 0.997 || (price > bbMiddle && rsi14 >= 62);

      if (nearLowerRange && rsi14 < 75) {
        action = 'LONG';
        telemetryText = `Régimen: RANGO (ADX ${adx} · BB ${(bbWidth * 100).toFixed(2)}%) | Líder: Grid + DCA (Breakout pausado) | Zona soporte BB/RSI ${rsi14} -> LONG`;
      } else if (nearUpperRange && rsi14 > 25) {
        action = 'SHORT';
        telemetryText = `Régimen: RANGO (ADX ${adx} · BB ${(bbWidth * 100).toFixed(2)}%) | Líder: Grid + DCA (Breakout pausado) | Zona resistencia BB/RSI ${rsi14} -> SHORT`;
      } else {
        action = 'HOLD';
        telemetryText = `Régimen: RANGO (ADX ${adx} · BB ${(bbWidth * 100).toFixed(2)}%) | Líder: Grid + DCA (Breakout pausado) | Esperando extremo de rango BB (RSI ${rsi14})`;
      }
    } else {
      leaderEngine = 'ESPERAR';
      gridPaused = true;
      breakoutPaused = true;
      action = 'HOLD';
      telemetryText = `Régimen: TRANSICIÓN (ADX ${adx} · BB ${(bbWidth * 100).toFixed(2)}%) | Líder: ESPERAR | Histéresis protegiendo contra ruido`;
    }

    return {
      coin,
      regime,
      previousRegime: prevRegime,
      hysteresisApplied,
      leaderEngine,
      gridPaused,
      breakoutPaused,
      dcaConfirmationOnly: true,
      action,
      adx14: adx,
      plusDi14: plusDi,
      minusDi14: minusDi,
      ema50_4h: Number(ema50_4h.toFixed(4)),
      bbWidth,
      bbUpper: Number(bbUpper.toFixed(4)),
      bbLower: Number(bbLower.toFixed(4)),
      bbMiddle: Number(bbMiddle.toFixed(4)),
      donchianHigh: Number(donchianHigh.toFixed(4)),
      donchianLow: Number(donchianLow.toFixed(4)),
      rsi14,
      volumeRatio,
      telemetryText,
      updatedAt: now,
    };
  }
}

export const regimeOrchestrator = new RegimeOrchestrator();
