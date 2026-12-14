"use client"

import { useState, useEffect, useCallback, useRef, useMemo } from "react"
import Link from "next/link"
import Image from "next/image"
import dynamic from "next/dynamic"
import {
  ExternalLink,
  Search,
  Zap,
  ArrowUpRight,
  ArrowDownRight,
  Wifi,
  WifiOff,
  X,
  Rocket,
  Copy,
  Check,
  Sun,
  Moon,
} from "lucide-react"

import type { ChartUpdateFn } from "./price-chart"

const PriceChart = dynamic(() => import("./price-chart").then(m => m.PriceChart), { ssr: false }) as any
import { TokenInsights } from "./token-insights"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { TokenAnalysis } from "./token-analysis"

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const API = "/indexer/api/v1"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B"
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M"
  if (n >= 1e3) return (n / 1e3).toFixed(2) + "K"
  if (n >= 1) return n.toFixed(2)
  if (n >= 0.0001) return n.toFixed(6)
  if (n > 0) return n.toExponential(2)
  return "0"
}

function fmtUsd(n: number): string {
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B"
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M"
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(2) + "K"
  if (n >= 0.01) return "$" + n.toFixed(2)
  if (n > 0) return "$" + n.toFixed(6)
  return "$0"
}

function truncAddr(a: string): string {
  if (!a || a.length < 10) return a || ""
  return a.slice(0, 6) + "..." + a.slice(-4)
}

function timeAgo(ts: string): string {
  const s = Math.floor((Date.now() - new Date(ts).getTime()) / 1000)
  if (s < 5) return "now"
  if (s < 60) return s + "s"
  if (s < 3600) return Math.floor(s / 60) + "m"
  if (s < 86400) return Math.floor(s / 3600) + "h"
  return Math.floor(s / 86400) + "d"
}

function fmtPctChange(n: number | undefined): { text: string; color: string } {
  if (n == null || isNaN(n)) return { text: "—", color: "text-[var(--nx-text-muted)]" }
  const sign = n >= 0 ? "+" : ""
  return {
    text: `${sign}${n.toFixed(2)}%`,
    color: n > 0 ? "text-[var(--nx-success)]" : n < 0 ? "text-[var(--nx-danger)]" : "text-[var(--nx-text-secondary)]",
  }
}

const REF_TOKENS = new Set([
  "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  "0xdac17f958d2ee523a2206206994597c13d831ec7",
  "0x6b175474e89094c44da98b954eedeac495271d0f",
  "0x0000000000000000000000000000000000000000",
])

function swapSide(s: any, selectedAddr: string): "buy" | "sell" {
  // Determine buy/sell relative to the selected token.
  // V2/V3: pool-perspective amounts. Negative = pool sent to user = BUY.
  // V4: swapper-perspective amounts. Positive = user received = BUY. (inverted!)
  const isSelected0 = s.token0 === selectedAddr ||
    (selectedAddr === "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2" && s.token0 === "0x0000000000000000000000000000000000000000") ||
    (selectedAddr === "0x0000000000000000000000000000000000000000" && s.token0 === "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2")

  const amt = parseFloat(isSelected0 ? s.amount0 : s.amount1)
  if (amt === 0) return "buy"

  if (s.dexType === "v4") {
    return amt > 0 ? "buy" : "sell"
  }
  return amt < 0 ? "buy" : "sell"
}

async function api<T = any>(path: string): Promise<T | null> {
  try {
    const r = await fetch(API + path)
    const j = await r.json()
    return j.success ? j.data : null
  } catch { return null }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Swap {
  _id: string; pool: string; token0: string; token1: string
  dexType: string; amount0: string; amount1: string
  priceToken0Usd: number; priceToken1Usd: number; volumeUsd: number
  maker: string; txFrom?: string; txHash: string; timestamp: string; blockNumber: number
  token0Symbol?: string; token1Symbol?: string
}
interface Candle {
  timestamp: string; open: number; high: number; low: number
  close: number; volume: number; txCount: number
}
interface TokenResult {
  address: string; name: string; symbol: string
  lastPriceUsd: number; poolCount: number
}
interface NewLaunch {
  address: string
  token0: string; token1: string
  dexType: string; dexName: string
  fee: number
  liquidity: string
  reserve0: string; reserve1: string
  createdBlock: number; createdAt: string
  hooks: string | null
  token0Meta: { symbol: string; name: string; lastPriceUsd: number; decimals: number; totalSupply: string } | null
  token1Meta: { symbol: string; name: string; lastPriceUsd: number; decimals: number; totalSupply: string } | null
  riskScore?: number
  isRugged?: boolean
  isHoneypot?: boolean
  buyTax?: number | null
  sellTax?: number | null
  deployerRugRate?: number
  hookRiskLevel?: string | null
}

// ---------------------------------------------------------------------------
// Known token symbol cache
// ---------------------------------------------------------------------------

const KNOWN: Record<string, string> = {
  "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2": "WETH",
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": "USDC",
  "0xdac17f958d2ee523a2206206994597c13d831ec7": "USDT",
  "0x6b175474e89094c44da98b954eedeac495271d0f": "DAI",
  "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599": "WBTC",
  "0x0000000000000000000000000000000000000000": "ETH",
}

function sym(addr: string): string {
  return KNOWN[addr] || truncAddr(addr)
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function LaunchTimer({ createdAt }: { createdAt: string }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 1000)
    return () => clearInterval(id)
  }, [])
  const s = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (n: number) => n.toString().padStart(2, "0")
  const text = h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`
  const color = s < 60 ? "text-[var(--nx-success)]" : s < 300 ? "text-[var(--nx-accent)]" : s < 3600 ? "text-[var(--nx-text-secondary)]" : "text-[var(--nx-text-muted)]"
  return <span className={`${color} ml-auto text-[10px] font-mono tabular-nums`}>{text}</span>
}

function TimeframeButton({ tf, active, onClick }: {
  tf: string; active: boolean; onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-1 rounded text-xs font-mono transition-all ${
        active
          ? "bg-[var(--nx-accent-subtle)] text-[var(--nx-accent)] border border-[var(--nx-border-accent)]"
          : "text-[var(--nx-text-muted)] hover:text-[var(--nx-text-secondary)] border border-transparent"
      }`}
    >
      {tf}
    </button>
  )
}

function FilterPill({ label, active, onClick }: {
  label: string; active: boolean; onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className={`px-2.5 py-1 rounded text-xs font-mono transition-all ${
        active
          ? "bg-[var(--nx-accent-subtle)] text-[var(--nx-accent)] border border-[var(--nx-border-accent)]"
          : "text-[var(--nx-text-muted)] hover:text-[var(--nx-text-secondary)] border border-[var(--nx-border-hairline)]"
      }`}
    >
      {label}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Theme Toggle
// ---------------------------------------------------------------------------

function ThemeToggle() {
  const [theme, setTheme] = useState<"dark" | "light">("dark")

  useEffect(() => {
    const root = document.getElementById("nx-eth-root")
    if (root) setTheme((root.getAttribute("data-theme") as "dark" | "light") || "dark")
  }, [])

  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark"
    setTheme(next)
    const root = document.getElementById("nx-eth-root")
    if (root) root.setAttribute("data-theme", next)
    localStorage.setItem("nexus-theme", next)
  }

  return (
    <button
      onClick={toggle}
      className="nx-focus nx-transition p-1.5 rounded-md hover:bg-[var(--nx-bg-panel-hover)]"
      aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
    >
      {theme === "dark"
        ? <Sun className="w-4 h-4 text-[var(--nx-text-muted)]" />
        : <Moon className="w-4 h-4 text-[var(--nx-text-muted)]" />
      }
    </button>
  )
}

// ---------------------------------------------------------------------------
// Main Dashboard
// ---------------------------------------------------------------------------

const DEFAULT_TOKEN = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2"

export function EthereumDashboard({ initialToken }: { initialToken?: string }) {
  // State
  const [swaps, setSwaps] = useState<Swap[]>([])
  const [candles, setCandles] = useState<Candle[]>([])
  const [selectedToken, setSelectedToken] = useState(() => {
    const addr = (initialToken || DEFAULT_TOKEN).toLowerCase()
    return { address: addr, symbol: KNOWN[addr] || "", name: "" }
  })
  const [tokenMeta, setTokenMeta] = useState<{ totalSupply: string; decimals: number } | null>(null)
  const [timeframe, setTimeframe] = useState("1h")
  const [chartLoading, setChartLoading] = useState(true)
  const [wsConnected, setWsConnected] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<TokenResult[]>([])
  const [searching, setSearching] = useState(false)

  // Swap filter + pagination + liquidity state
  const [swapCursor, setSwapCursor] = useState<string | null>(null)
  const [hasMoreSwaps, setHasMoreSwaps] = useState(false)
  const [loadingSwaps, setLoadingSwaps] = useState(false)
  const [filterSide, setFilterSide] = useState<"all" | "buy" | "sell">("all")
  const [filterDex, setFilterDex] = useState("")
  const [filterMinVolume, setFilterMinVolume] = useState(0)
  const [poolLiquidity, setPoolLiquidity] = useState<{ liquidityUsd: number } | null>(null)
  const [tokenImageUrl, setTokenImageUrl] = useState<string | null>(null)
  const [insightsLiqUsd, setInsightsLiqUsd] = useState<number | null>(null)
  const [insightsLpStatus, setInsightsLpStatus] = useState<string | null>(null)
  const [contractVerified, setContractVerified] = useState<boolean | null>(null)
  const [dexPriceChange, setDexPriceChange] = useState<{ m5?: number; h1?: number; h6?: number; h24?: number } | null>(null)
  const [dexVolume, setDexVolume] = useState<{ m5?: number; h1?: number; h6?: number; h24?: number } | null>(null)
  const [dexTxns, setDexTxns] = useState<{ m5?: { buys: number; sells: number }; h1?: { buys: number; sells: number }; h6?: { buys: number; sells: number }; h24?: { buys: number; sells: number } } | null>(null)
  const [ownerStatus, setOwnerStatus] = useState<string | null>(null)
  const [devHoldingPct, setDevHoldingPct] = useState<number | null>(null)
  const [totalHolders, setTotalHolders] = useState<number | null>(null)
  const [top10HoldersPct, setTop10HoldersPct] = useState<number | null>(null)
  const [lpBurnedPct, setLpBurnedPct] = useState<number | null>(null)
  const [lpLockedPct, setLpLockedPct] = useState<number | null>(null)

  // Live price from WS (updates in real-time, used for header mcap display)
  const [livePrice, setLivePrice] = useState<number | null>(null)
  const livePriceSyncedRef = useRef(false)

  // Risk data for selected token
  interface TokenRiskData {
    isHoneypot?: boolean
    honeypotReason?: string | null
    buyTax?: number | null
    sellTax?: number | null
    riskScore?: number
    isRugged?: boolean
    deployerProfile?: { rugRate?: number; totalTokens?: number; ruggedTokens?: number; isKnownScammer?: boolean } | null
    bytecodeFamily?: { total: number; rugged: number; honeypots: number; live: number; rugRate: number; honeypotRate: number; topATH: number } | null
    alerts?: string[]
  }
  const [tokenRisk, setTokenRisk] = useState<TokenRiskData | null>(null)

  // New launches stream
  const [launches, setLaunches] = useState<NewLaunch[]>([])
  const [launchFilterLiq, _setLaunchFilterLiq] = useState<"all" | "liq" | "noliq">(() => {
    if (typeof window === "undefined") return "all"
    return (localStorage.getItem("nexus-launch-liq") as "all" | "liq" | "noliq") || "all"
  })
  const [launchFilterPair, _setLaunchFilterPair] = useState(() => {
    if (typeof window === "undefined") return ""
    return localStorage.getItem("nexus-launch-pair") || ""
  })
  const [launchFilterDex, _setLaunchFilterDex] = useState(() => {
    if (typeof window === "undefined") return ""
    return localStorage.getItem("nexus-launch-dex") || ""
  })
  const [launchMinLpEth, _setLaunchMinLpEth] = useState(() => {
    if (typeof window === "undefined") return 0
    return Number(localStorage.getItem("nexus-launch-minlp")) || 0
  })
  const [hideScams, _setHideScams] = useState(() => {
    if (typeof window === "undefined") return true
    return localStorage.getItem("nexus-launch-safe") !== "0"
  })
  const setLaunchFilterLiq = (v: "all" | "liq" | "noliq") => { _setLaunchFilterLiq(v); localStorage.setItem("nexus-launch-liq", v) }
  const setLaunchFilterPair = (v: string) => { _setLaunchFilterPair(v); localStorage.setItem("nexus-launch-pair", v) }
  const setLaunchFilterDex = (v: string) => { _setLaunchFilterDex(v); localStorage.setItem("nexus-launch-dex", v) }
  const setLaunchMinLpEth = (v: number) => { _setLaunchMinLpEth(v); localStorage.setItem("nexus-launch-minlp", String(v || "")) }
  const setHideScams = (v: boolean) => { _setHideScams(v); localStorage.setItem("nexus-launch-safe", v ? "1" : "0") }
  const [copiedAddr, setCopiedAddr] = useState<string | null>(null)
  const hideScamsRef = useRef(hideScams)
  hideScamsRef.current = hideScams
  const launchesLoadedRef = useRef(false)

  const wsRef = useRef<WebSocket | null>(null)
  const tokenCacheRef = useRef<Record<string, string>>({ ...KNOWN })
  const chartUpdateRef = useRef<ChartUpdateFn | null>(null)
  const liveCandleRef = useRef<{ time: number; open: number; high: number; low: number; close: number; volume: number } | null>(null)
  const selectedTokenRef = useRef(selectedToken.address)
  const chartLoadingRef = useRef(true)

  // Swap filter + pagination refs (avoid stale closures)
  const swapCursorRef = useRef<string | null>(null)
  const hasMoreSwapsRef = useRef(false)
  const loadingSwapsRef = useRef(false)
  const filterSideRef = useRef<"all" | "buy" | "sell">("all")
  const filterDexRef = useRef("")
  const filterMinVolumeRef = useRef(0)
  const swapTableRef = useRef<HTMLDivElement>(null)

  // Keep refs in sync with state
  filterSideRef.current = filterSide
  filterDexRef.current = filterDex
  filterMinVolumeRef.current = filterMinVolume

  // ------ Fetch helpers ------

  const resolveSymbol = useCallback(async (addr: string): Promise<string> => {
    if (tokenCacheRef.current[addr]) return tokenCacheRef.current[addr]
    try {
      const d = await api<any>(`/tokens/${addr}`)
      if (d?.symbol) {
        tokenCacheRef.current[addr] = d.symbol
        return d.symbol
      }
    } catch {}
    return truncAddr(addr)
  }, [])

  const loadSwaps = useCallback(async (tokenAddr: string, append = false) => {
    if (loadingSwapsRef.current) return
    loadingSwapsRef.current = true
    setLoadingSwaps(true)
    try {
      const cursor = append ? swapCursorRef.current : null
      const dex = filterDexRef.current
      const minVol = filterMinVolumeRef.current
      const limit = filterSideRef.current !== "all" ? 100 : 50

      let url = `${API}/swaps?token=${tokenAddr}&limit=${limit}`
      if (cursor) url += `&cursor=${cursor}`
      if (dex) url += `&dexType=${dex}`
      if (minVol > 0) url += `&minVolume=${minVol}`

      const r = await fetch(url)
      const j = await r.json()
      if (!j.success) {
        loadingSwapsRef.current = false
        setLoadingSwaps(false)
        return
      }

      const data: Swap[] = j.data || []
      for (const s of data) {
        s.token0Symbol = await resolveSymbol(s.token0)
        s.token1Symbol = await resolveSymbol(s.token1)
      }

      const newCursor = j.pagination?.cursor || null
      const newHasMore = j.pagination?.hasMore ?? false
      swapCursorRef.current = newCursor
      hasMoreSwapsRef.current = newHasMore
      setSwapCursor(newCursor)
      setHasMoreSwaps(newHasMore)

      if (append) {
        setSwaps(prev => [...prev, ...data].slice(0, 500))
      } else {
        setSwaps(data.slice(0, 500))
        // Seed livePrice from most recent swap so the header MCAP is
        // immediately accurate (candle data can lag behind swap data)
        if (data.length > 0) {
          const latest = data[0]
          const curAddr = selectedTokenRef.current
          const cm = matchAddrsFor(curAddr)
          const p = cm.includes(latest.token0) ? latest.priceToken0Usd
            : cm.includes(latest.token1) ? latest.priceToken1Usd : 0
          if (p > 0) setLivePrice(p)
        }
      }
    } catch (err) {
      console.error("[loadSwaps] error:", err)
    }
    loadingSwapsRef.current = false
    setLoadingSwaps(false)
  }, [resolveSymbol])

  const loadTokenMeta = useCallback(async (addr: string) => {
    const d = await api<any>(`/tokens/${addr}`)
    if (d?.totalSupply && d?.decimals != null) {
      setTokenMeta({ totalSupply: d.totalSupply, decimals: d.decimals })
      if (d.symbol || d.name) {
        setSelectedToken(prev => ({
          ...prev,
          symbol: d.symbol || prev.symbol,
          name: d.name || prev.name,
        }))
        if (d.symbol) tokenCacheRef.current[addr] = d.symbol
      }
    } else {
      setTokenMeta(null)
    }
  }, [])

  const loadPrimaryPoolLiquidity = useCallback(async (addr: string) => {
    const d = await api<any[]>(`/tokens/${addr}/pools?limit=1`)
    if (d && d.length > 0 && d[0].liquidityUsd != null) {
      setPoolLiquidity({ liquidityUsd: d[0].liquidityUsd })
    } else {
      setPoolLiquidity(null)
    }
  }, [])

  const [loadingMore, setLoadingMore] = useState(false)
  const noMoreHistoryRef = useRef(false)

  const loadCandles = useCallback(async (token: string, tf: string) => {
    setChartLoading(true)
    chartLoadingRef.current = true
    noMoreHistoryRef.current = false
    const d = await api<Candle[]>(`/candles?token=${token}&timeframe=${tf}&limit=500&sort=desc`)
    setCandles(d ? d.reverse() : [])
    setChartLoading(false)
    chartLoadingRef.current = false
  }, [])

  const loadMoreCandles = useCallback(async (oldestTimestamp: string) => {
    if (loadingMore || noMoreHistoryRef.current) return
    setLoadingMore(true)
    const token = selectedTokenRef.current
    const tf = timeframeRef.current
    const d = await api<Candle[]>(`/candles?token=${token}&timeframe=${tf}&limit=500&sort=desc&to=${encodeURIComponent(oldestTimestamp)}`)
    if (d && d.length > 0) {
      const older = d.reverse()
      setCandles(prev => {
        const existingTimes = new Set(prev.map(c => c.timestamp))
        const unique = older.filter(c => !existingTimes.has(c.timestamp))
        return [...unique, ...prev]
      })
    } else {
      noMoreHistoryRef.current = true
    }
    setLoadingMore(false)
  }, [loadingMore])

  // ------ Refs for latest values (readable from WS callback without stale closures) ------

  const tokenMetaRef = useRef(tokenMeta)
  tokenMetaRef.current = tokenMeta
  const timeframeRef = useRef(timeframe)
  timeframeRef.current = timeframe

  const WETH = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2"
  const ZERO = "0x0000000000000000000000000000000000000000"

  // Timezone offset for chart display (must match price-chart.tsx)
  const tzOffsetSec = -(new Date().getTimezoneOffset() * 60)

  const tfBucketSec: Record<string, number> = {
    "1s": 1, "30s": 30, "1m": 60, "5m": 300, "15m": 900,
    "1h": 3600, "4h": 14400, "1d": 86400,
  }

  function matchAddrsFor(addr: string): string[] {
    const isEth = addr === WETH || addr === ZERO
    return isEth ? [WETH, ZERO] : [addr]
  }

  // Helper: subscribe WS to current token + new pools
  function wsSubscribe(ws: WebSocket) {
    const addr = selectedTokenRef.current
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "subscribe", channel: "swaps", filters: { token: addr } }))
      ws.send(JSON.stringify({ type: "subscribe", channel: "pools", filters: {} }))
    }
  }

  // ------ Single mount effect: URL parsing + data load + WS with auto-reconnect ------

  useEffect(() => {
    // 1. Parse token from URL (client-side, avoids hydration mismatch)
    const match = window.location.pathname.match(/\/ethereum\/token\/(0x[a-fA-F0-9]{40})/i)
    if (match) {
      const addr = match[1].toLowerCase()
      if (addr !== selectedTokenRef.current) {
        setSelectedToken({ address: addr, symbol: KNOWN[addr] || "", name: "" })
        selectedTokenRef.current = addr
      }
    }

    // 2. Restore cached timeframe from localStorage
    const cachedTf = localStorage.getItem("nexus-chart-tf")
    if (cachedTf && cachedTf !== timeframe) {
      skipNextTfChange.current = true
      setTimeframe(cachedTf)
      timeframeRef.current = cachedTf
    }

    // 3. Load token-specific data for the resolved token
    const addr = selectedTokenRef.current
    loadCandles(addr, cachedTf || timeframe)
    loadTokenMeta(addr)
    loadSwaps(addr)
    loadPrimaryPoolLiquidity(addr)

    // 3b. Load new launches + refresh every 30s for updated mcap/prices
    if (!launchesLoadedRef.current) {
      launchesLoadedRef.current = true
      const fetchLaunches = () => api<NewLaunch[]>(`/pools/new?limit=50${hideScamsRef.current ? "&hideScams=1" : ""}`).then(data => {
        if (data) setLaunches(prev => {
          // Merge: keep any WS-pushed pools not yet in API response, then append API data
          const apiAddrs = new Set(data.map(p => p.address))
          const wsOnly = prev.filter(p => !apiAddrs.has(p.address))
          return [...wsOnly, ...data].slice(0, 60)
        })
      })
      fetchLaunches()
      const launchInterval = setInterval(fetchLaunches, 30000)
      // Store cleanup ref for the return
      ;(window as any).__nexusLaunchInterval = launchInterval
    }

    // 4. WebSocket with auto-reconnect
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let reconnectDelay = 1000
    let intentionalClose = false

    function connectWs() {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:"
      const ws = new WebSocket(`${protocol}//${window.location.host}/indexer/ws`)
      wsRef.current = ws

      ws.onopen = () => {
        setWsConnected(true)
        reconnectDelay = 1000
        wsSubscribe(ws)
      }

      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data)
          if (msg.type !== "event" || !msg.data) return

          // Handle new pool events
          if (msg.channel === "pools") {
            setLaunches(prev => [msg.data as NewLaunch, ...prev].slice(0, 50))
            return
          }

          if (msg.channel !== "swaps") return
          const s = msg.data

          const curAddr = selectedTokenRef.current
          const curMatch = matchAddrsFor(curAddr)
          const involves = curMatch.includes(s.token0) || curMatch.includes(s.token1)
          if (!involves) return

          // Always resolve symbols
          s.token0Symbol = tokenCacheRef.current[s.token0] || truncAddr(s.token0)
          s.token1Symbol = tokenCacheRef.current[s.token1] || truncAddr(s.token1)

          // Add to swap list if passes active filters
          const dexFilter = filterDexRef.current
          const minVolFilter = filterMinVolumeRef.current
          const passesDex = !dexFilter || s.dexType === dexFilter
          const passesMinVol = minVolFilter <= 0 || (s.volumeUsd || 0) >= minVolFilter
          if (passesDex && passesMinVol) {
            setSwaps(prev => [s, ...prev].slice(0, 500))
          }

          // Notify insights widget to refetch (debounced in the listener)
          window.dispatchEvent(new Event("insightsRefetch"))

          // Live chart update (always, regardless of swap filters)
          let price = 0
          if (curMatch.includes(s.token0)) price = s.priceToken0Usd
          else if (curMatch.includes(s.token1)) price = s.priceToken1Usd
          if (!price || price <= 0) return

          const meta = tokenMetaRef.current
          const supply = meta ? Number(meta.totalSupply) / (10 ** meta.decimals) : 0
          const value = supply > 0 ? price * supply : price

          const bucketSec = tfBucketSec[timeframeRef.current] || 60
          const swapTimeUtc = Math.floor(new Date(s.timestamp).getTime() / 1000)
          const bucketTimeUtc = Math.floor(swapTimeUtc / bucketSec) * bucketSec
          const bucketTime = bucketTimeUtc + tzOffsetSec
          const vol = s.volumeUsd || 0

          const live = liveCandleRef.current
          if (live && live.time === bucketTime) {
            live.high = Math.max(live.high, value)
            live.low = Math.min(live.low, value)
            live.close = value
            live.volume += vol
          } else {
            liveCandleRef.current = {
              time: bucketTime,
              open: value, high: value, low: value, close: value,
              volume: vol,
            }
          }

          setLivePrice(price)

          if (!chartLoadingRef.current && chartUpdateRef.current) {
            chartUpdateRef.current(liveCandleRef.current!)
          }
        } catch (err) {
          console.error("[WS] Message handler error:", err)
        }
      }

      ws.onclose = () => {
        setWsConnected(false)
        wsRef.current = null
        if (!intentionalClose) {
          reconnectTimer = setTimeout(() => {
            reconnectDelay = Math.min(reconnectDelay * 2, 15000)
            connectWs()
          }, reconnectDelay)
        }
      }

      ws.onerror = () => {}
    }

    connectWs()

    return () => {
      intentionalClose = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      if (wsRef.current) { wsRef.current.close(); wsRef.current = null }
      if ((window as any).__nexusLaunchInterval) clearInterval((window as any).__nexusLaunchInterval)
    }
  }, []) // runs ONCE

  // ------ Refetch launches when SAFE filter toggles ------

  useEffect(() => {
    if (!launchesLoadedRef.current) return // initial load handled by main effect
    api<NewLaunch[]>(`/pools/new?limit=50${hideScams ? "&hideScams=1" : ""}`).then(data => {
      if (data) setLaunches(prev => {
        const apiAddrs = new Set(data.map(p => p.address))
        const wsOnly = prev.filter(p => !apiAddrs.has(p.address))
        return [...wsOnly, ...data].slice(0, 60)
      })
    })
  }, [hideScams])

  // ------ Handle browser back/forward navigation ------

  useEffect(() => {
    const onPopState = () => {
      const match = window.location.pathname.match(/\/ethereum\/token\/(0x[a-fA-F0-9]{40})/i)
      if (match) {
        const addr = match[1].toLowerCase()
        if (addr !== selectedTokenRef.current) {
          setSelectedToken({ address: addr, symbol: tokenCacheRef.current[addr] || KNOWN[addr] || "", name: "" })
          selectedTokenRef.current = addr
          setSwaps([])
          liveCandleRef.current = null
          chartLoadingRef.current = true
          noMoreHistoryRef.current = false
          swapCursorRef.current = null
          hasMoreSwapsRef.current = false
          setSwapCursor(null)
          setHasMoreSwaps(false)
          setPoolLiquidity(null)
          setTokenImageUrl(null)
          setInsightsLiqUsd(null)
          setInsightsLpStatus(null)
          setContractVerified(null)
          setDexPriceChange(null)
          setDexVolume(null)
          setDexTxns(null)
          setOwnerStatus(null)
          setDevHoldingPct(null)
          setTotalHolders(null)
          setTop10HoldersPct(null)
          setLpBurnedPct(null)
          setLpLockedPct(null)
        }
      }
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [])

  // ------ Reload data + resubscribe WS on token/tf change (after initial mount) ------

  const skipNextTfChange = useRef(false)
  const didMount = useRef(false)
  useEffect(() => {
    if (!didMount.current) { didMount.current = true; return }
    if (skipNextTfChange.current) { skipNextTfChange.current = false; return }
    selectedTokenRef.current = selectedToken.address
    liveCandleRef.current = null
    // Reset swap pagination
    swapCursorRef.current = null
    hasMoreSwapsRef.current = false
    loadCandles(selectedToken.address, timeframe)
    loadTokenMeta(selectedToken.address)
    loadSwaps(selectedToken.address)
    loadPrimaryPoolLiquidity(selectedToken.address)
    // Resubscribe existing WS to new token
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "subscribe", channel: "swaps", filters: { token: selectedToken.address } }))
    }
  }, [selectedToken.address, timeframe])

  // ------ Listen for insights data (imageUrl, liquidity, verified) ------

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (detail?.imageUrl) setTokenImageUrl(detail.imageUrl)
      if (detail?.liquidityUsd != null) setInsightsLiqUsd(detail.liquidityUsd)
      if (detail?.lpStatus) setInsightsLpStatus(detail.lpStatus)
      if (detail?.contractVerified != null) setContractVerified(detail.contractVerified)
      if (detail?.priceChange) setDexPriceChange(detail.priceChange)
      if (detail?.volume) setDexVolume(detail.volume)
      if (detail?.txns) setDexTxns(detail.txns)
      if (detail?.ownerStatus !== undefined) setOwnerStatus(detail.ownerStatus)
      if (detail?.devHoldingPct != null) setDevHoldingPct(detail.devHoldingPct)
      if (detail?.totalHolders != null) setTotalHolders(detail.totalHolders)
      if (detail?.top10Pct != null) setTop10HoldersPct(detail.top10Pct)
      if (detail?.burnedPct != null) setLpBurnedPct(detail.burnedPct)
      if (detail?.lockedPct != null) setLpLockedPct(detail.lockedPct)
    }
    window.addEventListener("insightsLoaded", handler)
    return () => window.removeEventListener("insightsLoaded", handler)
  }, [])

  // ------ Filter change effects (skip initial mount) ------

  const filterMountSkip = useRef(true)
  useEffect(() => {
    if (filterMountSkip.current) { filterMountSkip.current = false; return }
    swapCursorRef.current = null
    hasMoreSwapsRef.current = false
    setSwaps([])
    loadSwaps(selectedTokenRef.current)
  }, [filterSide, filterDex])

  const minVolMountSkip = useRef(true)
  useEffect(() => {
    if (minVolMountSkip.current) { minVolMountSkip.current = false; return }
    const timer = setTimeout(() => {
      swapCursorRef.current = null
      hasMoreSwapsRef.current = false
      setSwaps([])
      loadSwaps(selectedTokenRef.current)
    }, 500)
    return () => clearTimeout(timer)
  }, [filterMinVolume])

  // ------ Infinite scroll for swap table ------

  useEffect(() => {
    const el = swapTableRef.current
    if (!el) return

    const onScroll = () => {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 100) {
        if (hasMoreSwapsRef.current && !loadingSwapsRef.current) {
          loadSwaps(selectedTokenRef.current, true)
        }
      }
    }

    el.addEventListener("scroll", onScroll, { passive: true })
    return () => el.removeEventListener("scroll", onScroll)
  }, [loadSwaps])

  // ------ Search ------

  // Keyboard shortcut: "/" opens search, Escape closes it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !searchOpen && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault()
        setSearchOpen(true)
      }
      if (e.key === "Escape" && searchOpen) {
        setSearchOpen(false)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [searchOpen])

  // Auto-read clipboard when search opens
  useEffect(() => {
    if (!searchOpen) return
    if (searchQuery) return // don't overwrite if user already typed something
    navigator.clipboard.readText().then(text => {
      const trimmed = text?.trim()
      if (!trimmed) return
      // Check if clipboard contains an address (0x + 40 hex for tokens/pairs, or longer for V4 pool IDs)
      if (/^0x[a-fA-F0-9]{40,}$/i.test(trimmed)) {
        setSearchQuery(trimmed)
      }
    }).catch(() => {}) // clipboard permission denied — silently ignore
  }, [searchOpen])

  useEffect(() => {
    if (!searchQuery.trim()) { setSearchResults([]); return }
    const timer = setTimeout(async () => {
      setSearching(true)
      const d = await api<{ tokens: TokenResult[] }>(`/search?q=${encodeURIComponent(searchQuery)}&type=token&limit=8`)
      setSearchResults(d?.tokens || [])
      setSearching(false)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchQuery])

  function selectToken(address: string, symbol: string, name: string) {
    setSelectedToken({ address, symbol, name })
    selectedTokenRef.current = address
    setSearchOpen(false)
    setSearchQuery("")
    setSwaps([])
    liveCandleRef.current = null
    chartLoadingRef.current = true
    noMoreHistoryRef.current = false
    tokenCacheRef.current[address] = symbol
    // Reset swap pagination
    swapCursorRef.current = null
    hasMoreSwapsRef.current = false
    setSwapCursor(null)
    setHasMoreSwaps(false)
    setPoolLiquidity(null)
    setTokenImageUrl(null)
    setInsightsLiqUsd(null)
    setInsightsLpStatus(null)
    setContractVerified(null)
    setDexPriceChange(null)
    setLivePrice(null)
    livePriceSyncedRef.current = false
    setDexVolume(null)
    setDexTxns(null)
    setOwnerStatus(null)
    setDevHoldingPct(null)
    setTotalHolders(null)
    setTop10HoldersPct(null)
    setLpBurnedPct(null)
    setLpLockedPct(null)
    setTokenRisk(null)
    // Fetch risk data for selected token
    api<TokenRiskData>(`/risk/${address}`).then(data => {
      if (data && selectedTokenRef.current === address) setTokenRisk(data)
    })
    window.history.pushState(null, "", `/ethereum/token/${address}`)
  }

  // ------ Filtered swaps (buy/sell is client-side) ------

  const filteredSwaps = useMemo(() =>
    filterSide === "all" ? swaps : swaps.filter(s => swapSide(s, selectedToken.address) === filterSide),
    [swaps, filterSide, selectedToken.address]
  )

  // ------ Mcap candles ------

  const normalizedSupply = tokenMeta
    ? Number(tokenMeta.totalSupply) / (10 ** tokenMeta.decimals)
    : 0

  const chartCandles = useMemo(() => candles.map(c => {
    if (normalizedSupply <= 0) return c
    return {
      ...c,
      open: c.open * normalizedSupply,
      high: c.high * normalizedSupply,
      low: c.low * normalizedSupply,
      close: c.close * normalizedSupply,
    }
  }), [candles, normalizedSupply])

  const lastCandle = chartCandles.length ? chartCandles[chartCandles.length - 1] : null
  const firstCandle = chartCandles.length ? chartCandles[0] : null
  const priceChange = lastCandle && firstCandle && firstCandle.open > 0
    ? ((lastCandle.close - firstCandle.open) / firstCandle.open) * 100
    : 0
  const isUp = priceChange >= 0
  const lastPrice = candles.length ? candles[candles.length - 1].close : 0

  // Live mcap: prefer WS live price, fall back to last candle
  const displayPrice = livePrice ?? lastPrice
  const displayMcap = normalizedSupply > 0 ? displayPrice * normalizedSupply : 0

  // When livePrice is seeded from swap data and differs from the last candle,
  // push a corrective update to the chart so the Y-axis matches the header.
  useEffect(() => {
    if (!livePrice || !normalizedSupply || !lastPrice || livePriceSyncedRef.current) return
    if (chartLoadingRef.current || !chartUpdateRef.current) return
    // Only sync if there's a meaningful difference (>1%)
    const diff = Math.abs(livePrice - lastPrice) / lastPrice
    if (diff < 0.01) return
    livePriceSyncedRef.current = true
    const value = livePrice * normalizedSupply
    const now = Math.floor(Date.now() / 1000) + tzOffsetSec
    const bucketSec = tfBucketSec[timeframe] || 60
    const bucketTime = Math.floor(now / bucketSec) * bucketSec
    liveCandleRef.current = { time: bucketTime, open: value, high: value, low: value, close: value, volume: 0 }
    chartUpdateRef.current(liveCandleRef.current)
  }, [livePrice, normalizedSupply, lastPrice, timeframe])

  // Precompute matching addresses for mcap column
  const curMatch = matchAddrsFor(selectedToken.address)

  // ------ Render ------

  return (
    <div className="min-h-screen bg-[var(--nx-bg-base)]">
      {/* Nav bar */}
      <nav className="sticky top-0 z-50 nx-glass-nav">
        <div className="max-w-[1600px] mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2 shrink-0">
            <Image src="/images/logo.png" alt="NEXUS" width={32} height={32} className="w-8 h-8" />
            <span className="font-mono text-lg font-bold text-[var(--nx-accent)] hidden sm:inline">
              NEXUS
            </span>
          </Link>

          <div className="flex items-center gap-2 font-mono text-sm">
            <div className="w-2 h-2 rounded-full bg-[var(--nx-accent)] animate-pulse" />
            <span className="text-[var(--nx-accent)]">Ethereum</span>
          </div>

          {/* Search */}
          <div className="relative flex-1 max-w-md">
            <div
              className="flex items-center gap-2 nx-panel rounded-lg px-3 py-1.5 cursor-text"
              onClick={() => setSearchOpen(true)}
            >
              <Search className="w-4 h-4 text-[var(--nx-text-muted)]" />
              <span className="text-[var(--nx-text-muted)] text-sm font-sans">Search tokens...</span>
              <kbd className="hidden sm:inline text-[10px] text-[var(--nx-text-muted)] bg-[var(--nx-border-subtle)] rounded px-1.5 py-0.5 ml-auto font-mono">/</kbd>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {wsConnected ? (
              <div className="flex items-center gap-1.5 text-[var(--nx-success)] text-xs font-mono">
                <Wifi className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Live</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-[var(--nx-text-muted)] text-xs font-mono">
                <WifiOff className="w-3.5 h-3.5" />
              </div>
            )}
            <ThemeToggle />
          </div>
        </div>
      </nav>

      {/* Search modal */}
      {searchOpen && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center pt-20 px-4" onClick={() => setSearchOpen(false)}>
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
          <div
            className="relative w-full max-w-lg nx-panel rounded-xl border border-[var(--nx-border-accent)] overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--nx-border-hairline)]">
              <Search className="w-5 h-5 text-[var(--nx-accent)]" />
              <input
                autoFocus
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search by name, symbol, or address..."
                className="flex-1 bg-transparent text-[var(--nx-text-primary)] font-sans text-sm outline-none placeholder:text-[var(--nx-text-muted)]"
              />
              <button onClick={() => setSearchOpen(false)} className="text-[var(--nx-text-muted)] hover:text-[var(--nx-text-primary)]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto">
              {searching && (
                <div className="px-4 py-6 text-center text-[var(--nx-text-muted)] text-sm">Searching...</div>
              )}
              {!searching && searchResults.length === 0 && searchQuery && (
                <div className="px-4 py-6 text-center text-[var(--nx-text-muted)] text-sm">No results found</div>
              )}
              {searchResults.map(t => (
                <button
                  key={t.address}
                  onClick={() => selectToken(t.address, t.symbol, t.name)}
                  className="w-full flex items-center gap-3 px-4 py-3 hover:bg-[var(--nx-bg-panel-hover)] transition-colors text-left"
                >
                  <div className="w-8 h-8 rounded-full bg-[var(--nx-accent-subtle)] flex items-center justify-center text-[var(--nx-accent)] font-mono text-xs font-bold shrink-0">
                    {t.symbol?.charAt(0)?.toUpperCase() || "?"}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[var(--nx-text-primary)] font-sans text-sm font-semibold truncate">{(t.name || truncAddr(t.address)).toUpperCase()}</div>
                    <div className="text-[var(--nx-text-muted)] text-xs font-mono">{t.symbol?.toUpperCase()} &middot; {truncAddr(t.address)}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[var(--nx-text-primary)] text-sm font-mono">{t.lastPriceUsd > 0 ? fmtUsd(t.lastPriceUsd) : "\u2014"}</div>
                    <div className="text-[var(--nx-text-muted)] text-xs">{t.poolCount} pools</div>
                  </div>
                </button>
              ))}
              {!searchQuery && (
                <div className="px-4 py-6 text-center text-[var(--nx-text-muted)] text-sm font-sans">
                  Type to search for tokens by name, symbol, or contract address
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <Tabs defaultValue="trading" className="w-full">
        <div className="max-w-[1920px] mx-auto px-4 pt-3 pb-0">
          <TabsList className="bg-[var(--nx-bg-panel)] border border-[var(--nx-border-hairline)]">
            <TabsTrigger value="trading" className="data-[state=active]:bg-[var(--nx-accent-subtle)] data-[state=active]:text-[var(--nx-accent)] text-[var(--nx-text-muted)] font-mono text-xs">Trading</TabsTrigger>
            <TabsTrigger value="analysis" className="data-[state=active]:bg-[var(--nx-accent-subtle)] data-[state=active]:text-[var(--nx-accent)] text-[var(--nx-text-muted)] font-mono text-xs">Analysis</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="trading" className="mt-0">
      <div className="max-w-[1920px] mx-auto px-4 py-4 space-y-4">
        {/* New Launches + Chart + Swaps + Insights row */}
        <div className="flex flex-col xl:flex-row gap-4">

        {/* New Launches panel (left) — on mobile, push below chart */}
        <div className="nx-panel rounded-xl overflow-hidden w-full xl:w-72 shrink-0 flex flex-col order-2 xl:order-none" style={{ maxHeight: "calc(100vh - 5rem)" }}>
          <div className="flex items-center gap-2 px-3 py-2.5 border-b border-[var(--nx-border-subtle)]">
            <Rocket className="w-4 h-4 text-[var(--nx-accent)]" />
            <span className="font-mono text-xs font-bold text-[var(--nx-text-primary)] tracking-wide">NEW LAUNCHES</span>
            <div className="ml-auto flex items-center gap-1.5">
              {wsConnected && <div className="w-1.5 h-1.5 rounded-full bg-[var(--nx-success)] animate-pulse" />}
            </div>
          </div>
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 px-2 py-1.5 border-b border-[var(--nx-border-subtle)]">
            <div className="flex items-center gap-0.5">
              {(["all", "liq", "noliq"] as const).map(f => (
                <button key={f} onClick={() => setLaunchFilterLiq(f)}
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors ${
                    launchFilterLiq === f ? "bg-[var(--nx-accent-subtle)] text-[var(--nx-accent)]" : "text-[var(--nx-text-muted)] hover:text-[var(--nx-text-secondary)]"
                  }`}
                >{f === "all" ? "ALL" : f === "liq" ? "LP" : "NO LP"}</button>
              ))}
            </div>
            <div className="w-px h-3 bg-[var(--nx-border-hairline)]" />
            <div className="flex items-center gap-0.5">
              {([["", "ALL"], ["eth", "ETH"], ["usdc", "USDC"], ["usdt", "USDT"]] as const).map(([val, label]) => (
                <button key={val} onClick={() => setLaunchFilterPair(val)}
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors ${
                    launchFilterPair === val ? "bg-[var(--nx-accent-subtle)] text-[var(--nx-accent)]" : "text-[var(--nx-text-muted)] hover:text-[var(--nx-text-secondary)]"
                  }`}
                >{label}</button>
              ))}
            </div>
            <div className="w-px h-3 bg-[var(--nx-border-hairline)]" />
            <div className="flex items-center gap-0.5">
              {([["", "ALL"], ["v2", "V2"], ["v3", "V3"], ["v4", "V4"]] as const).map(([val, label]) => (
                <button key={val} onClick={() => setLaunchFilterDex(val)}
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors ${
                    launchFilterDex === val ? "bg-[var(--nx-accent-subtle)] text-[var(--nx-accent)]" : "text-[var(--nx-text-muted)] hover:text-[var(--nx-text-secondary)]"
                  }`}
                >{label}</button>
              ))}
            </div>
            <div className="w-px h-3 bg-[var(--nx-border-hairline)]" />
            <input
              type="number"
              min={0}
              step={0.1}
              value={launchMinLpEth || ""}
              onChange={e => setLaunchMinLpEth(Number(e.target.value) || 0)}
              placeholder="Min ETH"
              className="w-16 bg-[var(--nx-border-subtle)] border border-[var(--nx-border-hairline)] rounded px-1.5 py-0.5 text-[9px] font-mono text-[var(--nx-text-primary)] outline-none focus:border-[var(--nx-border-accent)] placeholder:text-[var(--nx-text-muted)]"
            />
            <div className="w-px h-3 bg-[var(--nx-border-hairline)]" />
            <button
              onClick={() => setHideScams(!hideScams)}
              className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors ${
                hideScams ? "bg-[var(--nx-success-dim)] text-[var(--nx-success)]" : "text-[var(--nx-text-muted)] hover:text-[var(--nx-text-secondary)]"
              }`}
              title={hideScams ? "Hiding rugs & high-risk tokens" : "Showing all tokens"}
            >SAFE</button>
          </div>
          <div className="flex-1 overflow-y-auto nx-scrollbar">
            {launches.length === 0 && (
              <div className="px-3 py-8 text-center text-[var(--nx-text-muted)] text-xs font-sans">Loading launches...</div>
            )}
            {(() => {
              const WETH_ADDR = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2"
              const ETH_ZERO = "0x0000000000000000000000000000000000000000"
              const USDC_ADDR = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"
              const USDT_ADDR = "0xdac17f958d2ee523a2206206994597c13d831ec7"

              const pairAddrMap: Record<string, string[]> = {
                eth: [WETH_ADDR, ETH_ZERO],
                usdc: [USDC_ADDR],
                usdt: [USDT_ADDR],
              }

              function poolLpEth(pool: NewLaunch): number {
                if (pool.dexType === "v2") {
                  if (pool.token0 === WETH_ADDR || pool.token0 === ETH_ZERO) return Number(pool.reserve0) / 1e18
                  if (pool.token1 === WETH_ADDR || pool.token1 === ETH_ZERO) return Number(pool.reserve1) / 1e18
                }
                return 0
              }

              const filtered = launches.filter(pool => {
                const hasLiq = BigInt(pool.liquidity || "0") > 0n || BigInt(pool.reserve0 || "0") > 0n || BigInt(pool.reserve1 || "0") > 0n
                if (launchFilterLiq === "liq" && !hasLiq) return false
                if (launchFilterLiq === "noliq" && hasLiq) return false

                if (launchFilterPair) {
                  const addrs = pairAddrMap[launchFilterPair]
                  if (addrs && !addrs.includes(pool.token0) && !addrs.includes(pool.token1)) return false
                }

                if (launchFilterDex && pool.dexType !== launchFilterDex) return false

                if (launchMinLpEth > 0 && poolLpEth(pool) < launchMinLpEth) return false

                return true
              })

              if (filtered.length === 0 && launches.length > 0) {
                return <div className="px-3 py-8 text-center text-[var(--nx-text-muted)] text-xs font-sans">No matches</div>
              }

              return filtered.map((pool, i) => {
                const isRef0 = REF_TOKENS.has(pool.token0)
                const tokenMeta = isRef0 ? pool.token1Meta : pool.token0Meta
                const refMeta = isRef0 ? pool.token0Meta : pool.token1Meta
                const tokenAddr = isRef0 ? pool.token1 : pool.token0
                const tokenSymbol = tokenMeta?.symbol || ""
                const tokenName = tokenMeta?.name || ""
                const refSymbol = refMeta?.symbol || (isRef0 ? sym(pool.token0) : sym(pool.token1))
                const hasLiq = BigInt(pool.liquidity || "0") > 0n || BigInt(pool.reserve0 || "0") > 0n || BigInt(pool.reserve1 || "0") > 0n
                const lpEth = poolLpEth(pool)

                let mcap = 0
                if (tokenMeta?.lastPriceUsd && tokenMeta?.totalSupply && tokenMeta?.decimals != null) {
                  mcap = tokenMeta.lastPriceUsd * Number(tokenMeta.totalSupply) / (10 ** tokenMeta.decimals)
                }

                const dexLabel = pool.dexType.toUpperCase()
                const isCopied = copiedAddr === tokenAddr

                return (
                  <div
                    key={pool.address}
                    className="w-full text-left px-3 py-2 border-b border-[var(--nx-border-subtle)] hover:bg-[var(--nx-bg-panel-hover)] transition-colors cursor-pointer"
                    onClick={() => {
                      if (tokenAddr && tokenAddr !== ETH_ZERO) selectToken(tokenAddr, tokenSymbol, tokenName)
                    }}
                  >
                    <div className="flex items-center gap-2 mb-0.5">
                      <div className="w-6 h-6 rounded-md bg-[var(--nx-accent-subtle)] flex items-center justify-center text-[var(--nx-accent)] font-mono text-[9px] font-bold shrink-0">
                        {tokenSymbol?.charAt(0)?.toUpperCase() || "?"}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-bold text-[var(--nx-text-primary)] truncate">
                            {tokenSymbol ? tokenSymbol.toUpperCase() : truncAddr(tokenAddr)}
                          </span>
                          <span className="text-[var(--nx-text-muted)] font-mono text-[9px]">/</span>
                          <span className="text-[var(--nx-text-muted)] font-mono text-[9px]">{refSymbol.toUpperCase()}</span>
                        </div>
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          navigator.clipboard.writeText(tokenAddr).then(() => {
                            setCopiedAddr(tokenAddr)
                            setTimeout(() => setCopiedAddr(null), 1500)
                          }).catch(() => {})
                        }}
                        className="p-0.5 rounded hover:bg-[var(--nx-bg-panel-hover)] transition-colors shrink-0"
                        title="Copy contract"
                      >
                        {isCopied
                          ? <Check className="w-3 h-3 text-[var(--nx-success)]" />
                          : <Copy className="w-3 h-3 text-[var(--nx-text-muted)] hover:text-[var(--nx-text-secondary)]" />
                        }
                      </button>
                      <span className={`text-[9px] font-mono font-bold px-1 py-0.5 rounded ${
                        pool.dexType === "v4" ? "text-[var(--nx-accent)] bg-[var(--nx-accent-subtle)]"
                          : pool.dexType === "v3" ? "text-[var(--nx-accent)] bg-[var(--nx-accent-subtle)]"
                          : "text-[var(--nx-warning)] bg-[var(--nx-warning-dim)]"
                      }`}>{dexLabel}</span>
                      {pool.isRugged && (
                        <span className="text-[8px] font-mono font-bold px-1 py-0.5 rounded text-[var(--nx-danger)] bg-[var(--nx-danger-dim)]">RUG</span>
                      )}
                      {pool.isHoneypot && !pool.isRugged && (
                        <span className="text-[8px] font-mono font-bold px-1 py-0.5 rounded text-[var(--nx-danger)] bg-[var(--nx-danger-dim)]" title={`Buy tax: ${pool.buyTax ?? "?"}% / Sell tax: ${pool.sellTax ?? "?"}%`}>HP</span>
                      )}
                      {!pool.isRugged && !pool.isHoneypot && (pool.riskScore ?? 0) >= 70 && (
                        <span className="text-[8px] font-mono font-bold px-1 py-0.5 rounded text-[var(--nx-warning)] bg-[var(--nx-warning-dim)]">RISK</span>
                      )}
                      {pool.hookRiskLevel === "high" && (
                        <span className="text-[8px] font-mono font-bold px-1 py-0.5 rounded text-[var(--nx-warning)] bg-[var(--nx-warning-dim)]">HOOK</span>
                      )}
                      {(pool.deployerRugRate ?? 0) > 0.5 && (
                        <span className="text-[8px] font-mono font-bold px-1 py-0.5 rounded text-[var(--nx-danger)] bg-[var(--nx-danger-dim)]" title="Serial rugger">&#x1F480;</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 pl-8 text-[10px] font-mono">
                      {mcap > 0 && (
                        <span className="text-[var(--nx-text-secondary)]">MC <span className="text-[var(--nx-text-primary)]">{fmtUsd(mcap)}</span></span>
                      )}
                      {lpEth > 0 && (
                        <span className="text-[var(--nx-text-secondary)]">LP <span className="text-[var(--nx-warning)]">{lpEth.toFixed(2)} ETH</span></span>
                      )}
                      {hasLiq && !lpEth && mcap <= 0 && (
                        <span className="text-[var(--nx-success)]">Has Liq</span>
                      )}
                      {!hasLiq && (
                        <span className="text-[var(--nx-text-muted)]">No Liq</span>
                      )}
                      <LaunchTimer createdAt={pool.createdAt} />
                    </div>
                    {tokenName && tokenName !== tokenSymbol && (
                      <div className="pl-8 text-[9px] text-[var(--nx-text-muted)] font-sans truncate">{tokenName}</div>
                    )}
                  </div>
                )
              })
            })()}
          </div>
        </div>

        <div className="nx-panel rounded-xl overflow-hidden flex-1 min-w-0 order-1 xl:order-none">
          {/* Chart header */}
          <div className="flex flex-col gap-2 px-4 pt-4 pb-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-3 min-w-0">
                {tokenImageUrl ? (
                  <img
                    src={tokenImageUrl}
                    alt={selectedToken.symbol}
                    className="w-10 h-10 rounded-lg object-cover shrink-0"
                    onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                  />
                ) : (
                  <div className="w-10 h-10 rounded-lg bg-[var(--nx-accent-subtle)] flex items-center justify-center text-[var(--nx-text-primary)] font-mono text-sm font-bold shrink-0">
                    {selectedToken.symbol?.charAt(0)?.toUpperCase() || "?"}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-lg font-bold text-[var(--nx-text-primary)]">{selectedToken.symbol?.toUpperCase() || "..."}</span>
                    <span className="text-[var(--nx-text-muted)] text-sm font-sans truncate">{selectedToken.name?.toUpperCase()}</span>
                    {contractVerified != null && (
                      contractVerified
                        ? <span className="text-[10px] font-mono font-bold text-[var(--nx-success)] bg-[var(--nx-success-dim)] px-1.5 py-0.5 rounded">VERIFIED</span>
                        : <span className="text-[10px] font-mono font-bold text-[var(--nx-danger)] bg-[var(--nx-danger-dim)] px-1.5 py-0.5 rounded">UNVERIFIED</span>
                    )}
                    {insightsLpStatus === "drained" && (
                      <span className="text-[10px] font-mono font-bold text-[var(--nx-danger)] bg-[var(--nx-danger-dim)] px-1.5 py-0.5 rounded">LP DRAINED</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {(lastCandle || displayMcap > 0) && (
                      <span className={`font-mono text-xl font-bold ${
                        insightsLpStatus === "drained" ? "text-[var(--nx-danger)] line-through opacity-50"
                        : displayMcap > 0 && insightsLiqUsd != null
                          ? (insightsLiqUsd / displayMcap >= 0.05 ? "text-[var(--nx-success)]"
                            : insightsLiqUsd / displayMcap >= 0.02 ? "text-[var(--nx-warning)]"
                            : "text-[var(--nx-danger)]")
                          : "text-[var(--nx-text-primary)]"
                      }`}>
                        {normalizedSupply > 0
                          ? fmtUsd(displayMcap) + " MCAP"
                          : fmtUsd(displayPrice)}
                      </span>
                    )}
                    {priceChange !== 0 && (
                      <span className={`flex items-center gap-0.5 text-sm font-mono font-semibold ${
                        isUp ? "text-[var(--nx-success)]" : "text-[var(--nx-danger)]"
                      }`}>
                        {isUp ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                        {Math.abs(priceChange).toFixed(2)}%
                      </span>
                    )}
                    {/* DexScreener price changes */}
                    {dexPriceChange && (
                      <div className="flex items-center gap-2 ml-1">
                        {(["m5", "h1", "h6", "h24"] as const).map(key => {
                          const label = key === "m5" ? "5m" : key === "h1" ? "1h" : key === "h6" ? "6h" : "24h"
                          const { text, color } = fmtPctChange(dexPriceChange[key])
                          return (
                            <span key={key} className="text-[10px] font-mono">
                              <span className="text-[var(--nx-text-muted)]">{label}</span>{" "}
                              <span className={`font-bold ${color}`}>{text}</span>
                            </span>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1">
                {["1s", "30s", "1m", "1h", "4h", "1d"].map(tf => (
                  <TimeframeButton key={tf} tf={tf} active={tf === timeframe} onClick={() => {
                    setTimeframe(tf)
                    localStorage.setItem("nexus-chart-tf", tf)
                  }} />
                ))}
              </div>
            </div>
            {/* Token info bar */}
            <div className="flex items-center gap-4 flex-wrap text-xs font-mono border-t border-[var(--nx-border-subtle)] pt-2">
              <a
                href={`https://etherscan.io/token/${selectedToken.address}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--nx-accent)] hover:text-[var(--nx-accent)] transition-colors flex items-center gap-1"
              >
                {truncAddr(selectedToken.address)}
                <ExternalLink className="w-3 h-3" />
              </a>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(selectedToken.address).then(() => {
                    setCopiedAddr(selectedToken.address)
                    setTimeout(() => setCopiedAddr(null), 1500)
                  }).catch(() => {})
                }}
                className="p-1 rounded hover:bg-[var(--nx-bg-panel-hover)] transition-colors"
                title="Copy contract address"
              >
                {copiedAddr === selectedToken.address
                  ? <Check className="w-3 h-3 text-[var(--nx-success)]" />
                  : <Copy className="w-3 h-3 text-[var(--nx-text-muted)] hover:text-[var(--nx-text-secondary)]" />
                }
              </button>
              {displayPrice > 0 && (
                <span className="text-[var(--nx-text-secondary)]">Price <span className="text-[var(--nx-text-primary)]">{fmtUsd(displayPrice)}</span></span>
              )}
              {normalizedSupply > 0 && (
                <span className="text-[var(--nx-text-secondary)]">Supply <span className="text-[var(--nx-text-primary)]">{fmt(normalizedSupply)}</span></span>
              )}
              {poolLiquidity && poolLiquidity.liquidityUsd > 0 && (
                <span className="text-[var(--nx-text-secondary)]">Liquidity <span className="text-[var(--nx-warning)]">{fmtUsd(poolLiquidity.liquidityUsd)}</span></span>
              )}
              {dexVolume?.h24 != null && (
                <span className="text-[var(--nx-text-secondary)]">Vol 24h <span className="text-[var(--nx-text-primary)]">{fmtUsd(dexVolume.h24)}</span></span>
              )}
              {dexTxns?.h24 && (
                <span className="text-[var(--nx-text-secondary)]">
                  Buys <span className="text-[var(--nx-success)]">{dexTxns.h24.buys}</span>
                  {" / "}Sells <span className="text-[var(--nx-danger)]">{dexTxns.h24.sells}</span>
                </span>
              )}
            </div>
            {/* Risk info bar */}
            {tokenRisk && (
              <div className="flex flex-col gap-1.5 border-t border-[var(--nx-border-subtle)] pt-2">
                <div className="flex items-center gap-3 flex-wrap text-xs font-mono">
                  {tokenRisk.isRugged && (
                    <span className="text-[var(--nx-danger)] font-bold bg-[var(--nx-danger-dim)] px-1.5 py-0.5 rounded">RUGGED</span>
                  )}
                  {tokenRisk.isHoneypot && !tokenRisk.isRugged && (
                    <span className="text-[var(--nx-danger)] font-bold bg-[var(--nx-danger-dim)] px-1.5 py-0.5 rounded">HONEYPOT</span>
                  )}
                  {(tokenRisk.riskScore ?? 0) > 0 && (
                    <span className="text-[var(--nx-text-secondary)]">Risk <span className={`font-bold ${
                      (tokenRisk.riskScore ?? 0) >= 70 ? "text-[var(--nx-danger)]" : (tokenRisk.riskScore ?? 0) >= 40 ? "text-[var(--nx-warning)]" : "text-[var(--nx-text-secondary)]"
                    }`}>{tokenRisk.riskScore}/100</span></span>
                  )}
                  {tokenRisk.buyTax != null && (
                    <span className="text-[var(--nx-text-secondary)]">Buy Tax <span className={`font-bold ${tokenRisk.buyTax > 10 ? "text-[var(--nx-warning)]" : tokenRisk.buyTax > 50 ? "text-[var(--nx-danger)]" : "text-[var(--nx-success)]"}`}>{tokenRisk.buyTax}%</span></span>
                  )}
                  {tokenRisk.sellTax != null && (
                    <span className="text-[var(--nx-text-secondary)]">Sell Tax <span className={`font-bold ${tokenRisk.sellTax > 50 ? "text-[var(--nx-danger)]" : tokenRisk.sellTax > 10 ? "text-[var(--nx-warning)]" : "text-[var(--nx-success)]"}`}>{tokenRisk.sellTax}%</span></span>
                  )}
                  {tokenRisk.honeypotReason === "sell_failed" && (
                    <span className="text-[var(--nx-danger)]">Sell reverts</span>
                  )}
                  {tokenRisk.honeypotReason === "buy_failed" && (
                    <span className="text-[var(--nx-danger)]">Buy reverts</span>
                  )}
                  {tokenRisk.deployerProfile?.isKnownScammer && (
                    <span className="text-[var(--nx-danger)] font-bold bg-[var(--nx-danger-dim)] px-1.5 py-0.5 rounded">SERIAL RUGGER</span>
                  )}
                  {tokenRisk.deployerProfile && !tokenRisk.deployerProfile.isKnownScammer && (tokenRisk.deployerProfile.rugRate ?? 0) > 0 && (
                    <span className="text-[var(--nx-text-secondary)]">Deployer <span className="text-[var(--nx-warning)]">{Math.round((tokenRisk.deployerProfile.rugRate ?? 0) * 100)}% rug rate</span> <span className="text-[var(--nx-text-muted)]">({tokenRisk.deployerProfile.totalTokens} tokens)</span></span>
                  )}
                </div>
                {tokenRisk.bytecodeFamily && tokenRisk.bytecodeFamily.total > 1 && (
                  <div className="flex items-center gap-3 flex-wrap text-xs font-mono">
                    <span className="text-[var(--nx-text-secondary)]">Contract Family</span>
                    <span className="text-[var(--nx-text-secondary)]">Deployed <span className="text-[var(--nx-text-primary)]">{tokenRisk.bytecodeFamily.total}</span></span>
                    {tokenRisk.bytecodeFamily.rugged > 0 && (
                      <span className="text-[var(--nx-text-secondary)]">Rugged <span className="text-[var(--nx-danger)]">{tokenRisk.bytecodeFamily.rugged}</span></span>
                    )}
                    {tokenRisk.bytecodeFamily.honeypots > 0 && (
                      <span className="text-[var(--nx-text-secondary)]">Honeypots <span className="text-[var(--nx-danger)]">{tokenRisk.bytecodeFamily.honeypots}</span></span>
                    )}
                    <span className="text-[var(--nx-text-secondary)]">Live <span className="text-[var(--nx-success)]">{tokenRisk.bytecodeFamily.live}</span></span>
                    {tokenRisk.bytecodeFamily.topATH > 0 && (
                      <span className="text-[var(--nx-text-secondary)]">Top ATH <span className="text-[var(--nx-warning)]">${tokenRisk.bytecodeFamily.topATH > 1000 ? Math.round(tokenRisk.bytecodeFamily.topATH / 1000) + "k" : tokenRisk.bytecodeFamily.topATH}</span></span>
                    )}
                  </div>
                )}
                {tokenRisk.alerts && tokenRisk.alerts.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    {tokenRisk.alerts.map((alert, i) => (
                      <span key={i} className="text-[11px] font-mono text-[var(--nx-warning)]/80">{alert}</span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="relative">
            <PriceChart
              data={chartCandles}
              timeframe={timeframe}
              loading={chartLoading}
              loadingMore={loadingMore}
              onReady={(fn: ChartUpdateFn) => { chartUpdateRef.current = fn }}
              onLoadMore={loadMoreCandles}
            />
            {/* Chart info overlay */}
            {(insightsLpStatus != null || contractVerified != null || ownerStatus != null || totalHolders != null || top10HoldersPct != null || devHoldingPct != null) && (
              <div className="absolute top-2 left-2 z-10 bg-black/50 backdrop-blur-sm rounded-lg px-3 py-2 pointer-events-none select-none">
                {insightsLpStatus != null && (
                  <div className="flex items-center justify-between gap-3 leading-4">
                    <span className="text-[10px] font-mono text-[var(--nx-text-secondary)]">LP</span>
                    <span className={`text-[10px] font-mono font-bold ${
                      insightsLpStatus === "burned" || insightsLpStatus === "locked" ? "text-[var(--nx-success)]" :
                      insightsLpStatus === "partial" ? "text-[var(--nx-warning)]" :
                      "text-[var(--nx-danger)]"
                    }`}>
                      {insightsLpStatus.toUpperCase()}
                      {insightsLpStatus === "burned" && lpBurnedPct != null && lpBurnedPct > 0 ? ` ${lpBurnedPct}%` : ""}
                      {insightsLpStatus === "locked" && lpLockedPct != null && lpLockedPct > 0 ? ` ${lpLockedPct}%` : ""}
                    </span>
                  </div>
                )}
                {contractVerified != null && (
                  <div className="flex items-center justify-between gap-3 leading-4">
                    <span className="text-[10px] font-mono text-[var(--nx-text-secondary)]">Contract</span>
                    <span className={`text-[10px] font-mono font-bold ${contractVerified ? "text-[var(--nx-success)]" : "text-[var(--nx-danger)]"}`}>
                      {contractVerified ? "VERIFIED" : "UNVERIFIED"}
                    </span>
                  </div>
                )}
                {ownerStatus != null && (
                  <div className="flex items-center justify-between gap-3 leading-4">
                    <span className="text-[10px] font-mono text-[var(--nx-text-secondary)]">Owner</span>
                    <span className={`text-[10px] font-mono font-bold ${
                      ownerStatus === "renounced" ? "text-[var(--nx-success)]" :
                      ownerStatus === "owned" ? "text-[var(--nx-danger)]" :
                      "text-[var(--nx-text-muted)]"
                    }`}>
                      {ownerStatus === "renounced" ? "RENOUNCED" : ownerStatus === "owned" ? "OWNED" : "\u2014"}
                    </span>
                  </div>
                )}
                {totalHolders != null && (
                  <div className="flex items-center justify-between gap-3 leading-4">
                    <span className="text-[10px] font-mono text-[var(--nx-text-secondary)]">Holders</span>
                    <span className="text-[10px] font-mono font-bold text-[var(--nx-text-primary)]">{totalHolders}</span>
                  </div>
                )}
                {top10HoldersPct != null && (
                  <div className="flex items-center justify-between gap-3 leading-4">
                    <span className="text-[10px] font-mono text-[var(--nx-text-secondary)]">Top 10</span>
                    <span className={`text-[10px] font-mono font-bold ${
                      top10HoldersPct > 50 ? "text-[var(--nx-danger)]" :
                      top10HoldersPct > 25 ? "text-[var(--nx-warning)]" :
                      "text-[var(--nx-success)]"
                    }`}>
                      {top10HoldersPct}%
                    </span>
                  </div>
                )}
                {devHoldingPct != null && (
                  <div className="flex items-center justify-between gap-3 leading-4">
                    <span className="text-[10px] font-mono text-[var(--nx-text-secondary)]">Dev</span>
                    <span className={`text-[10px] font-mono font-bold ${
                      devHoldingPct === 0 ? "text-[var(--nx-success)]" :
                      devHoldingPct <= 5 ? "text-[var(--nx-warning)]" :
                      "text-[var(--nx-danger)]"
                    }`}>
                      {devHoldingPct}%
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Swap table — integrated below chart */}
          <div className="border-t border-[var(--nx-border-subtle)]">
            <div className="flex items-center justify-between px-4 py-2">
              <div className="flex items-center gap-2">
                <Zap className="w-3.5 h-3.5 text-[var(--nx-accent)]" />
                <span className="font-mono text-xs font-semibold text-[var(--nx-text-primary)]">{selectedToken.symbol?.toUpperCase()} Swaps</span>
                {wsConnected && <div className="w-1.5 h-1.5 rounded-full bg-[var(--nx-success)] animate-pulse" />}
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-1">
                  {(["all", "buy", "sell"] as const).map(f => (
                    <FilterPill key={f} label={f.toUpperCase()} active={filterSide === f} onClick={() => setFilterSide(f)} />
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  {([["", "ALL"], ["v2", "V2"], ["v3", "V3"], ["v4", "V4"]] as const).map(([val, label]) => (
                    <FilterPill key={val} label={label} active={filterDex === val} onClick={() => setFilterDex(val)} />
                  ))}
                </div>
                <input
                  type="number"
                  min={0}
                  value={filterMinVolume || ""}
                  onChange={e => setFilterMinVolume(Number(e.target.value) || 0)}
                  placeholder="Min $"
                  className="w-16 bg-[var(--nx-border-subtle)] border border-[var(--nx-border-hairline)] rounded px-2 py-0.5 text-[10px] font-mono text-[var(--nx-text-primary)] outline-none focus:border-[var(--nx-border-accent)]"
                />
              </div>
            </div>
            <div ref={swapTableRef} className="overflow-auto nx-scrollbar" style={{ maxHeight: 350 }}>
              <table className="w-full text-sm table-fixed">
                <thead className="sticky top-0 z-10" style={{ background: "rgba(13,17,23,0.98)" }}>
                  <tr className="text-[var(--nx-text-muted)] text-xs font-sans uppercase tracking-wider border-b border-[var(--nx-border-subtle)]">
                    <th className="text-center px-2 py-1.5 font-medium">Time</th>
                    <th className="text-center px-2 py-1.5 font-medium">Type</th>
                    <th className="text-center px-2 py-1.5 font-medium">Value</th>
                    <th className="text-center px-2 py-1.5 font-medium">Pair</th>
                    <th className="text-center px-2 py-1.5 font-medium">MCAP</th>
                    <th className="text-center px-2 py-1.5 font-medium">PNL</th>
                    <th className="text-center px-2 py-1.5 font-medium">Trader</th>
                    <th className="text-center px-2 py-1.5 font-medium">Tx</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSwaps.map((s, i) => {
                    const side = swapSide(s, selectedToken.address)
                    const isBuy = side === "buy"
                    const isSelected0 = curMatch.includes(s.token0)
                    const priceAtTrade = isSelected0 ? s.priceToken0Usd : s.priceToken1Usd
                    const swapMcap = normalizedSupply > 0 && priceAtTrade > 0 ? priceAtTrade * normalizedSupply : 0
                    const pnlPct = priceAtTrade > 0 && displayPrice > 0
                      ? ((displayPrice / priceAtTrade) - 1) * 100
                      : 0
                    return (
                      <tr key={s._id || i} className="border-b border-[var(--nx-border-subtle)] hover:bg-[var(--nx-bg-panel-hover)] transition-colors">
                        <td className="px-2 py-1.5 text-center text-[var(--nx-text-secondary)] font-mono text-xs whitespace-nowrap">
                          {timeAgo(s.timestamp)}
                        </td>
                        <td className="px-2 py-1.5 text-center">
                          <span className={`inline-flex items-center gap-1 text-xs font-mono font-semibold px-2 py-0.5 rounded ${
                            isBuy
                              ? "text-[var(--nx-success)] bg-[var(--nx-success-dim)]"
                              : "text-[var(--nx-danger)] bg-[var(--nx-danger-dim)]"
                          }`}>
                            {isBuy ? "BUY" : "SELL"}
                          </span>
                        </td>
                        <td className="px-2 py-1.5 text-center font-mono text-xs text-[var(--nx-text-primary)] whitespace-nowrap">
                          {s.volumeUsd > 0 ? fmtUsd(s.volumeUsd) : "\u2014"}
                        </td>
                        <td className="px-2 py-1.5 text-center font-mono text-xs whitespace-nowrap">
                          <span className="text-[var(--nx-text-primary)]">{(s.token0Symbol || sym(s.token0)).toUpperCase()}</span>
                          <span className="text-[var(--nx-text-muted)] mx-1">/</span>
                          <span className="text-[var(--nx-text-secondary)]">{(s.token1Symbol || sym(s.token1)).toUpperCase()}</span>
                        </td>
                        <td className="px-2 py-1.5 text-center font-mono text-xs text-[var(--nx-text-secondary)] whitespace-nowrap">
                          {swapMcap > 0 ? fmtUsd(swapMcap) : "\u2014"}
                        </td>
                        <td className={`px-2 py-1.5 text-center font-mono text-xs font-semibold whitespace-nowrap ${
                          pnlPct > 0 ? "text-[var(--nx-success)]" : pnlPct < 0 ? "text-[var(--nx-danger)]" : "text-[var(--nx-text-muted)]"
                        }`}>
                          {priceAtTrade > 0 && displayPrice > 0
                            ? (pnlPct >= 0 ? "+" : "") + pnlPct.toFixed(1) + "%"
                            : "\u2014"}
                        </td>
                        <td className="px-2 py-1.5 text-center font-mono text-xs whitespace-nowrap">
                          {(() => {
                            const trader = s.txFrom || s.maker
                            if (!trader) return "\u2014"
                            return (
                              <a
                                href={`https://etherscan.io/address/${trader}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[var(--nx-accent)] hover:text-[var(--nx-accent)] transition-colors"
                              >
                                {trader.slice(-6)}
                              </a>
                            )
                          })()}
                        </td>
                        <td className="px-2 py-1.5 text-center">
                          <a
                            href={`https://etherscan.io/tx/${s.txHash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[var(--nx-accent)] hover:text-[var(--nx-accent)] transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5 inline" />
                          </a>
                        </td>
                      </tr>
                    )
                  })}
                  {filteredSwaps.length === 0 && !loadingSwaps && (
                    <tr>
                      <td colSpan={8} className="px-4 py-6 text-center text-[var(--nx-text-muted)] text-sm">
                        No swaps found
                      </td>
                    </tr>
                  )}
                  {loadingSwaps && (
                    <tr>
                      <td colSpan={8} className="px-4 py-3 text-center text-[var(--nx-text-muted)] text-sm">
                        Loading swaps...
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <div className="order-3 xl:order-none">
          <TokenInsights tokenAddress={selectedToken.address} tokenSymbol={selectedToken.symbol} />
        </div>
        </div>

        {/* Footer */}
        <div className="text-center text-[var(--nx-text-muted)] text-xs font-sans py-4">
          Powered by <span className="text-[var(--nx-accent)] font-mono">NEXUS</span> EVM Indexer &mdash; Real-time Ethereum DEX data
        </div>
      </div>
        </TabsContent>

        <TabsContent value="analysis" className="mt-0">
          <div className="max-w-[1920px] mx-auto px-4 py-4">
            <TokenAnalysis tokenAddress={selectedToken.address} />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
