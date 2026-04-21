import React, { useRef, useState } from 'react'
import { Upload, FileText, Code, ChevronDown, ChevronUp, Settings, TrendingUp, Database } from 'lucide-react'

interface MarketDataParams {
  symbol: string
  start_date: string
  end_date: string
  api_key: string
  api_secret: string
}

interface Props {
  onUpload: (prices: File[], trades: File[], strategy: File | null) => void
  onFetchMarketData: (params: MarketDataParams, strategy: File | null) => void
  onRunBacktest: () => void
  positionLimit: number
  onPositionLimitChange: (v: number) => void
  candleInterval: number
  onCandleIntervalChange: (v: number) => void
  isRunning: boolean
  isUploading: boolean
  uploadDone: boolean
  products: string[]
  error: string | null
}

function DropZone({
  label,
  files,
  onFiles,
  accept,
  multiple,
  icon: Icon,
}: {
  label: string
  files: File[]
  onFiles: (fs: File[]) => void
  accept: string
  multiple: boolean
  icon: React.ElementType
}) {
  const ref = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  const handle = (fs: FileList | null) => {
    if (!fs) return
    onFiles(Array.from(fs))
  }

  return (
    <div
      className={`border-2 border-dashed rounded-lg p-3 cursor-pointer transition-colors ${
        dragging ? 'border-violet-500 bg-violet-500/10' : 'border-border hover:border-violet-600'
      }`}
      onClick={() => ref.current?.click()}
      onDragOver={e => { e.preventDefault(); setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={e => { e.preventDefault(); setDragging(false); handle(e.dataTransfer.files) }}
    >
      <input
        ref={ref}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={e => handle(e.target.files)}
      />
      <div className="flex items-center gap-2 text-sm">
        <Icon size={16} className="text-violet-400 shrink-0" />
        <span className="text-gray-400 truncate">{label}</span>
      </div>
      {files.length > 0 && (
        <div className="mt-2 space-y-1">
          {files.map(f => (
            <div key={f.name} className="text-xs text-emerald-400 truncate flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
              {f.name}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

type DataMode = 'csv' | 'live'

export default function FileUploadPanel({
  onUpload,
  onFetchMarketData,
  onRunBacktest,
  positionLimit,
  onPositionLimitChange,
  candleInterval,
  onCandleIntervalChange,
  isRunning,
  isUploading,
  uploadDone,
  products,
  error,
}: Props) {
  // CSV mode state
  const [pricesFiles, setPricesFiles] = useState<File[]>([])
  const [tradesFiles, setTradesFiles] = useState<File[]>([])
  const [strategyFile, setStrategyFile] = useState<File | null>(null)

  // Live data mode state
  const [symbol, setSymbol] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [apiSecret, setApiSecret] = useState('')
  const [liveStrategyFile, setLiveStrategyFile] = useState<File | null>(null)

  const [mode, setMode] = useState<DataMode>('csv')
  const [showConfig, setShowConfig] = useState(false)

  const canUpload = mode === 'csv' ? pricesFiles.length > 0 : symbol.trim().length > 0 && startDate.length > 0
  const canRun = uploadDone

  const handleLoad = () => {
    if (mode === 'csv') {
      onUpload(pricesFiles, tradesFiles, strategyFile)
    } else {
      onFetchMarketData(
        {
          symbol: symbol.trim().toUpperCase(),
          start_date: startDate,
          end_date: endDate || startDate,
          api_key: apiKey,
          api_secret: apiSecret,
        },
        liveStrategyFile,
      )
    }
  }

  return (
    <div className="flex flex-col gap-3 p-4 h-full overflow-y-auto">
      {/* Mode tabs */}
      <div className="flex rounded-lg overflow-hidden border border-border text-xs font-medium">
        <button
          onClick={() => setMode('csv')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 transition-colors ${
            mode === 'csv' ? 'bg-violet-700 text-white' : 'text-gray-500 hover:text-gray-300 bg-transparent'
          }`}
        >
          <Database size={11} />
          CSV Upload
        </button>
        <button
          onClick={() => setMode('live')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 transition-colors ${
            mode === 'live' ? 'bg-violet-700 text-white' : 'text-gray-500 hover:text-gray-300 bg-transparent'
          }`}
        >
          <TrendingUp size={11} />
          Live Data
        </button>
      </div>

      {/* CSV mode */}
      {mode === 'csv' && (
        <>
          <h2 className="text-sm font-semibold text-gray-200 uppercase tracking-wider">Data Files</h2>
          <DropZone
            label="Prices CSV(s)"
            files={pricesFiles}
            onFiles={setPricesFiles}
            accept=".csv"
            multiple
            icon={FileText}
          />
          <DropZone
            label="Trades CSV(s) (optional)"
            files={tradesFiles}
            onFiles={setTradesFiles}
            accept=".csv"
            multiple
            icon={FileText}
          />

          <h2 className="text-sm font-semibold text-gray-200 uppercase tracking-wider mt-1">Strategy</h2>
          <DropZone
            label="strategy.py"
            files={strategyFile ? [strategyFile] : []}
            onFiles={fs => setStrategyFile(fs[0] ?? null)}
            accept=".py"
            multiple={false}
            icon={Code}
          />
        </>
      )}

      {/* Live data mode */}
      {mode === 'live' && (
        <>
          <h2 className="text-sm font-semibold text-gray-200 uppercase tracking-wider">Stock & Dates</h2>

          <div className="space-y-2">
            <div>
              <label className="text-xs text-gray-400 block mb-1">Symbol</label>
              <input
                type="text"
                placeholder="e.g. AAPL"
                value={symbol}
                onChange={e => setSymbol(e.target.value.toUpperCase())}
                className="w-full bg-bg border border-border rounded px-2 py-1.5 text-sm text-gray-200 placeholder-gray-600 focus:outline-none focus:border-violet-500 uppercase"
              />
            </div>
            <div>
              <label className="text-xs text-gray-400 block mb-1">Start Date</label>
              <input
                type="date"
                value={startDate}
                onChange={e => setStartDate(e.target.value)}
                className="w-full bg-bg border border-border rounded px-2 py-1.5 text-sm text-gray-200 focus:outline-none focus:border-violet-500"
              />
            </div>
            <div>
              <label className="text-xs text-gray-400 block mb-1">End Date <span className="text-gray-600">(optional, defaults to start)</span></label>
              <input
                type="date"
                value={endDate}
                min={startDate}
                onChange={e => setEndDate(e.target.value)}
                className="w-full bg-bg border border-border rounded px-2 py-1.5 text-sm text-gray-200 focus:outline-none focus:border-violet-500"
              />
            </div>
          </div>

          <h2 className="text-sm font-semibold text-gray-200 uppercase tracking-wider mt-1">Alpaca API Keys</h2>
          <p className="text-xs text-gray-500 -mt-1">
            Free paper-trading account at <span className="text-violet-400">alpaca.markets</span>. Provides real NBBO quotes; L2/L3 depth is simulated.
          </p>
          <div className="space-y-2">
            <div>
              <label className="text-xs text-gray-400 block mb-1">API Key ID</label>
              <input
                type="text"
                placeholder="PK..."
                value={apiKey}
                onChange={e => setApiKey(e.target.value)}
                className="w-full bg-bg border border-border rounded px-2 py-1.5 text-sm text-gray-200 placeholder-gray-600 focus:outline-none focus:border-violet-500 font-mono"
              />
            </div>
            <div>
              <label className="text-xs text-gray-400 block mb-1">Secret Key</label>
              <input
                type="password"
                placeholder="••••••••"
                value={apiSecret}
                onChange={e => setApiSecret(e.target.value)}
                className="w-full bg-bg border border-border rounded px-2 py-1.5 text-sm text-gray-200 placeholder-gray-600 focus:outline-none focus:border-violet-500 font-mono"
              />
            </div>
          </div>

          <h2 className="text-sm font-semibold text-gray-200 uppercase tracking-wider mt-1">Strategy</h2>
          <DropZone
            label="strategy.py"
            files={liveStrategyFile ? [liveStrategyFile] : []}
            onFiles={fs => setLiveStrategyFile(fs[0] ?? null)}
            accept=".py"
            multiple={false}
            icon={Code}
          />
        </>
      )}

      <button
        disabled={!canUpload || isUploading}
        onClick={handleLoad}
        className="w-full py-2 rounded-lg text-sm font-medium transition-colors bg-violet-700 hover:bg-violet-600 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {mode === 'csv' ? <Upload size={14} /> : <TrendingUp size={14} />}
        {isUploading
          ? mode === 'live' ? 'Fetching…' : 'Uploading…'
          : mode === 'live' ? 'Fetch Market Data' : 'Upload Files'}
      </button>

      {uploadDone && products.length > 0 && (
        <div className="text-xs text-emerald-400 bg-emerald-400/10 rounded px-2 py-1">
          ✓ {products.length} product{products.length > 1 ? 's' : ''}: {products.join(', ')}
        </div>
      )}

      {/* Config */}
      <button
        onClick={() => setShowConfig(v => !v)}
        className="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-300 transition-colors mt-1"
      >
        <Settings size={12} />
        Configuration
        {showConfig ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
      </button>

      {showConfig && (
        <div className="space-y-3 bg-surface rounded-lg p-3 border border-border">
          <div>
            <label className="text-xs text-gray-400 block mb-1">Position Limit</label>
            <input
              type="number"
              min={1}
              value={positionLimit}
              onChange={e => onPositionLimitChange(Number(e.target.value))}
              className="w-full bg-bg border border-border rounded px-2 py-1 text-sm text-gray-200 focus:outline-none focus:border-violet-500"
            />
          </div>
          <div>
            <label className="text-xs text-gray-400 block mb-1">Candle Interval (ms)</label>
            <input
              type="number"
              min={100}
              step={100}
              value={candleInterval}
              onChange={e => onCandleIntervalChange(Number(e.target.value))}
              className="w-full bg-bg border border-border rounded px-2 py-1 text-sm text-gray-200 focus:outline-none focus:border-violet-500"
            />
          </div>
        </div>
      )}

      <button
        disabled={!canRun || isRunning}
        onClick={onRunBacktest}
        className="w-full py-2 rounded-lg text-sm font-semibold transition-colors bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed mt-1"
      >
        {isRunning ? 'Running…' : '▶ Run Backtest'}
      </button>

      {error && (
        <div className="text-xs text-red-400 bg-red-400/10 rounded px-2 py-2 whitespace-pre-wrap break-all">
          {error}
        </div>
      )}
    </div>
  )
}
