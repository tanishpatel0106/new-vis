import React, { useMemo } from 'react'
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  Legend, ResponsiveContainer, ReferenceLine,
} from 'recharts'
import type { PnLPoint, Fill } from '../types'
import { detectTimeFormat, formatGlobalTs } from '../utils/timeFormat'

interface Props {
  pnlHistory: PnLPoint[]
  fills: Fill[]
  selectedProduct: string
}

function fmt(n: number) {
  return n >= 0
    ? `+${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
    : n.toLocaleString(undefined, { maximumFractionDigits: 0 })
}

const TOOLTIP_STYLE = {
  background: '#1e2235',
  border: '1px solid #2d3244',
  borderRadius: 4,
  fontSize: 11,
}

export default function PnLChart({ pnlHistory, fills, selectedProduct }: Props) {
  const timeFmt = detectTimeFormat(pnlHistory[0]?.global_ts ?? 0)
  // Downsample for performance (max 2000 points)
  const data = useMemo(() => {
    if (pnlHistory.length <= 2000) return pnlHistory
    const step = Math.ceil(pnlHistory.length / 2000)
    return pnlHistory.filter((_, i) => i % step === 0)
  }, [pnlHistory])

  // Reference lines where fills happen for this product
  const fillLines = useMemo(() => {
    const productFills = fills.filter(f => f.product === selectedProduct)
    const unique = new Map<number, Fill>()
    for (const f of productFills) {
      unique.set(f.global_ts, f)
    }
    return [...unique.values()].slice(0, 50) // cap at 50 lines
  }, [fills, selectedProduct])

  if (data.length === 0) return (
    <div className="flex items-center justify-center h-full text-gray-600 text-sm">
      Run backtest to see PnL chart
    </div>
  )

  const lastPnl = data[data.length - 1]?.total_pnl ?? 0
  const pnlColor = lastPnl >= 0 ? '#22c55e' : '#ef4444'

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-4 px-4 py-2 shrink-0">
        <span className="text-xs text-gray-500">Total PnL:</span>
        <span className={`text-sm font-mono font-semibold ${lastPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
          {fmt(lastPnl)}
        </span>
        <span className="text-xs text-gray-500">Realized:</span>
        <span className="text-sm font-mono text-blue-400">
          {fmt(data[data.length - 1]?.realized_pnl ?? 0)}
        </span>
        <span className="text-xs text-gray-500">Unrealized:</span>
        <span className="text-sm font-mono text-yellow-400">
          {fmt(data[data.length - 1]?.unrealized_pnl ?? 0)}
        </span>
      </div>
      <div className="flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1a1f2e" />
            <XAxis
              dataKey="global_ts"
              tick={{ fontSize: 10, fill: '#6b7280' }}
              tickFormatter={v => {
                const ts = Number(v)
                if (timeFmt === 'epochMs') {
                  const d = new Date(ts)
                  const hh = String(d.getUTCHours()).padStart(2, '0')
                  const mm = String(d.getUTCMinutes()).padStart(2, '0')
                  return `${hh}:${mm}`
                }
                const day = Math.floor(ts / 1_000_000) - 1
                const tick = ts % 1_000_000
                return `D${day}·${tick}`
              }}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 10, fill: '#6b7280' }}
              tickFormatter={v => fmt(v)}
              width={60}
            />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              labelFormatter={l => formatGlobalTs(Number(l))}
              formatter={(v: number, name: string) => [fmt(v), name]}
            />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <ReferenceLine y={0} stroke="#374151" strokeDasharray="4 4" />

            {fillLines.map(f => (
              <ReferenceLine
                key={`${f.global_ts}-${f.side}`}
                x={f.global_ts}
                stroke={f.side === 'BUY' ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)'}
                strokeWidth={1}
              />
            ))}

            <Line
              type="monotone"
              dataKey="total_pnl"
              name="Total PnL"
              stroke={pnlColor}
              dot={false}
              strokeWidth={2}
              isAnimationActive={false}
            />
            <Line
              type="monotone"
              dataKey="realized_pnl"
              name="Realized"
              stroke="#3b82f6"
              dot={false}
              strokeWidth={1.5}
              strokeDasharray="4 2"
              isAnimationActive={false}
            />
            <Line
              type="monotone"
              dataKey="unrealized_pnl"
              name="Unrealized"
              stroke="#eab308"
              dot={false}
              strokeWidth={1}
              strokeDasharray="2 4"
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
