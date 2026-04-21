import React, { useEffect, useRef, useCallback, useMemo } from 'react'
import {
  createChart,
  ColorType,
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type CandlestickData,
  type SeriesMarker,
} from 'lightweight-charts'
import type { OHLCVCandle, Fill, IndicatorInstance } from '../types'
import { detectTimeFormat, toChartTime, fromChartTime, formatTickTime } from '../utils/timeFormat'
import { computeIndicator } from '../utils/indicatorCompute'
import { getIndicatorById } from '../utils/indicatorRegistry'

export interface TooltipData {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

interface Props {
  candles: OHLCVCandle[]
  fills: Fill[]
  candleInterval: number
  indicators: IndicatorInstance[]
  onTimestampClick: (globalTs: number) => void
  onHoverTimestamp: (globalTs: number | null) => void
  onHover: (data: TooltipData | null) => void
  onChartReady?: (chart: IChartApi) => void
}

const CHART_THEME = {
  bg: '#0d0f14',
  surface: '#161922',
  border: '#252934',
  text: '#9ca3af',
  grid: '#1a1f2e',
  green: '#22c55e',
  red: '#ef4444',
}

export default function OHLCVChart({
  candles,
  fills,
  candleInterval,
  indicators,
  onTimestampClick,
  onHoverTimestamp,
  onHover,
  onChartReady,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const indicatorSeriesRef = useRef<Map<string, ISeriesApi<'Line'>>>(new Map())

  // Refs so init-effect closures always read the latest values without re-running
  const fmtRef = useRef(detectTimeFormat(candles[0]?.time ?? 0))
  fmtRef.current = detectTimeFormat(candles[0]?.time ?? 0)

  const onTimestampClickRef = useRef(onTimestampClick)
  onTimestampClickRef.current = onTimestampClick
  const onHoverTimestampRef = useRef(onHoverTimestamp)
  onHoverTimestampRef.current = onHoverTimestamp
  const onHoverRef = useRef(onHover)
  onHoverRef.current = onHover

  const fillToCandleTs = useCallback(
    (globalTs: number) => Math.floor(globalTs / candleInterval) * candleInterval,
    [candleInterval],
  )

  // Init chart once — all callbacks read from refs, never stale
  useEffect(() => {
    if (!containerRef.current) return

    const chart = createChart(containerRef.current, {
      width: containerRef.current.clientWidth,
      height: containerRef.current.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: CHART_THEME.bg },
        textColor: CHART_THEME.text,
        fontSize: 11,
      },
      grid: {
        vertLines: { color: CHART_THEME.grid },
        horzLines: { color: CHART_THEME.grid },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: CHART_THEME.border },
      timeScale: {
        borderColor: CHART_THEME.border,
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (t: number) => formatTickTime(t, fmtRef.current),
        fixLeftEdge: false,
        fixRightEdge: false,
        lockVisibleTimeRangeOnResize: true,
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
    })

    const candleSeries = chart.addCandlestickSeries({
      upColor: CHART_THEME.green,
      downColor: CHART_THEME.red,
      borderVisible: false,
      wickUpColor: CHART_THEME.green,
      wickDownColor: CHART_THEME.red,
    })

    const volumeSeries = chart.addHistogramSeries({
      color: '#334155',
      priceFormat: { type: 'volume' },
      priceScaleId: 'vol',
    })
    chart.priceScale('vol').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
      borderVisible: false,
    })

    chartRef.current = chart
    candleSeriesRef.current = candleSeries
    volumeSeriesRef.current = volumeSeries

    onChartReady?.(chart)

    chart.subscribeClick(param => {
      if (param.time !== undefined) {
        onTimestampClickRef.current(fromChartTime(param.time as number, fmtRef.current))
      }
    })

    chart.subscribeCrosshairMove(param => {
      if (!param.time || !param.seriesData.size) {
        onHoverRef.current(null)
        onHoverTimestampRef.current(null)
        return
      }
      const d = param.seriesData.get(candleSeries) as CandlestickData | undefined
      const v = param.seriesData.get(volumeSeries) as { value: number } | undefined
      if (d) {
        onHoverRef.current({
          time: param.time as number,
          open: d.open,
          high: d.high,
          low: d.low,
          close: d.close,
          volume: v?.value ?? 0,
        })
        onHoverTimestampRef.current(fromChartTime(param.time as number, fmtRef.current))
      }
    })

    const ro = new ResizeObserver(entries => {
      for (const entry of entries) {
        chart.applyOptions({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        })
      }
    })
    ro.observe(containerRef.current)

    return () => {
      ro.disconnect()
      chart.remove()
      chartRef.current = null
      candleSeriesRef.current = null
      volumeSeriesRef.current = null
      indicatorSeriesRef.current.clear()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Update candle + volume data; fitContent ONLY when candles change
  useEffect(() => {
    if (!candleSeriesRef.current || !volumeSeriesRef.current || !chartRef.current) return

    const fmt = fmtRef.current
    const sorted = [...candles].sort((a, b) => a.time - b.time)

    const candleData: CandlestickData[] = sorted.map(c => ({
      time: toChartTime(c.time, fmt) as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }))

    const volData = sorted.map(c => ({
      time: toChartTime(c.time, fmt) as UTCTimestamp,
      value: c.volume,
      color: c.close >= c.open ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)',
    }))

    candleSeriesRef.current.setData(candleData)
    volumeSeriesRef.current.setData(volData)

    // Only fit when a new dataset is loaded — preserves zoom on re-renders
    if (sorted.length > 0) chartRef.current.timeScale().fitContent()
  }, [candles]) // fills deliberately excluded — markers update separately

  // Update fill markers without resetting zoom
  useEffect(() => {
    if (!candleSeriesRef.current || candles.length === 0) return

    const fmt = fmtRef.current
    const sorted = [...candles].sort((a, b) => a.time - b.time)
    const candleTs = new Set(sorted.map(c => toChartTime(c.time, fmt)))
    const markers: SeriesMarker<UTCTimestamp>[] = []

    for (const fill of fills) {
      const ct = toChartTime(fillToCandleTs(fill.global_ts), fmt)
      if (!candleTs.has(ct)) continue
      markers.push({
        time: ct as UTCTimestamp,
        position: fill.side === 'BUY' ? 'belowBar' : 'aboveBar',
        color: fill.side === 'BUY' ? CHART_THEME.green : CHART_THEME.red,
        shape: fill.side === 'BUY' ? 'arrowUp' : 'arrowDown',
        text: `${fill.side[0]}@${fill.price}`,
        size: 1,
      })
    }

    const seen = new Map<string, boolean>()
    const deduped = markers
      .sort((a, b) => (a.time as number) - (b.time as number))
      .filter(m => {
        const key = `${m.time}-${m.position}`
        if (seen.has(key)) return false
        seen.set(key, true)
        return true
      })

    candleSeriesRef.current.setMarkers(deduped)
  }, [candles, fills, fillToCandleTs])

  // Update indicator overlays — no fitContent here either
  useEffect(() => {
    if (!chartRef.current || candles.length === 0) return

    const fmt = fmtRef.current
    const chart = chartRef.current
    const sorted = [...candles].sort((a, b) => a.time - b.time)
    const existingSubKeys = new Set(indicatorSeriesRef.current.keys())

    const wantedSubKeys = new Set<string>()
    for (const inst of indicators) {
      const def = getIndicatorById(inst.id)
      const nOutputs = def?.outputs ?? 1
      for (let i = 0; i < nOutputs; i++) wantedSubKeys.add(`${inst.key}__${i}`)
    }

    for (const subKey of existingSubKeys) {
      if (!wantedSubKeys.has(subKey)) {
        const s = indicatorSeriesRef.current.get(subKey)
        if (s) { try { chart.removeSeries(s) } catch { /* already removed */ } }
        indicatorSeriesRef.current.delete(subKey)
      }
    }

    for (const inst of indicators) {
      const def = getIndicatorById(inst.id)
      const outputs = computeIndicator(inst, sorted)
      if (!outputs) continue

      for (let i = 0; i < outputs.length; i++) {
        const subKey = `${inst.key}__${i}`
        const color = (def?.colors ?? [])[i] ?? def?.color ?? inst.color

        let series = indicatorSeriesRef.current.get(subKey)
        if (!series) {
          series = chart.addLineSeries({
            color,
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          })
          indicatorSeriesRef.current.set(subKey, series)
        }

        const lineData = sorted
          .map((c, j) => {
            const v = outputs[i][j]
            if (v == null) return null
            return { time: toChartTime(c.time, fmt) as UTCTimestamp, value: v }
          })
          .filter(Boolean) as { time: UTCTimestamp; value: number }[]

        series.setData(lineData)
      }
    }
  }, [candles, indicators])

  return <div ref={containerRef} className="w-full h-full" />
}
