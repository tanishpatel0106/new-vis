import type { BacktestResult, OrderBookData } from '../types'

const BASE = 'http://localhost:8000'

async function check(res: Response): Promise<Response> {
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res
}

export async function uploadFiles(
  pricesFiles: File[],
  tradesFiles: File[],
  strategyFile: File | null,
): Promise<{ products: string[]; price_rows: number; trade_rows: number }> {
  const fd = new FormData()
  pricesFiles.forEach(f => fd.append('prices_files', f))
  tradesFiles.forEach(f => fd.append('trades_files', f))
  if (strategyFile) fd.append('strategy_file', strategyFile)
  const res = await check(await fetch(`${BASE}/api/upload`, { method: 'POST', body: fd }))
  return res.json()
}

export async function uploadStrategy(file: File): Promise<void> {
  const fd = new FormData()
  fd.append('strategy_file', file)
  await check(await fetch(`${BASE}/api/upload-strategy`, { method: 'POST', body: fd }))
}

export async function runBacktest(
  positionLimit: number,
  candleInterval: number,
): Promise<BacktestResult> {
  const fd = new FormData()
  fd.append('position_limit', String(positionLimit))
  fd.append('candle_interval', String(candleInterval))
  const res = await check(await fetch(`${BASE}/api/run-backtest`, { method: 'POST', body: fd }))
  return res.json()
}

export async function getOrderBook(product: string, globalTs: number): Promise<OrderBookData> {
  const res = await check(
    await fetch(`${BASE}/api/orderbook/${encodeURIComponent(product)}/${globalTs}`),
  )
  return res.json()
}

export async function fetchMarketData(params: {
  symbol: string
  start_date: string
  end_date: string
  api_key: string
  api_secret: string
}): Promise<{ products: string[]; price_rows: number }> {
  const res = await check(
    await fetch(`${BASE}/api/fetch-market-data`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),
  )
  return res.json()
}

export async function getStatus(): Promise<{
  prices_loaded: boolean
  trades_loaded: boolean
  strategy_loaded: boolean
  backtest_done: boolean
  products: string[]
}> {
  const res = await check(await fetch(`${BASE}/api/status`))
  return res.json()
}
