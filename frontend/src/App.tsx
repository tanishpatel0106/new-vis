import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { BarChart2, AlertTriangle } from 'lucide-react'
import FileUploadPanel from './components/FileUploadPanel'
import OHLCVChart, { type TooltipData } from './components/OHLCVChart'
import PriceLineChart from './components/PriceLineChart'
import IndicatorPaneChart from './components/IndicatorPaneChart'
import OrderBookPanel from './components/OrderBookPanel'
import PnLChart from './components/PnLChart'
import TradeHistory from './components/TradeHistory'
import SummaryBar from './components/SummaryBar'
import { IndicatorSelector } from './components/IndicatorSelector'
import { uploadFiles, fetchMarketData, runBacktest, getOrderBook } from './api/client'
import type { BacktestResult, OrderBookData, OHLCVCandle, Fill, IndicatorInstance } from './types'
import type { IChartApi } from 'lightweight-charts'
import { getIndicatorById } from './utils/indicatorRegistry'

type MainTab = 'chart' | 'pnl' | 'trades'

export default function App() {
  // Upload / config state
  const [positionLimit, setPositionLimit] = useState(50)
  const [candleInterval, setCandleInterval] = useState(60_000) // 1 min default (epoch-ms scale)
  const [isUploading, setIsUploading] = useState(false)
  const [uploadDone, setUploadDone] = useState(false)
  const [isRunning, setIsRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Data state
  const [products, setProducts] = useState<string[]>([])
  const [selectedProduct, setSelectedProduct] = useState('')
  const [backtestResult, setBacktestResult] = useState<BacktestResult | null>(null)

  // Indicator state (no external store needed)
  const [indicators, setIndicators] = useState<IndicatorInstance[]>([])

  const overlayIndicators = useMemo(
    () => indicators.filter(i => getIndicatorById(i.id)?.placement === 'overlay'),
    [indicators],
  )
  const paneIndicators = useMemo(
    () => indicators.filter(i => getIndicatorById(i.id)?.placement === 'pane'),
    [indicators],
  )

  // UI state
  const [mainTab, setMainTab] = useState<MainTab>('chart')
  const [orderBook, setOrderBook] = useState<OrderBookData | null>(null)
  const [obLoading, setObLoading] = useState(false)
  const [showOB, setShowOB] = useState(false)
  const [ohlcvTooltip, setOhlcvTooltip] = useState<TooltipData | null>(null)
  const [lineTooltip, setLineTooltip] = useState<{ time: number; value: number } | null>(null)

  // Chart sync — all registered charts share one logical time range
  const allChartsRef = useRef<Map<string, IChartApi>>(new Map())
  const isSyncingRef = useRef(false)
  // Hover debounce
  const hoverDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastHoverTsRef = useRef<number | null>(null)

  const candles = useMemo<OHLCVCandle[]>(
    () => selectedProduct && backtestResult ? (backtestResult.ohlcv[selectedProduct] ?? []) : [],
    [backtestResult, selectedProduct],
  )
  const fills = useMemo<Fill[]>(
    () => backtestResult ? backtestResult.order_fills.filter(f => f.product === selectedProduct) : [],
    [backtestResult, selectedProduct],
  )

  useEffect(() => {
    if (products.length > 0 && !selectedProduct) setSelectedProduct(products[0])
  }, [products, selectedProduct])

  // Register a chart for bi-directional time-scale sync with all other charts
  const registerChart = useCallback((id: string, chart: IChartApi) => {
    allChartsRef.current.set(id, chart)
    chart.timeScale().subscribeVisibleLogicalRangeChange(range => {
      if (isSyncingRef.current || !range) return
      isSyncingRef.current = true
      for (const [cid, c] of allChartsRef.current) {
        if (cid !== id) try { c.timeScale().setVisibleLogicalRange(range) } catch { /* stale ref */ }
      }
      isSyncingRef.current = false
    })
  }, [])

  const handleOHLCVReady = useCallback((chart: IChartApi) => {
    registerChart('ohlcv', chart)
  }, [registerChart])

  const handleLineReady = useCallback((chart: IChartApi) => {
    registerChart('line', chart)
  }, [registerChart])

  // Clean up stale chart refs when pane indicators are removed
  useEffect(() => {
    const live = new Set(['ohlcv', 'line', ...paneIndicators.map(i => i.key)])
    for (const key of allChartsRef.current.keys()) {
      if (!live.has(key)) allChartsRef.current.delete(key)
    }
  }, [paneIndicators])

  // Fetch order book (shared by click and hover)
  const fetchOB = useCallback(async (globalTs: number) => {
    if (!selectedProduct || lastHoverTsRef.current === globalTs) return
    lastHoverTsRef.current = globalTs
    setShowOB(true)
    setObLoading(true)
    try {
      const data = await getOrderBook(selectedProduct, globalTs)
      setOrderBook(data)
    } catch {
      // silently ignore hover fetch failures
    } finally {
      setObLoading(false)
    }
  }, [selectedProduct])

  const handleTimestampClick = useCallback((globalTs: number) => {
    lastHoverTsRef.current = null // force a fresh fetch on click
    fetchOB(globalTs)
  }, [fetchOB])

  // Debounced hover → order book update
  const handleHoverTimestamp = useCallback((globalTs: number | null) => {
    if (hoverDebounceRef.current) clearTimeout(hoverDebounceRef.current)
    if (globalTs == null) return
    hoverDebounceRef.current = setTimeout(() => {
      fetchOB(globalTs)
    }, 400)
  }, [fetchOB])

  // Handlers
  const handleUpload = useCallback(async (prices: File[], trades: File[], strategy: File | null) => {
    setError(null)
    setIsUploading(true)
    try {
      const res = await uploadFiles(prices, trades, strategy)
      setProducts(res.products)
      setUploadDone(true)
      // Prosperity data: use smaller candle interval
      setCandleInterval(5_000)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setIsUploading(false)
    }
  }, [])

  const handleFetchMarketData = useCallback(async (
    params: { symbol: string; start_date: string; end_date: string; api_key: string; api_secret: string },
    strategy: File | null,
  ) => {
    setError(null)
    setIsUploading(true)
    try {
      const res = await fetchMarketData(params)
      setProducts(res.products)
      if (strategy) {
        const fd = new FormData()
        fd.append('strategy_file', strategy)
        await fetch('http://localhost:8000/api/upload-strategy', { method: 'POST', body: fd })
      }
      setUploadDone(true)
      // Live data is epoch-ms; 60 s candles look good
      setCandleInterval(60_000)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setIsUploading(false)
    }
  }, [])

  const handleRunBacktest = useCallback(async () => {
    setError(null)
    setIsRunning(true)
    setBacktestResult(null)
    setOrderBook(null)
    setShowOB(false)
    lastHoverTsRef.current = null
    try {
      const result = await runBacktest(positionLimit, candleInterval)
      setBacktestResult(result)
      if (result.products.length > 0) {
        setProducts(result.products)
        setSelectedProduct(result.products[0])
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setIsRunning(false)
    }
  }, [positionLimit, candleInterval])

  const activeTooltip = ohlcvTooltip
    ? { label: 'OHLCV', items: [
        { k: 'O', v: String(ohlcvTooltip.open) },
        { k: 'H', v: String(ohlcvTooltip.high), cls: 'text-emerald-400' },
        { k: 'L', v: String(ohlcvTooltip.low), cls: 'text-red-400' },
        { k: 'C', v: String(ohlcvTooltip.close) },
        { k: 'V', v: String(ohlcvTooltip.volume), cls: 'text-blue-400' },
      ] }
    : lineTooltip
    ? { label: 'Line', items: [
        { k: 'Mid', v: String(lineTooltip.value), cls: 'text-indigo-400' },
      ] }
    : null

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-bg text-gray-200">
      {/* Top bar */}
      <header className="flex items-center gap-3 px-4 py-2.5 bg-surface border-b border-border shrink-0 flex-wrap gap-y-1">
        <BarChart2 size={18} className="text-violet-400" />
        <span className="text-sm font-semibold tracking-wide">Backtester</span>

        {backtestResult && (
          <>
            <div className="ml-4 flex items-center gap-2">
              <span className="text-xs text-gray-500">Product</span>
              <select
                value={selectedProduct}
                onChange={e => setSelectedProduct(e.target.value)}
                className="bg-bg border border-border rounded px-2 py-0.5 text-xs text-gray-200 focus:outline-none focus:border-violet-500"
              >
                {products.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>

            <div className="ml-2 flex gap-1">
              {(['chart', 'pnl', 'trades'] as MainTab[]).map(t => (
                <button
                  key={t}
                  onClick={() => setMainTab(t)}
                  className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                    mainTab === t ? 'bg-violet-700 text-white' : 'text-gray-500 hover:text-gray-300'
                  }`}
                >
                  {t === 'chart' ? 'Charts' : t === 'pnl' ? 'PnL' : 'Trades'}
                </button>
              ))}
            </div>

            {/* Indicator selector — only shown on chart tab */}
            {mainTab === 'chart' && (
              <div className="ml-2">
                <IndicatorSelector
                  selected={indicators}
                  onChange={setIndicators}
                />
              </div>
            )}
          </>
        )}

        {/* Hover tooltip */}
        {activeTooltip && mainTab === 'chart' && (
          <div className="ml-auto flex items-center gap-3 text-xs font-mono bg-bg/80 rounded px-3 py-1 border border-border">
            {activeTooltip.items.map(({ k, v, cls }) => (
              <React.Fragment key={k}>
                <span className="text-gray-500">{k}</span>
                <span className={cls ?? 'text-gray-200'}>{v}</span>
              </React.Fragment>
            ))}
          </div>
        )}
      </header>

      {/* Summary bar */}
      {backtestResult && <SummaryBar summary={backtestResult.summary} />}

      {/* Main body */}
      <div className="flex flex-1 overflow-hidden">
        <aside className="w-64 shrink-0 border-r border-border overflow-hidden flex flex-col bg-surface">
          <FileUploadPanel
            onUpload={handleUpload}
            onFetchMarketData={handleFetchMarketData}
            onRunBacktest={handleRunBacktest}
            positionLimit={positionLimit}
            onPositionLimitChange={setPositionLimit}
            candleInterval={candleInterval}
            onCandleIntervalChange={setCandleInterval}
            isRunning={isRunning}
            isUploading={isUploading}
            uploadDone={uploadDone}
            products={products}
            error={error}
          />
        </aside>

        <main className="flex flex-col flex-1 overflow-hidden">
          {!backtestResult && (
            <div className="flex flex-col items-center justify-center flex-1 gap-3 text-gray-600">
              <BarChart2 size={40} className="text-gray-700" />
              <p className="text-sm">Upload data files and a strategy, then run the backtest.</p>
              {error && (
                <div className="flex items-center gap-2 text-red-400 text-sm bg-red-400/10 rounded px-3 py-2 max-w-lg">
                  <AlertTriangle size={14} />
                  <span className="whitespace-pre-wrap break-all">{error}</span>
                </div>
              )}
            </div>
          )}

          {backtestResult && (
            <div className="flex flex-1 overflow-hidden">
              <div className="flex flex-col flex-1 overflow-hidden">

                {mainTab === 'chart' && (
                  <div className="flex flex-col flex-1 overflow-hidden">
                    {/* OHLCV — 58% */}
                    <div className="flex flex-col overflow-hidden" style={{ flex: '58' }}>
                      <div className="flex items-center gap-2 px-3 py-1 bg-surface border-b border-border shrink-0">
                        <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/70" />
                        <span className="text-xs text-gray-400 font-medium">Candlestick (OHLCV)</span>
                        <span className="ml-auto text-xs text-gray-600 italic">scroll / pinch to zoom · hover to preview order book · click to lock</span>
                      </div>
                      <div className="flex-1 p-1">
                        <OHLCVChart
                          candles={candles}
                          fills={fills}
                          candleInterval={candleInterval}
                          indicators={indicators}
                          onTimestampClick={handleTimestampClick}
                          onHoverTimestamp={handleHoverTimestamp}
                          onHover={d => { setOhlcvTooltip(d); if (d) setLineTooltip(null) }}
                          onChartReady={handleOHLCVReady}
                        />
                      </div>
                    </div>

                    <div className="h-px bg-border shrink-0" />

                    {/* Line — 42% */}
                    <div className="flex flex-col overflow-hidden" style={{ flex: '42' }}>
                      <div className="flex items-center gap-2 px-3 py-1 bg-surface border-b border-border shrink-0">
                        <span className="w-2.5 h-0.5 rounded-full bg-indigo-400" />
                        <span className="text-xs text-gray-400 font-medium">Mid Price (line)</span>
                      </div>
                      <div className="flex-1 p-1">
                        <PriceLineChart
                          candles={candles}
                          fills={fills}
                          candleInterval={candleInterval}
                          onTimestampClick={handleTimestampClick}
                          onHoverTimestamp={handleHoverTimestamp}
                          onHover={d => { setLineTooltip(d); if (d) setOhlcvTooltip(null) }}
                          onChartReady={handleLineReady}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {mainTab === 'pnl' && (
                  <div className="flex-1 overflow-hidden">
                    <PnLChart
                      pnlHistory={backtestResult.pnl_history}
                      fills={backtestResult.order_fills}
                      selectedProduct={selectedProduct}
                    />
                  </div>
                )}

                {mainTab === 'trades' && (
                  <div className="flex-1 overflow-hidden">
                    <TradeHistory
                      fills={backtestResult.order_fills}
                      lifecycles={backtestResult.trade_lifecycles}
                      selectedProduct={selectedProduct}
                      onTimestampClick={handleTimestampClick}
                    />
                  </div>
                )}
              </div>

              {/* Order book side panel */}
              {showOB && (
                <div className="w-72 shrink-0 overflow-hidden flex flex-col">
                  <OrderBookPanel
                    data={orderBook}
                    loading={obLoading}
                    onClose={() => setShowOB(false)}
                  />
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Strategy logs footer */}
      {backtestResult?.logs && backtestResult.logs.length > 0 && (
        <div className="border-t border-border bg-surface px-4 py-2 text-xs text-red-400 max-h-24 overflow-y-auto shrink-0">
          <span className="font-semibold text-gray-500 mr-2">Strategy Logs:</span>
          {backtestResult.logs.map((l, i) => <div key={i}>{l}</div>)}
        </div>
      )}
    </div>
  )
}
