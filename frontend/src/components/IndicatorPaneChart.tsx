import React, { useEffect, useRef } from 'react'
import {
  createChart,
  ColorType,
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { OHLCVCandle, IndicatorInstance } from '../types'
import { detectTimeFormat, toChartTime, formatTickTime } from '../utils/timeFormat'
import { computePaneIndicator, PANE_HISTOGRAM_OUTPUTS } from '../utils/indicatorCompute'
import { getIndicatorById } from '../utils/indicatorRegistry'

const THEME = {
  bg: '#0d0f14',
  border: '#252934',
  text: '#9ca3af',
  grid: '#1a1f2e',
}

interface Props {
  candles: OHLCVCandle[]
  indicator: IndicatorInstance
  onChartReady?: (chart: IChartApi) => void
}

export default function IndicatorPaneChart({ candles, indicator, onChartReady }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const seriesRef = useRef<ISeriesApi<any>[]>([])

  const fmtRef = useRef(detectTimeFormat(candles[0]?.time ?? 0))
  fmtRef.current = detectTimeFormat(candles[0]?.time ?? 0)

  // Init chart + series once (series type is fixed per indicator ID at mount)
  useEffect(() => {
    if (!containerRef.current) return

    const chart = createChart(containerRef.current, {
      width: containerRef.current.clientWidth,
      height: containerRef.current.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: THEME.bg },
        textColor: THEME.text,
        fontSize: 10,
      },
      grid: {
        vertLines: { color: THEME.grid },
        horzLines: { color: THEME.grid },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: {
        borderColor: THEME.border,
        scaleMargins: { top: 0.1, bottom: 0.1 },
      },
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

    const def = getIndicatorById(indicator.id)
    const nOutputs = def?.outputs ?? 1
    const histogramOutputIndices = PANE_HISTOGRAM_OUTPUTS[indicator.id] ?? []

    const series: ISeriesApi<'Line' | 'Histogram'>[] = []
    for (let i = 0; i < nOutputs; i++) {
      const color = (def?.colors ?? [])[i] ?? def?.color ?? indicator.color
      if (histogramOutputIndices.includes(i)) {
        series.push(chart.addHistogramSeries({
          color,
          priceLineVisible: false,
          lastValueVisible: true,
        }))
      } else {
        series.push(chart.addLineSeries({
          color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: i === 0,
          crosshairMarkerVisible: false,
        }))
      }
    }
    seriesRef.current = series
    chartRef.current = chart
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
      seriesRef.current = []
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Fit visible range when candles change (new dataset)
  useEffect(() => {
    if (!chartRef.current || candles.length === 0 || seriesRef.current.length === 0) return
    updateSeriesData(candles, indicator, seriesRef.current, fmtRef.current)
    chartRef.current.timeScale().fitContent()
  }, [candles]) // eslint-disable-line react-hooks/exhaustive-deps

  // Recompute data when params change — no fitContent (preserves zoom from sync)
  useEffect(() => {
    if (!chartRef.current || candles.length === 0 || seriesRef.current.length === 0) return
    updateSeriesData(candles, indicator, seriesRef.current, fmtRef.current)
  }, [indicator]) // eslint-disable-line react-hooks/exhaustive-deps

  const def = getIndicatorById(indicator.id)
  const label = def?.shortName ?? indicator.id

  return (
    <div className="flex flex-col w-full h-full">
      <div className="flex items-center gap-2 px-3 py-0.5 bg-surface border-b border-border shrink-0">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: indicator.color }} />
        <span className="text-xs text-gray-400 font-medium">{label}</span>
        {Object.entries(indicator.params).map(([k, v]) => (
          <span key={k} className="text-xs text-gray-600">{k}:{v}</span>
        ))}
      </div>
      <div ref={containerRef} className="flex-1" />
    </div>
  )
}

function updateSeriesData(
  candles: OHLCVCandle[],
  indicator: IndicatorInstance,
  series: ISeriesApi<'Line' | 'Histogram'>[],
  fmt: ReturnType<typeof detectTimeFormat>,
) {
  const outputs = computePaneIndicator(indicator, candles)
  if (!outputs) return

  const sorted = [...candles].sort((a, b) => a.time - b.time)
  const histogramOutputIndices = PANE_HISTOGRAM_OUTPUTS[indicator.id] ?? []

  for (let i = 0; i < outputs.length && i < series.length; i++) {
    const vals = outputs[i]
    const isHistogram = histogramOutputIndices.includes(i)

    if (isHistogram) {
      const data = sorted
        .map((c, j) => {
          const v = vals[j]
          if (v == null) return null
          return {
            time: toChartTime(c.time, fmt) as UTCTimestamp,
            value: v,
            color: v >= 0 ? '#22c55e99' : '#ef444499',
          }
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
      ;(series[i] as ISeriesApi<'Histogram'>).setData(data)
    } else {
      const data = sorted
        .map((c, j) => {
          const v = vals[j]
          if (v == null) return null
          return { time: toChartTime(c.time, fmt) as UTCTimestamp, value: v }
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
      ;(series[i] as ISeriesApi<'Line'>).setData(data)
    }
  }
}
