import React, { useState, useMemo } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { Fill, TradeLifecycle } from '../types'

interface Props {
  fills: Fill[]
  lifecycles: TradeLifecycle[]
  selectedProduct: string
  onTimestampClick: (globalTs: number) => void
}

type Tab = 'fills' | 'lifecycle'

function fmt(n: number) {
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

function pnlColor(pnl: number | null) {
  if (pnl == null) return 'text-gray-500'
  return pnl >= 0 ? 'text-emerald-400' : 'text-red-400'
}

export default function TradeHistory({ fills, lifecycles, selectedProduct, onTimestampClick }: Props) {
  const [tab, setTab] = useState<Tab>('fills')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')

  const filteredFills = useMemo(
    () => fills.filter(f => !selectedProduct || f.product === selectedProduct),
    [fills, selectedProduct],
  )

  const filteredLifecycles = useMemo(
    () => lifecycles.filter(l => !selectedProduct || l.product === selectedProduct),
    [lifecycles, selectedProduct],
  )

  const sortedFills = useMemo(
    () => [...filteredFills].sort((a, b) => sortDir === 'asc' ? a.global_ts - b.global_ts : b.global_ts - a.global_ts),
    [filteredFills, sortDir],
  )

  const sortedLifecycles = useMemo(
    () => [...filteredLifecycles].sort((a, b) => sortDir === 'asc' ? a.open_ts - b.open_ts : b.open_ts - a.open_ts),
    [filteredLifecycles, sortDir],
  )

  const totalPnl = filteredLifecycles.reduce((acc, l) => acc + (l.pnl ?? 0), 0)

  return (
    <div className="flex flex-col h-full">
      {/* Tab bar */}
      <div className="flex items-center gap-1 px-4 py-2 border-b border-border shrink-0">
        {(['fills', 'lifecycle'] as Tab[]).map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-1 rounded text-xs font-medium transition-colors capitalize ${
              tab === t ? 'bg-violet-700 text-white' : 'text-gray-500 hover:text-gray-300'
            }`}
          >
            {t === 'fills' ? `Fills (${filteredFills.length})` : `Lifecycle (${filteredLifecycles.length})`}
          </button>
        ))}
        {tab === 'lifecycle' && filteredLifecycles.length > 0 && (
          <span className={`ml-auto text-xs font-mono font-semibold ${totalPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
            Closed PnL: {totalPnl >= 0 ? '+' : ''}{fmt(totalPnl)}
          </span>
        )}
        <button
          onClick={() => setSortDir(d => d === 'asc' ? 'desc' : 'asc')}
          className="ml-auto text-gray-500 hover:text-gray-300 flex items-center gap-0.5 text-xs"
          title="Toggle sort"
        >
          {sortDir === 'asc' ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          Time
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {tab === 'fills' && (
          <table className="w-full text-xs font-mono">
            <thead className="sticky top-0 bg-surface">
              <tr className="text-gray-500 border-b border-border">
                <th className="px-3 py-2 text-left">Timestamp</th>
                <th className="px-3 py-2 text-left">Product</th>
                <th className="px-3 py-2 text-left">Side</th>
                <th className="px-3 py-2 text-right">Price</th>
                <th className="px-3 py-2 text-right">Qty</th>
                <th className="px-3 py-2 text-right">Value</th>
              </tr>
            </thead>
            <tbody>
              {sortedFills.map((f, i) => (
                <tr
                  key={i}
                  className="border-b border-border/50 hover:bg-white/5 cursor-pointer transition-colors"
                  onClick={() => onTimestampClick(f.global_ts)}
                >
                  <td className="px-3 py-1.5 text-gray-400">{f.timestamp}</td>
                  <td className="px-3 py-1.5 text-gray-300 truncate max-w-[120px]">{f.product}</td>
                  <td className={`px-3 py-1.5 font-semibold ${f.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'}`}>
                    {f.side}
                  </td>
                  <td className="px-3 py-1.5 text-right text-gray-200">{fmt(f.price)}</td>
                  <td className="px-3 py-1.5 text-right text-gray-300">{f.quantity}</td>
                  <td className="px-3 py-1.5 text-right text-gray-400">
                    {fmt(f.price * f.quantity)}
                  </td>
                </tr>
              ))}
              {sortedFills.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-gray-600">
                    No fills yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}

        {tab === 'lifecycle' && (
          <table className="w-full text-xs font-mono">
            <thead className="sticky top-0 bg-surface">
              <tr className="text-gray-500 border-b border-border">
                <th className="px-3 py-2 text-left">#</th>
                <th className="px-3 py-2 text-left">Product</th>
                <th className="px-3 py-2 text-left">Dir</th>
                <th className="px-3 py-2 text-right">Qty</th>
                <th className="px-3 py-2 text-right">Open T / Price</th>
                <th className="px-3 py-2 text-right">Close T / Price</th>
                <th className="px-3 py-2 text-right">PnL</th>
                <th className="px-3 py-2 text-center">Status</th>
              </tr>
            </thead>
            <tbody>
              {sortedLifecycles.map(l => (
                <tr
                  key={l.id}
                  className="border-b border-border/50 hover:bg-white/5 cursor-pointer transition-colors"
                  onClick={() => onTimestampClick(
                    // map original ts to global — best-effort
                    l.open_ts,
                  )}
                >
                  <td className="px-3 py-1.5 text-gray-600">{l.id}</td>
                  <td className="px-3 py-1.5 text-gray-300 truncate max-w-[100px]">{l.product}</td>
                  <td className={`px-3 py-1.5 font-semibold ${l.direction === 'LONG' ? 'text-emerald-400' : 'text-red-400'}`}>
                    {l.direction}
                  </td>
                  <td className="px-3 py-1.5 text-right text-gray-300">{l.quantity}</td>
                  <td className="px-3 py-1.5 text-right text-gray-400">
                    {l.open_ts} / {fmt(l.open_price)}
                  </td>
                  <td className="px-3 py-1.5 text-right text-gray-400">
                    {l.close_ts != null ? `${l.close_ts} / ${fmt(l.close_price!)}` : '—'}
                  </td>
                  <td className={`px-3 py-1.5 text-right font-semibold ${pnlColor(l.pnl)}`}>
                    {l.pnl != null ? (l.pnl >= 0 ? '+' : '') + fmt(l.pnl) : '—'}
                  </td>
                  <td className="px-3 py-1.5 text-center">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] ${
                      l.status === 'closed' ? 'bg-gray-700 text-gray-400' : 'bg-yellow-700/40 text-yellow-400'
                    }`}>
                      {l.status}
                    </span>
                  </td>
                </tr>
              ))}
              {sortedLifecycles.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-gray-600">
                    No trades yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
