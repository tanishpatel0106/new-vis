/**
 * Time format utilities for the backtester charts.
 *
 * Two timestamp formats are in use:
 *   - "epochMs"    : Alpaca live data — epoch milliseconds (e.g. 1_704_297_000_000)
 *   - "prosperity" : IMC Prosperity CSVs — (day+1)*1_000_000 + tick (e.g. 2_001_500)
 *
 * lightweight-charts expects UTCTimestamp in epoch SECONDS, so epochMs values must
 * be divided by 1000 before being fed to the chart. Prosperity values are passed
 * as-is (they happen to look like ~1970 dates but the formatter overrides display).
 */

export type TimeFormat = 'epochMs' | 'prosperity'

/** Detect format from the first candle time value. */
export function detectTimeFormat(time0: number): TimeFormat {
  return time0 > 1e12 ? 'epochMs' : 'prosperity'
}

/** Convert a global_ts to the chart's internal time (epoch seconds or raw). */
export function toChartTime(t: number, fmt: TimeFormat): number {
  return fmt === 'epochMs' ? Math.floor(t / 1000) : t
}

/** Convert the chart's internal time back to the global_ts stored in state. */
export function fromChartTime(t: number, fmt: TimeFormat): number {
  return fmt === 'epochMs' ? t * 1000 : t
}

/**
 * Format a chart-internal time value for x-axis tick labels.
 * t is already in chart-internal units (epoch seconds for epochMs, raw for prosperity).
 */
export function formatTickTime(t: number, fmt: TimeFormat): string {
  if (fmt === 'epochMs') {
    const d = new Date(t * 1000)
    const mo = String(d.getUTCMonth() + 1).padStart(2, '0')
    const dy = String(d.getUTCDate()).padStart(2, '0')
    const hh = String(d.getUTCHours()).padStart(2, '0')
    const mm = String(d.getUTCMinutes()).padStart(2, '0')
    return `${mo}/${dy} ${hh}:${mm}`
  }
  // Prosperity: (day+1)*1_000_000 + tick
  const day = Math.floor(t / 1_000_000) - 1
  const tick = t % 1_000_000
  return `D${day} T${tick}`
}

/** Format a global_ts for display in tooltips / order book header. */
export function formatGlobalTs(globalTs: number): string {
  if (globalTs > 1e12) {
    const d = new Date(globalTs)
    return d.toUTCString().replace(/:\d\d GMT$/, ' UTC')
  }
  const day = Math.floor(globalTs / 1_000_000) - 1
  const tick = globalTs % 1_000_000
  return `Day ${day}, tick ${tick}`
}
