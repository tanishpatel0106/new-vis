import React, { useMemo } from 'react'
import { X, TrendingUp, TrendingDown } from 'lucide-react'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell,
} from 'recharts'
import type { OrderBookData } from '../types'
import { formatGlobalTs } from '../utils/timeFormat'

interface Props {
  data: OrderBookData | null
  loading: boolean
  onClose: () => void
}

function fmt(n: number) {
  return n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

export default function OrderBookPanel({ data, loading, onClose }: Props) {
  // Build cumulative depth data for chart
  const depthData = useMemo(() => {
    if (!data) return []

    const bids = [...data.bids].sort((a, b) => b.price - a.price)
    const asks = [...data.asks].sort((a, b) => a.price - b.price)

    const rows: { price: number; bidVol: number; askVol: number }[] = []

    let cumBid = 0
    for (const b of bids) {
      cumBid += b.volume
      rows.unshift({ price: b.price, bidVol: cumBid, askVol: 0 })
    }

    let cumAsk = 0
    for (const a of asks) {
      cumAsk += a.volume
      rows.push({ price: a.price, bidVol: 0, askVol: cumAsk })
    }

    return rows
  }, [data])

  // Max levels for ladder (up to 3 per side, padded to equal length)
  const bids = data ? [...data.bids].sort((a, b) => b.price - a.price) : []
  const asks = data ? [...data.asks].sort((a, b) => a.price - b.price) : []
  const maxRows = Math.max(bids.length, asks.length, 0)

  const spread = data && bids[0] && asks[0] ? asks[0].price - bids[0].price : null
  const maxVol = Math.max(...bids.map(b => b.volume), ...asks.map(a => a.volume), 1)

  return (
    <div className="flex flex-col h-full bg-surface border-l border-border">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
        <div>
          <span className="text-sm font-semibold text-gray-200">
            {data ? data.product : 'Order Book'}
          </span>
          {data && (
            <span className="ml-2 text-xs text-gray-500">
              {formatGlobalTs(data.global_ts)}
            </span>
          )}
        </div>
        <button onClick={onClose} className="text-gray-500 hover:text-gray-300 transition-colors">
          <X size={16} />
        </button>
      </div>

      {loading && (
        <div className="flex items-center justify-center flex-1 text-gray-500 text-sm">
          Loading…
        </div>
      )}

      {!loading && !data && (
        <div className="flex items-center justify-center flex-1 text-gray-600 text-sm text-center px-4">
          Click any candle to see the order book at that timestamp.
        </div>
      )}

      {!loading && data && (
        <div className="flex-1 overflow-y-auto">
          {/* Mid price + spread */}
          <div className="flex items-center justify-between px-4 py-2 border-b border-border text-xs">
            <span className="text-gray-400">
              Mid: <span className="text-gray-200 font-mono">{data.mid_price != null ? fmt(data.mid_price) : '—'}</span>
            </span>
            {spread != null && (
              <span className="text-gray-400">
                Spread: <span className="text-yellow-400 font-mono">{fmt(spread)}</span>
              </span>
            )}
          </div>

          {/* Depth chart */}
          {depthData.length > 0 && (
            <div className="px-2 pt-3 pb-1">
              <p className="text-xs text-gray-500 mb-1 px-2">Market Depth</p>
              <ResponsiveContainer width="100%" height={90}>
                <BarChart data={depthData} margin={{ top: 0, right: 4, bottom: 0, left: -20 }}>
                  <XAxis dataKey="price" tick={{ fontSize: 9, fill: '#6b7280' }} interval="preserveStartEnd" />
                  <YAxis tick={{ fontSize: 9, fill: '#6b7280' }} />
                  <Tooltip
                    contentStyle={{ background: '#1e2235', border: '1px solid #2d3244', borderRadius: 4, fontSize: 11 }}
                    labelFormatter={l => `Price: ${l}`}
                  />
                  <Bar dataKey="bidVol" name="Bid (cum)" stackId="a">
                    {depthData.map((_, i) => (
                      <Cell key={i} fill={depthData[i].bidVol > 0 ? 'rgba(34,197,94,0.6)' : 'transparent'} />
                    ))}
                  </Bar>
                  <Bar dataKey="askVol" name="Ask (cum)" stackId="a">
                    {depthData.map((_, i) => (
                      <Cell key={i} fill={depthData[i].askVol > 0 ? 'rgba(239,68,68,0.6)' : 'transparent'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Order book ladder */}
          <div className="px-4 pb-3">
            <p className="text-xs text-gray-500 mb-2">Order Book</p>
            <div className="grid grid-cols-2 gap-2 text-xs font-mono">
              {/* Asks header */}
              <div className="text-red-400 font-semibold flex items-center gap-1">
                <TrendingUp size={10} /> Ask Price / Vol
              </div>
              <div className="text-emerald-400 font-semibold flex items-center gap-1">
                <TrendingDown size={10} /> Bid Price / Vol
              </div>

              {/* Rows — asks in reverse (best ask at bottom, closest to mid) */}
              {[...Array(maxRows)].map((_, i) => {
                const ask = asks[maxRows - 1 - i]
                const bid = bids[i]
                return (
                  <React.Fragment key={i}>
                    {ask ? (
                      <div className="flex items-center gap-1">
                        <div
                          className="h-4 rounded-sm bg-red-500/20 mr-1"
                          style={{ width: `${(ask.volume / maxVol) * 48}px`, minWidth: 2 }}
                        />
                        <span className="text-red-300">{fmt(ask.price)}</span>
                        <span className="text-gray-500 ml-auto">{ask.volume}</span>
                      </div>
                    ) : <div />}
                    {bid ? (
                      <div className="flex items-center gap-1">
                        <div
                          className="h-4 rounded-sm bg-emerald-500/20 mr-1"
                          style={{ width: `${(bid.volume / maxVol) * 48}px`, minWidth: 2 }}
                        />
                        <span className="text-emerald-300">{fmt(bid.price)}</span>
                        <span className="text-gray-500 ml-auto">{bid.volume}</span>
                      </div>
                    ) : <div />}
                  </React.Fragment>
                )
              })}
            </div>
          </div>

          {/* Strategy fills at this tick */}
          {data.strategy_fills.length > 0 && (
            <div className="px-4 pb-3 border-t border-border pt-3">
              <p className="text-xs text-gray-500 mb-2">Strategy Fills</p>
              <div className="space-y-1">
                {data.strategy_fills.map((f, i) => (
                  <div key={i} className="flex items-center justify-between text-xs font-mono">
                    <span className={f.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'}>
                      {f.side}
                    </span>
                    <span className="text-gray-300">{f.quantity} @ {fmt(f.price)}</span>
                    <span className="text-gray-500">{f.product}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Market trades at this tick */}
          {data.market_trades.length > 0 && (
            <div className="px-4 pb-3 border-t border-border pt-3">
              <p className="text-xs text-gray-500 mb-2">Market Trades</p>
              <div className="space-y-1">
                {data.market_trades.map((t, i) => (
                  <div key={i} className="flex items-center justify-between text-xs font-mono">
                    <span className="text-yellow-400">{t.quantity}</span>
                    <span className="text-gray-300">@ {fmt(t.price)}</span>
                    <span className="text-gray-600 truncate max-w-[80px]">
                      {t.buyer || t.seller || '—'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
