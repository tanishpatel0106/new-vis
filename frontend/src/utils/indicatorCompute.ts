import type { OHLCVCandle, IndicatorInstance } from '../types'
import { getIndicatorById } from './indicatorRegistry'
import * as I from './indicators'

/**
 * Compute overlay indicator values for a given instance.
 * Returns null for pane-only indicators.
 * Returns an array of output series — one per output line.
 */
export function computeIndicator(
  inst: IndicatorInstance,
  candles: OHLCVCandle[],
): (number | null)[][] | null {
  const def = getIndicatorById(inst.id)
  if (!def || def.placement !== 'overlay') return null

  const closes  = candles.map(c => c.close)
  const highs   = candles.map(c => c.high)
  const lows    = candles.map(c => c.low)
  const volumes = candles.map(c => c.volume)
  const p = inst.params

  switch (inst.id) {
    case 'SMA':     return [I.sma(closes, p.period ?? 20)]
    case 'EMA':     return [I.ema(closes, p.period ?? 20)]
    case 'WMA':     return [I.wma(closes, p.period ?? 20)]
    case 'VWMA':    return [I.vwma(closes, volumes, p.period ?? 20)]
    case 'HMA':     return [I.hma(closes, p.period ?? 20)]
    case 'DEMA':    return [I.dema(closes, p.period ?? 20)]
    case 'TEMA':    return [I.tema(closes, p.period ?? 20)]
    case 'KAMA':    return [I.kama(closes, p.period ?? 10)]
    case 'ZLEMA':   return [I.zlema(closes, p.period ?? 20)]
    case 'MCGINLEY':return [I.mcginleyDynamic(closes, p.period ?? 14)]
    case 'ALMA':    return [I.alma(closes, p.period ?? 20)]
    case 'VWAP':    return [I.sessionVwap(closes, volumes)]
    case 'ROLLING_VWAP': return [I.rollingVwap(closes, volumes, p.period ?? 20)]
    case 'TWAP':    return [I.twap(closes, p.period ?? 20)]
    case 'ICHIMOKU_TENKAN': return [I.ichimokuTenkan(highs, lows, p.period ?? 9)]
    case 'ICHIMOKU_KIJUN':  return [I.ichimokuKijun(highs, lows, p.period ?? 26)]
    case 'ICHIMOKU_CLOUD': {
      const a = I.ichimokuSenkouA(highs, lows)
      const b = I.ichimokuSenkouB(highs, lows)
      return [a, b]
    }
    case 'MA_ENVELOPE': {
      const env = I.maEnvelope(closes, p.period ?? 20, (p.pct ?? 2.5) / 100)
      return [env.mid, env.upper, env.lower]
    }
    case 'LINREG': return [I.linearRegression(closes, p.period ?? 20)]
    case 'LINREG_CHANNEL': {
      const ch = I.linearRegressionChannel(closes, p.period ?? 20, p.mult ?? 2)
      return [ch.mid, ch.upper, ch.lower]
    }
    case 'STDDEV_CHANNEL': {
      const ch = I.stdDevChannel(closes, p.period ?? 20, p.mult ?? 2)
      return [ch.mid, ch.upper, ch.lower]
    }
    case 'BB': {
      const bb = I.bollingerBands(closes, p.period ?? 20, p.mult ?? 2)
      return [bb.mid, bb.upper, bb.lower]
    }
    case 'KELTNER': {
      const kc = I.keltnerChannel(closes, highs, lows, p.period ?? 20, p.period ?? 20, p.mult ?? 1.5)
      return [kc.mid, kc.upper, kc.lower]
    }
    case 'DONCHIAN': {
      const dc = I.donchianChannel(highs, lows, p.period ?? 20)
      return [dc.mid, dc.upper, dc.lower]
    }
    case 'ATR_BANDS': {
      const ab = I.atrBands(closes, highs, lows, p.period ?? 14, p.mult ?? 2)
      return [ab.mid, ab.upper, ab.lower]
    }
    case 'SUPERTREND': return [I.supertrend(closes, highs, lows, p.period ?? 10, p.mult ?? 3).line]
    case 'PSAR':       return [I.parabolicSar(highs, lows, p.accelInit ?? 0.02, p.accelMax ?? 0.2)]
    case 'CHANDELIER': {
      const ch = I.chandelierExit(highs, lows, closes, p.period ?? 22, p.mult ?? 3)
      return [ch.longExit, ch.shortExit]
    }
    case 'PIVOT': {
      const pv = I.pivotPoints(highs, lows, closes)
      return [pv.pp, pv.r1, pv.r2, pv.r3, pv.s1, pv.s2, pv.s3]
    }
    case 'CAMARILLA': {
      const cv = I.camarillaPivots(highs, lows, closes)
      return [cv.pp, cv.r1, cv.r2, cv.r3, cv.r4, cv.s1, cv.s2, cv.s3, cv.s4]
    }
    case 'SESSION_HL': {
      const hl = I.sessionHighLow(highs, lows)
      return [hl.high, hl.low]
    }
    case 'ROLLING_HL': {
      const hl = I.rollingHighLow(highs, lows, p.period ?? 20)
      return [hl.high, hl.low]
    }
    case 'PREV_BAR_HL': {
      const hl = I.previousBarHighLow(highs, lows)
      return [hl.high, hl.low]
    }
    case 'PREV_CLOSE': return [I.previousSessionClose(closes)]
    default: return null
  }
}

// Indicator IDs whose nth output should render as a histogram (green/red by sign)
const HISTOGRAM_OUTPUTS: Record<string, number[]> = {
  MACD: [2], PPO: [2],
  AO: [0], AC: [0],
  VOL_OSC: [0], CHAIKIN_OSC: [0],
  EOM: [0], FORCE: [0],
  ELDER_BULL: [0], ELDER_BEAR: [0],
  QSTICK: [0], MOM: [0], ROC: [0], CMO: [0], DPO: [0],
}

export const PANE_HISTOGRAM_OUTPUTS = HISTOGRAM_OUTPUTS

/**
 * Compute pane indicator values for a given instance.
 * Returns null for overlay indicators or unrecognised IDs.
 * Returns an array of output series — one per output line.
 */
export function computePaneIndicator(
  inst: IndicatorInstance,
  candles: OHLCVCandle[],
): (number | null)[][] | null {
  const def = getIndicatorById(inst.id)
  if (!def || def.placement !== 'pane') return null

  const opens   = candles.map(c => c.open)
  const closes  = candles.map(c => c.close)
  const highs   = candles.map(c => c.high)
  const lows    = candles.map(c => c.low)
  const volumes = candles.map(c => c.volume)
  const p = inst.params

  switch (inst.id) {
    // ── Momentum ──────────────────────────────────────────────────────────────
    case 'RSI':   return [I.rsi(closes, p.period ?? 14)]
    case 'STOCH': {
      const s = I.stochastic(highs, lows, closes, p.kPeriod ?? 14, p.dPeriod ?? 3)
      return [s.k, s.d]
    }
    case 'STOCH_RSI': {
      const s = I.stochasticRsi(closes, p.rsiPeriod ?? 14)
      return [s.k, s.d]
    }
    case 'MACD': {
      const m = I.macd(closes, p.fast ?? 12, p.slow ?? 26, p.signal ?? 9)
      return [m.macd, m.signal, m.histogram]
    }
    case 'PPO': {
      const m = I.ppo(closes, p.fast ?? 12, p.slow ?? 26)
      return [m.ppo, m.signal, m.histogram]
    }
    case 'ROC':          return [I.roc(closes, p.period ?? 12)]
    case 'MOM':          return [I.momentum(closes, p.period ?? 10)]
    case 'CCI':          return [I.cci(highs, lows, closes, p.period ?? 20)]
    case 'WILLIAMS_R':   return [I.williamsR(highs, lows, closes, p.period ?? 14)]
    case 'UO':           return [I.ultimateOscillator(highs, lows, closes, p.p1 ?? 7, p.p2 ?? 14, p.p3 ?? 28)]
    case 'AO':           return [I.awesomeOscillator(highs, lows, p.fast ?? 5, p.slow ?? 34)]
    case 'AC':           return [I.acceleratorOscillator(highs, lows, p.fast ?? 5, p.slow ?? 34)]
    case 'TRIX':         return [I.trix(closes, p.period ?? 15)]
    case 'TSI':          return [I.tsi(closes, p.longPeriod ?? 25, p.shortPeriod ?? 13)]
    case 'CMO':          return [I.cmo(closes, p.period ?? 14)]
    case 'DPO':          return [I.dpo(closes, p.period ?? 20)]
    case 'CRSI':         return [I.connorsRsi(closes, p.rsiPeriod ?? 3, p.streakPeriod ?? 2, p.rankPeriod ?? 100)]
    case 'FISHER': {
      const f = I.fisherTransform(highs, lows, p.period ?? 10)
      return [f.fisher, f.trigger]
    }
    case 'SCHAFF':       return [I.schaffTrendCycle(closes, p.fast ?? 23, p.slow ?? 50, p.cyclePeriod ?? 10)]
    case 'RVI': {
      const r = I.relativeVigorIndex(opens, highs, lows, closes, p.period ?? 10)
      return [r.rvi, r.signal]
    }
    case 'ELDER_BULL':   return [I.elderRayBull(highs, closes, p.period ?? 13)]
    case 'ELDER_BEAR':   return [I.elderRayBear(lows, closes, p.period ?? 13)]
    case 'AROON': {
      const a = I.aroon(highs, lows, p.period ?? 25)
      return [a.up, a.down, a.oscillator]
    }
    case 'ADX': {
      const a = I.adx(highs, lows, closes, p.period ?? 14)
      return [a.adx, a.plusDi, a.minusDi]
    }
    case 'VORTEX': {
      const v = I.vortex(highs, lows, closes, p.period ?? 14)
      return [v.plus, v.minus]
    }
    case 'MASS_INDEX':   return [I.massIndex(highs, lows, p.emaPeriod ?? 9, p.sumPeriod ?? 25)]
    case 'COPPOCK':      return [I.coppockCurve(closes, p.longRoc ?? 14, p.shortRoc ?? 11, p.wmaPeriod ?? 10)]
    case 'KST': {
      const k = I.kst(closes, p.r1 ?? 10, p.r2 ?? 15, p.r3 ?? 20, p.r4 ?? 30, 10, 10, 10, 15, p.sigPeriod ?? 9)
      return [k.kst, k.signal]
    }
    case 'QSTICK':       return [I.qstick(opens, closes, p.period ?? 14)]
    case 'SQUEEZE':      return [I.squeezeMomentum(closes, highs, lows, p.bbPeriod ?? 20, p.bbMult ?? 2, p.kcPeriod ?? 20, p.kcMult ?? 1.5).value]
    case 'CHOP':         return [I.choppinessIndex(highs, lows, closes, p.period ?? 14)]
    case 'ER':           return [I.efficiencyRatio(closes, p.period ?? 20)]
    case 'HURST':        return [I.hurstExponent(closes, p.period ?? 50)]
    case 'FRACTAL_DIM':  return [I.fractalDimension(closes, p.period ?? 30)]

    // ── Volatility ────────────────────────────────────────────────────────────
    case 'ATR':          return [I.atr(highs, lows, closes, p.period ?? 14)]
    case 'NATR':         return [I.normalizedAtr(highs, lows, closes, p.period ?? 14)]
    case 'HVOL':         return [I.historicalVolatility(closes, p.period ?? 20)]
    case 'RVOL':         return [I.realizedVolatility(closes, p.period ?? 20)]
    case 'PARKINSON':    return [I.parkinsonVolatility(highs, lows, p.period ?? 20)]
    case 'GARMAN_KLASS': return [I.garmanKlassVolatility(opens, highs, lows, closes, p.period ?? 20)]
    case 'RS_VOL':       return [I.rogersSatchellVolatility(opens, highs, lows, closes, p.period ?? 20)]
    case 'ROLLING_STDDEV': return [I.rollingStdDev(closes, p.period ?? 20)]
    case 'VOL_RATIO':    return [I.volatilityRatio(closes, p.shortPeriod ?? 10, p.longPeriod ?? 50)]
    case 'VOL_OF_VOL':   return [I.volOfVol(closes, p.volPeriod ?? 20, p.vovPeriod ?? 20)]
    case 'ROLLING_RANGE': {
      const hl = I.rollingHighLow(highs, lows, p.period ?? 20)
      return [hl.high.map((h, i) => {
        const l = hl.low[i]
        if (h == null || l == null) return null
        return (h as number) - (l as number)
      })]
    }
    case 'BB_WIDTH': {
      const bb = I.bollingerBands(closes, p.period ?? 20, 2)
      return [bb.upper.map((u, i) => {
        const l = bb.lower[i]
        if (u == null || l == null) return null
        return (u as number) - (l as number)
      })]
    }
    case 'BB_PCT_B': {
      const bb = I.bollingerBands(closes, p.period ?? 20, 2)
      return [closes.map((c, i) => {
        const u = bb.upper[i] as number | null
        const l = bb.lower[i] as number | null
        if (u == null || l == null || u === l) return null
        return (c - l) / (u - l)
      })]
    }
    case 'KC_WIDTH': {
      const kc = I.keltnerChannel(closes, highs, lows, p.period ?? 20, p.period ?? 20, 1.5)
      return [kc.upper.map((u, i) => {
        const l = kc.lower[i]
        if (u == null || l == null) return null
        return (u as number) - (l as number)
      })]
    }

    // ── Volume ────────────────────────────────────────────────────────────────
    case 'VOL_MA':      return [I.volumeMovingAverage(volumes, p.period ?? 20)]
    case 'VOL_OSC':     return [I.volumeOscillator(volumes, p.fast ?? 5, p.slow ?? 20)]
    case 'OBV':         return [I.obv(closes, volumes)]
    case 'AD_LINE':     return [I.accumulationDistribution(highs, lows, closes, volumes)]
    case 'CMF':         return [I.chaikinMoneyFlow(highs, lows, closes, volumes, p.period ?? 20)]
    case 'CHAIKIN_OSC': return [I.chaikinOscillator(highs, lows, closes, volumes)]
    case 'MFI':         return [I.mfi(highs, lows, closes, volumes, p.period ?? 14)]
    case 'EOM':         return [I.eom(highs, lows, volumes, p.period ?? 14)]
    case 'FORCE':       return [I.forceIndex(closes, volumes, p.period ?? 13)]

    default: return null
  }
}
