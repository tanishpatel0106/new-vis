import React, { useEffect, useRef, useCallback } from 'react'
import {
  createChart,
  ColorType,
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type SeriesMarker,
  type LineData,
} from 'lightweight-charts'
import type { OHLCVCandle, Fill } from '../types'
import { detectTimeFormat, toChartTime, fromChartTime, formatTickTime } from '../utils/timeFormat'

interface HoverData {
  time: number
  value: number
}

interface Props {
  candles: OHLCVCandle[]
  fills: Fill[]
  candleInterval: number
  onTimestampClick: (globalTs: number) => void
  onHoverTimestamp?: (globalTs: number | null) => void
  onHover: (data: HoverData | null) => void
  onChartReady?: (chart: IChartApi) => void
}

const THEME = {
  bg: '#0d0f14',
  border: '#252934',
  text: '#9ca3af',
  grid: '#1a1f2e',
  line: '#818cf8',
  green: '#22c55e',
  red: '#ef4444',
}

export default function PriceLineChart({
  candles,
  fills,
  candleInterval,
  onTimestampClick,
  onHoverTimestamp,
  onHover,
  onChartReady,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Line'> | null>(null)

  // Refs so init-effect closures are never stale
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

  useEffect(() => {
    if (!containerRef.current) return

    const chart = createChart(containerRef.current, {
      width: containerRef.current.clientWidth,
      height: containerRef.current.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: THEME.bg },
        textColor: THEME.text,
        fontSize: 11,
      },
      grid: {
        vertLines: { color: THEME.grid },
        horzLines: { color: THEME.grid },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: THEME.border },
      timeScale: {
        borderColor: THEME.border,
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

    const lineSeries = chart.addLineSeries({
      color: THEME.line,
      lineWidth: 2,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 4,
      crosshairMarkerBorderColor: THEME.line,
      crosshairMarkerBackgroundColor: THEME.bg,
      lastValueVisible: true,
      priceLineVisible: true,
    })

    chartRef.current = chart
    seriesRef.current = lineSeries

    chart.subscribeClick(param => {
      if (param.time !== undefined) {
        onTimestampClickRef.current(fromChartTime(param.time as number, fmtRef.current))
      }
    })

    chart.subscribeCrosshairMove(param => {
      if (!param.time || !param.seriesData.size) {
        onHoverRef.current(null)
        onHoverTimestampRef.current?.(null)
        return
      }
      const d = param.seriesData.get(lineSeries) as LineData | undefined
      if (d) {
        onHoverRef.current({ time: param.time as number, value: d.value })
        onHoverTimestampRef.current?.(fromChartTime(param.time as number, fmtRef.current))
      }
    })

    onChartReady?.(chart)

    const ro = new ResizeObserver(entries => {
      for (const e of entries) {
        chart.applyOptions({ width: e.contentRect.width, height: e.contentRect.height })
      }
    })
    ro.observe(containerRef.current)

    return () => {
      ro.disconnect()
      chart.remove()
      chartRef.current = null
      seriesRef.current = null
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Update line data; fitContent ONLY when candles change
  useEffect(() => {
    if (!seriesRef.current || !chartRef.current) return

    const fmt = fmtRef.current
    const sorted = [...candles].sort((a, b) => a.time - b.time)

    const lineData: LineData[] = sorted.map(c => ({
      time: toChartTime(c.time, fmt) as UTCTimestamp,
      value: c.close,
    }))

    seriesRef.current.setData(lineData)

    if (sorted.length > 0) chartRef.current.timeScale().fitContent()
  }, [candles])

  // Update markers separately — no fitContent
  useEffect(() => {
    if (!seriesRef.current || candles.length === 0) return

    const fmt = fmtRef.current
    const sorted = [...candles].sort((a, b) => a.time - b.time)
    const candleTs = new Set(sorted.map(c => toChartTime(c.time, fmt)))
    const raw: SeriesMarker<UTCTimestamp>[] = []

    for (const fill of fills) {
      const ct = toChartTime(fillToCandleTs(fill.global_ts), fmt)
      if (!candleTs.has(ct)) continue
      raw.push({
        time: ct as UTCTimestamp,
        position: fill.side === 'BUY' ? 'belowBar' : 'aboveBar',
        color: fill.side === 'BUY' ? THEME.green : THEME.red,
        shape: fill.side === 'BUY' ? 'arrowUp' : 'arrowDown',
        text: `${fill.side[0]}@${fill.price}`,
        size: 1,
      })
    }

    const seen = new Map<string, true>()
    const markers = raw
      .sort((a, b) => (a.time as number) - (b.time as number))
      .filter(m => {
        const key = `${m.time}-${m.position}`
        if (seen.has(key)) return false
        seen.set(key, true)
        return true
      })

    seriesRef.current.setMarkers(markers)
  }, [candles, fills, fillToCandleTs])

  return <div ref={containerRef} className="w-full h-full" />
}
