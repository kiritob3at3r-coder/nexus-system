"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import {
  Shield,
  ShieldAlert,
  ShieldCheck,
  Flame,
  Lock,
  Unlock,
  Globe,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Zap,
  RefreshCw,
  User,
  UserX,
  Users,
  TrendingUp,
  BarChart3,
} from "lucide-react"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Sniper {
  address: string
  nonce: number | null
  isFresh: boolean
  boughtUsd: number
  soldUsd: number
  currentValueUsd: number
  pnlUsd: number
  supplyPctSniped: number
  supplyPctHeld: number
}

interface BundleData {
  bundledWallets: number
  sniperCount: number
  supplyPctSniped: number
  supplyPctHeld: number
  totalPnlUsd: number
  poolCreatedBlock?: number
  snipers: Sniper[]
}

interface LiquidityData {
  pool: string
  dexName: string
  liquidityUsd: number
  burnedPct: number
  lockedPct: number
  lockerName: string | null
  status: "burned" | "locked" | "partial" | "unlocked" | "drained"
  lpEthValue: number | null
}

interface HoldersData {
  totalHolders: number
  top10Pct: number
}

interface DexScreenerData {
  websites: { label: string; url: string }[]
  socials: { type: string; url: string }[]
  dexPaid: boolean
  boostCount: number
  imageUrl: string | null
  priceChange: { m5?: number; h1?: number; h6?: number; h24?: number } | null
  volume: { m5?: number; h1?: number; h6?: number; h24?: number } | null
  txns: { m5?: { buys: number; sells: number }; h1?: { buys: number; sells: number }; h6?: { buys: number; sells: number }; h24?: { buys: number; sells: number } } | null
  liquidity: { usd?: number; base?: number; quote?: number } | null
}

interface OwnershipData {
  ownerStatus: "renounced" | "owned" | "none"
  owner: string | null
  deployer: string | null
  devHoldingPct: number
  devBalanceUsd: number
}

interface ContractVerifiedData {
  verified: boolean
}

interface InsightsData {
  bundles: BundleData | null
  liquidity: LiquidityData | null
  dexScreener: DexScreenerData | null
  ownership: OwnershipData | null
  holders: HoldersData | null
  contractVerified: ContractVerifiedData | null
}

// ---------------------------------------------------------------------------
// Skip tokens (reference tokens — no insights needed)
// ---------------------------------------------------------------------------

const SKIP_TOKENS = new Set([
  "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  "0xdac17f958d2ee523a2206206994597c13d831ec7",
  "0x6b175474e89094c44da98b954eedeac495271d0f",
  "0x0000000000000000000000000000000000000000",
])

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmtUsd(n: number): string {
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B"
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M"
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(2) + "K"
  if (n >= 0.01) return "$" + n.toFixed(2)
  if (n > 0) return "$" + n.toFixed(4)
  return "$0"
}

function fmtEth(n: number): string {
  if (n >= 1000) return n.toFixed(0) + " ETH"
  if (n >= 1) return n.toFixed(2) + " ETH"
  if (n >= 0.001) return n.toFixed(3) + " ETH"
  return n.toFixed(4) + " ETH"
}

function fmtPctChange(n: number | undefined): { text: string; color: string } {
  if (n == null || isNaN(n)) return { text: "—", color: "text-[var(--nx-text-muted)]" }
  const sign = n >= 0 ? "+" : ""
  return {
    text: `${sign}${n.toFixed(2)}%`,
    color: n > 0 ? "text-[var(--nx-success)]" : n < 0 ? "text-[var(--nx-danger)]" : "text-[var(--nx-text-secondary)]",
  }
}

function truncAddr(a: string): string {
  if (!a || a.length < 10) return a || ""
  return a.slice(0, 6) + "..." + a.slice(-4)
}

function socialIcon(type: string): string {
  switch (type.toLowerCase()) {
    case "twitter": return "\ud835\udd4f"
    case "telegram": return "TG"
    case "discord": return "DC"
    default: return type.slice(0, 2).toUpperCase()
  }
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function TokenInsights({ tokenAddress, tokenSymbol }: { tokenAddress: string; tokenSymbol: string }) {
  const [data, setData] = useState<InsightsData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [snipersOpen, setSnipersOpen] = useState(false)

  const isSkipped = SKIP_TOKENS.has(tokenAddress.toLowerCase())
  const fetchingRef = useRef(false)
  const tokenRef = useRef(tokenAddress)
  tokenRef.current = tokenAddress

  const fetchInsights = useCallback(async (silent = false) => {
    if (isSkipped) return
    if (fetchingRef.current) return
    fetchingRef.current = true
    if (!silent) { setLoading(true); setError(false) }
    try {
      const res = await fetch(`/indexer/api/v1/insights/${tokenAddress}`)
      const json = await res.json()
      if (tokenRef.current === tokenAddress) {
        if (json.success) {
          setData(json.data)
          if (!silent) setError(false)
          // Share data with dashboard header
          window.dispatchEvent(new CustomEvent("insightsLoaded", {
            detail: {
              imageUrl: json.data?.dexScreener?.imageUrl || null,
              liquidityUsd: json.data?.dexScreener?.liquidity?.usd ?? json.data?.liquidity?.liquidityUsd ?? null,
              contractVerified: json.data?.contractVerified?.verified ?? null,
              priceChange: json.data?.dexScreener?.priceChange || null,
              volume: json.data?.dexScreener?.volume || null,
              txns: json.data?.dexScreener?.txns || null,
              lpStatus: json.data?.liquidity?.status || null,
              ownerStatus: json.data?.ownership?.ownerStatus || null,
              devHoldingPct: json.data?.ownership?.devHoldingPct ?? null,
              totalHolders: json.data?.holders?.totalHolders ?? null,
              top10Pct: json.data?.holders?.top10Pct ?? null,
              burnedPct: json.data?.liquidity?.burnedPct ?? null,
              lockedPct: json.data?.liquidity?.lockedPct ?? null,
            },
          }))
        } else if (!silent) {
          setError(true)
        }
      }
    } catch {
      if (!silent) setError(true)
    }
    fetchingRef.current = false
    if (!silent) setLoading(false)
  }, [tokenAddress, isSkipped])

  useEffect(() => {
    setData(null)
    setSnipersOpen(false)
    fetchInsights()
  }, [fetchInsights])

  useEffect(() => {
    if (isSkipped) return
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    const handleNewSwap = () => {
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        fetchInsights(true)
      }, 3000)
    }
    window.addEventListener("insightsRefetch", handleNewSwap)
    return () => {
      window.removeEventListener("insightsRefetch", handleNewSwap)
      if (debounceTimer) clearTimeout(debounceTimer)
    }
  }, [fetchInsights, isSkipped])

  // N/A state for reference tokens
  if (isSkipped) {
    return (
      <div className="w-full xl:w-80 xl:shrink-0">
        <div className="nx-panel rounded-xl p-4">
          <h3 className="font-mono text-sm font-semibold text-[var(--nx-text-primary)] mb-3 flex items-center gap-2">
            <Shield className="w-4 h-4 text-[var(--nx-accent)]" />
            Token Insights
          </h3>
          <p className="text-[var(--nx-text-muted)] text-xs font-sans">Not available for reference tokens.</p>
        </div>
      </div>
    )
  }

  // Loading skeleton
  if (loading) {
    return (
      <div className="w-full xl:w-80 xl:shrink-0">
        <div className="nx-panel rounded-xl p-4 space-y-4">
          <h3 className="font-mono text-sm font-semibold text-[var(--nx-text-primary)] flex items-center gap-2">
            <Shield className="w-4 h-4 text-[var(--nx-accent)]" />
            Token Insights
          </h3>
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="animate-pulse">
              <div className="h-3 bg-[var(--nx-border-subtle)] rounded w-1/3 mb-2" />
              <div className="h-5 bg-[var(--nx-border-subtle)] rounded w-2/3" />
            </div>
          ))}
        </div>
      </div>
    )
  }

  // Error state
  if (error) {
    return (
      <div className="w-full xl:w-80 xl:shrink-0">
        <div className="nx-panel rounded-xl p-4">
          <h3 className="font-mono text-sm font-semibold text-[var(--nx-text-primary)] mb-3 flex items-center gap-2">
            <Shield className="w-4 h-4 text-[var(--nx-accent)]" />
            Token Insights
          </h3>
          <p className="text-[var(--nx-text-muted)] text-xs font-sans mb-2">Failed to load insights.</p>
          <button
            onClick={() => fetchInsights()}
            className="flex items-center gap-1 text-[var(--nx-accent)] text-xs font-mono hover:text-[var(--nx-text-primary)] nx-transition"
          >
            <RefreshCw className="w-3 h-3" /> Retry
          </button>
        </div>
      </div>
    )
  }

  if (!data) return null

  const { bundles, liquidity, dexScreener, ownership, holders, contractVerified } = data

  // Price change data
  const pc = dexScreener?.priceChange
  const vol = dexScreener?.volume
  const txns = dexScreener?.txns

  return (
    <div className="w-full xl:w-80 xl:shrink-0 space-y-3">

      {/* OWNERSHIP & DEV */}
      <div className="nx-panel rounded-xl p-4">
        <h3 className="font-mono text-xs font-semibold text-[var(--nx-text-secondary)] uppercase tracking-wider mb-3 flex items-center gap-2">
          {ownership?.ownerStatus === "renounced" ? (
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--nx-success)]" />
          ) : ownership?.ownerStatus === "owned" ? (
            <ShieldAlert className="w-3.5 h-3.5 text-[var(--nx-danger)]" />
          ) : (
            <Shield className="w-3.5 h-3.5 text-[var(--nx-text-muted)]" />
          )}
          Ownership
        </h3>
        {ownership ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nx-text-muted)] font-sans">Owner</span>
              {ownership.ownerStatus === "renounced" ? (
                <span className="text-xs font-mono font-bold text-[var(--nx-success)] bg-[var(--nx-success-dim)] px-2 py-0.5 rounded">RENOUNCED</span>
              ) : ownership.ownerStatus === "owned" ? (
                <a
                  href={`https://etherscan.io/address/${ownership.owner}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-mono text-[var(--nx-danger)] hover:text-[var(--nx-danger)] nx-transition flex items-center gap-1"
                >
                  {truncAddr(ownership.owner!)}
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              ) : (
                <span className="text-xs font-mono text-[var(--nx-text-muted)]">No owner fn</span>
              )}
            </div>
            {contractVerified != null && (
              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--nx-text-muted)] font-sans">Contract</span>
                {contractVerified.verified ? (
                  <span className="text-xs font-mono font-bold text-[var(--nx-success)] bg-[var(--nx-success-dim)] px-2 py-0.5 rounded">VERIFIED</span>
                ) : (
                  <span className="text-xs font-mono font-bold text-[var(--nx-danger)] bg-[var(--nx-danger-dim)] px-2 py-0.5 rounded">UNVERIFIED</span>
                )}
              </div>
            )}
            {ownership.deployer && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[var(--nx-text-muted)] font-sans flex items-center gap-1">
                    <User className="w-3 h-3" /> Deployer
                  </span>
                  <a
                    href={`https://etherscan.io/address/${ownership.deployer}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-mono text-[var(--nx-accent)] hover:text-[var(--nx-accent)] nx-transition flex items-center gap-1"
                  >
                    {truncAddr(ownership.deployer)}
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[var(--nx-text-muted)] font-sans">Dev Holds</span>
                  <span className={`text-sm font-mono font-bold ${
                    ownership.devHoldingPct > 5 ? "text-[var(--nx-danger)]" :
                    ownership.devHoldingPct > 0 ? "text-[var(--nx-warning)]" :
                    "text-[var(--nx-success)]"
                  }`}>
                    {ownership.devHoldingPct}%
                    {ownership.devBalanceUsd > 0 && (
                      <span className="text-[var(--nx-text-muted)] text-[10px] font-normal ml-1">({fmtUsd(ownership.devBalanceUsd)})</span>
                    )}
                  </span>
                </div>
              </>
            )}
          </div>
        ) : (
          <p className="text-xs text-[var(--nx-text-muted)] font-sans">No data</p>
        )}
      </div>

      {/* LIQUIDITY */}
      <div className="nx-panel rounded-xl p-4">
        <h3 className="font-mono text-xs font-semibold text-[var(--nx-text-secondary)] uppercase tracking-wider mb-3 flex items-center gap-2">
          {liquidity?.status === "burned" || liquidity?.status === "locked" ? (
            <Lock className="w-3.5 h-3.5 text-[var(--nx-success)]" />
          ) : liquidity?.status === "unlocked" || liquidity?.status === "drained" ? (
            <Unlock className="w-3.5 h-3.5 text-[var(--nx-danger)]" />
          ) : (
            <Lock className="w-3.5 h-3.5 text-[var(--nx-warning)]" />
          )}
          Liquidity
        </h3>
        {liquidity ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nx-text-muted)] font-sans">Status</span>
              <span className={`text-xs font-mono font-bold px-2 py-0.5 rounded ${
                liquidity.status === "burned" ? "text-[var(--nx-success)] bg-[var(--nx-success-dim)]" :
                liquidity.status === "locked" ? "text-[var(--nx-success)] bg-[var(--nx-success-dim)]" :
                liquidity.status === "partial" ? "text-[var(--nx-warning)] bg-[var(--nx-warning-dim)]" :
                liquidity.status === "drained" ? "text-[var(--nx-danger)] bg-[var(--nx-danger-dim)]" :
                "text-[var(--nx-danger)] bg-[var(--nx-danger-dim)]"
              }`}>
                {liquidity.status.toUpperCase()}
              </span>
            </div>
            {liquidity.burnedPct > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--nx-text-muted)] font-sans flex items-center gap-1">
                  <Flame className="w-3 h-3 text-[var(--nx-warning)]" /> Burned
                </span>
                <span className="text-sm font-mono text-[var(--nx-success)]">{liquidity.burnedPct}%</span>
              </div>
            )}
            {liquidity.lockedPct > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--nx-text-muted)] font-sans flex items-center gap-1">
                  <Lock className="w-3 h-3 text-[var(--nx-info)]" /> Locked
                </span>
                <span className="text-sm font-mono text-[var(--nx-success)]">
                  {liquidity.lockedPct}%
                  {liquidity.lockerName && (
                    <span className="text-[var(--nx-text-muted)] text-[10px] ml-1">({liquidity.lockerName})</span>
                  )}
                </span>
              </div>
            )}
            {/* LP ETH Value — hide when drained (DexScreener shows stale pool-level data) */}
            {liquidity.status !== "drained" && (liquidity.lpEthValue != null || dexScreener?.liquidity?.quote != null) && (
              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--nx-text-muted)] font-sans">LP Value</span>
                <span className="text-sm font-mono text-[var(--nx-text-primary)]">
                  {fmtEth(liquidity.lpEthValue ?? dexScreener?.liquidity?.quote ?? 0)}
                </span>
              </div>
            )}
            {/* Total Liquidity USD — hide when drained */}
            {liquidity.status !== "drained" && (liquidity.liquidityUsd > 0 || (dexScreener?.liquidity?.usd ?? 0) > 0) && (
              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--nx-text-muted)] font-sans">Total Liq</span>
                <span className="text-sm font-mono text-[var(--nx-warning)]">
                  {fmtUsd(liquidity.liquidityUsd || dexScreener?.liquidity?.usd || 0)}
                </span>
              </div>
            )}
          </div>
        ) : dexScreener?.liquidity?.usd ? (
          <div className="space-y-2">
            {dexScreener.liquidity.quote != null && (
              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--nx-text-muted)] font-sans">LP Value</span>
                <span className="text-sm font-mono text-[var(--nx-text-primary)]">
                  {fmtEth(dexScreener.liquidity.quote)}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nx-text-muted)] font-sans">Total Liq</span>
              <span className="text-sm font-mono text-[var(--nx-warning)]">
                {fmtUsd(dexScreener.liquidity.usd)}
              </span>
            </div>
          </div>
        ) : (
          <p className="text-xs text-[var(--nx-text-muted)] font-sans">No liquidity data</p>
        )}
      </div>

      {/* TOP HOLDERS */}
      {holders && (
        <div className="nx-panel rounded-xl p-4">
          <h3 className="font-mono text-xs font-semibold text-[var(--nx-text-secondary)] uppercase tracking-wider mb-3 flex items-center gap-2">
            <Users className="w-3.5 h-3.5 text-[var(--nx-accent)]" />
            Holders
          </h3>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nx-text-muted)] font-sans">Total Holders</span>
              <span className="text-sm font-mono font-bold text-[var(--nx-text-primary)]">{holders.totalHolders}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nx-text-muted)] font-sans">Top 10 Hold</span>
              <span className={`text-sm font-mono font-bold ${
                holders.top10Pct > 50 ? "text-[var(--nx-danger)]" : holders.top10Pct > 25 ? "text-[var(--nx-warning)]" : "text-[var(--nx-success)]"
              }`}>
                {holders.top10Pct}%
              </span>
            </div>
          </div>
        </div>
      )}

      {/* BUNDLE / SNIPERS */}
      <div className="nx-panel rounded-xl p-4">
        <h3 className="font-mono text-xs font-semibold text-[var(--nx-text-secondary)] uppercase tracking-wider mb-3 flex items-center gap-2">
          <ShieldAlert className="w-3.5 h-3.5 text-[var(--nx-accent)]" />
          Bundle / Snipers
        </h3>
        {bundles && bundles.sniperCount > 0 ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nx-text-muted)] font-sans">Snipers</span>
              <span className="text-sm font-mono font-bold text-[var(--nx-danger)]">{bundles.sniperCount}</span>
            </div>
            {bundles.bundledWallets > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--nx-text-muted)] font-sans">Bundled (fresh)</span>
                <span className="text-sm font-mono font-bold text-[var(--nx-accent)]">{bundles.bundledWallets}</span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nx-text-muted)] font-sans">Supply Sniped</span>
              <span className="text-sm font-mono text-[var(--nx-text-primary)]">{bundles.supplyPctSniped}%</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nx-text-muted)] font-sans">Supply Held</span>
              <span className="text-sm font-mono text-[var(--nx-text-primary)]">{bundles.supplyPctHeld}%</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nx-text-muted)] font-sans">Total PnL</span>
              <span className={`text-sm font-mono font-bold ${bundles.totalPnlUsd >= 0 ? "text-[var(--nx-success)]" : "text-[var(--nx-danger)]"}`}>
                {bundles.totalPnlUsd >= 0 ? "+" : ""}{fmtUsd(Math.abs(bundles.totalPnlUsd))}
              </span>
            </div>

            {/* Expandable sniper table */}
            {bundles.snipers.length > 0 && (
              <div className="pt-1">
                <button
                  onClick={() => setSnipersOpen(!snipersOpen)}
                  className="flex items-center gap-1 text-[var(--nx-accent)] text-xs font-mono hover:text-[var(--nx-text-primary)] nx-transition w-full"
                >
                  {snipersOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  {snipersOpen ? "Hide" : "Show"} {bundles.snipers.length} snipers
                </button>
                {snipersOpen && (
                  <div className="mt-2 space-y-2 max-h-60 overflow-y-auto nx-scrollbar">
                    {bundles.snipers.map(s => (
                      <div key={s.address} className="bg-[var(--nx-bg-panel-hover)] rounded-lg p-2 text-xs font-mono">
                        <div className="flex items-center justify-between mb-1">
                          <a
                            href={`https://etherscan.io/address/${s.address}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[var(--nx-accent)] hover:text-[var(--nx-accent)] nx-transition flex items-center gap-1"
                          >
                            {truncAddr(s.address)}
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                          <span className="flex items-center gap-1.5">
                            {s.isFresh && <span className="text-[var(--nx-accent)] bg-[var(--nx-accent-subtle)] px-1 py-0.5 rounded text-[9px] font-bold">FRESH</span>}
                            <span className="text-[var(--nx-text-muted)]">{s.nonce != null ? `nonce: ${s.nonce}` : ""}</span>
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1 text-[10px]">
                          <span className="text-[var(--nx-text-muted)]">Sniped: <span className="text-[var(--nx-text-primary)]">{s.supplyPctSniped}%</span></span>
                          <span className="text-[var(--nx-text-muted)]">Held: <span className="text-[var(--nx-text-primary)]">{s.supplyPctHeld}%</span></span>
                          <span className="text-[var(--nx-text-muted)]">Spent: <span className="text-[var(--nx-text-primary)]">{fmtUsd(s.boughtUsd)}</span></span>
                          <span className={`${s.pnlUsd >= 0 ? "text-[var(--nx-success)]" : "text-[var(--nx-danger)]"}`}>
                            PnL: {s.pnlUsd >= 0 ? "+" : ""}{fmtUsd(Math.abs(s.pnlUsd))}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-[var(--nx-text-muted)] font-sans">No snipers detected</p>
        )}
      </div>

      {/* DEXSCREENER — Paid + Boosted as separate rows */}
      <div className="nx-panel rounded-xl p-4">
        <h3 className="font-mono text-xs font-semibold text-[var(--nx-text-secondary)] uppercase tracking-wider mb-3 flex items-center gap-2">
          <Zap className="w-3.5 h-3.5 text-[var(--nx-warning)]" />
          DexScreener
        </h3>
        {dexScreener ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nx-text-muted)] font-sans">Paid</span>
              {dexScreener.dexPaid ? (
                <span className="text-xs font-mono font-bold text-[var(--nx-success)] bg-[var(--nx-success-dim)] px-2 py-0.5 rounded">
                  PAID
                </span>
              ) : (
                <span className="text-xs font-mono text-[var(--nx-text-muted)]">Not paid</span>
              )}
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nx-text-muted)] font-sans">Boosted</span>
              {dexScreener.boostCount > 0 ? (
                <span className="text-xs font-mono font-bold text-[var(--nx-warning)] bg-[var(--nx-warning-dim)] px-2 py-0.5 rounded flex items-center gap-1">
                  <Zap className="w-3 h-3" /> {dexScreener.boostCount}x
                </span>
              ) : (
                <span className="text-xs font-mono text-[var(--nx-text-muted)]">Not boosted</span>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs text-[var(--nx-text-muted)] font-sans">No data</p>
        )}
      </div>

      {/* SOCIALS */}
      {dexScreener && (dexScreener.websites.length > 0 || dexScreener.socials.length > 0) && (
        <div className="nx-panel rounded-xl p-4">
          <h3 className="font-mono text-xs font-semibold text-[var(--nx-text-secondary)] uppercase tracking-wider mb-3 flex items-center gap-2">
            <Globe className="w-3.5 h-3.5 text-[var(--nx-accent)]" />
            Socials
          </h3>
          <div className="flex flex-wrap gap-2">
            {dexScreener.websites.map((w, i) => (
              <a
                key={`w-${i}`}
                href={w.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 text-xs font-mono text-[var(--nx-accent)] hover:text-[var(--nx-accent)] bg-[var(--nx-bg-panel-hover)] rounded-lg px-2.5 py-1.5 nx-transition"
              >
                <Globe className="w-3 h-3" />
                {w.label}
              </a>
            ))}
            {dexScreener.socials.map((s, i) => (
              <a
                key={`s-${i}`}
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 text-xs font-mono text-[var(--nx-accent)] hover:text-[var(--nx-accent)] bg-[var(--nx-bg-panel-hover)] rounded-lg px-2.5 py-1.5 nx-transition"
              >
                <span className="font-bold text-[10px]">{socialIcon(s.type)}</span>
                {s.type}
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
