import React from 'react'
import type { BacktestSummary } from '../types'

interface Props {
  summary: BacktestSummary
}

function StatBox({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="flex flex-col items-center px-4 py-2 border-r border-border last:border-r-0">
      <span className="text-xs text-gray-500">{label}</span>
      <span className={`text-sm font-mono font-semibold mt-0.5 ${color ?? 'text-gray-200'}`}>
        {value}
      </span>
    </div>
  )
}

function fmt(n: number) {
  return (n >= 0 ? '+' : '') + n.toLocaleString(undefined, { maximumFractionDigits: 0 })
}

export default function SummaryBar({ summary }: Props) {
  const pnlColor = summary.final_total_pnl >= 0 ? 'text-emerald-400' : 'text-red-400'
  const rlzColor = summary.final_realized_pnl >= 0 ? 'text-blue-400' : 'text-red-400'

  return (
    <div className="flex items-center bg-surface border-b border-border overflow-x-auto shrink-0">
      <StatBox label="Total PnL" value={fmt(summary.final_total_pnl)} color={pnlColor} />
      <StatBox label="Realized" value={fmt(summary.final_realized_pnl)} color={rlzColor} />
      <StatBox
        label="Unrealized"
        value={fmt(summary.final_unrealized_pnl)}
        color="text-yellow-400"
      />
      <StatBox label="Fills" value={String(summary.total_fills)} />
      <StatBox label="Closed Trades" value={String(summary.closed_trades)} color="text-gray-300" />
      <StatBox
        label="Open Trades"
        value={String(summary.open_trades)}
        color={summary.open_trades > 0 ? 'text-yellow-400' : 'text-gray-500'}
      />
    </div>
  )
}
