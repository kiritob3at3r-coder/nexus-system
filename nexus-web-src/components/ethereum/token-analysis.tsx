"use client"

import { useState, useEffect, useCallback } from "react"

// ─── Types ───────────────────────────────────────────────────────────────────

interface AnalysisData {
  address: string
  tokenInfo: { name: string; symbol: string; decimals: number; lastPriceUsd: number } | null
  scores: {
    risk: number
    winner: number
    riskSignals: string[]
    winnerSignals: string[]
    metrics: {
      buyRatio: number | null
      top10: number | null
      volatility: number | null
      peakMultiplier: number
      currentMultiplier: number
      heldPct: number
      crashPct: number
      totalVolume: number
      ageMinutes: number
      totalBuckets: number
      currentPrice: number
      mcap: number | null
      peakMcap: number
      holderCount: number | null
    }
  } | null
  verdict: { text: string; level: string } | null
  contractInfo: {
    lpStatus: string | null
    lpLockerName: string | null
    isHoneypot: boolean | null
    honeypotReason: string | null
    buyTax: number | null
    sellTax: number | null
    isRugged: boolean
    riskScore: number | null
    bytecodeHash: string | null
    hookRiskLevel: string | null
    hookRugRate: number | null
    peakLiquidityUsd: number | null
    poolCount: number
    mainDex: string | null
    mainDexType: string | null
    mainFee: number | null
    pairSymbol: string | null
    hookAddress: string | null
  } | null
  templateInfo: {
    unique: boolean
    totalClones?: number
    ruggedClones?: number
    rugRate?: number
    topClone?: {
      address: string; name: string | null; symbol: string | null
      peakMcap: number; currentMcap: number; peakLiquidity: number
    } | null
  } | null
  chartMatches: {
    totalMatches: number
    outcomes: {
      total: number; big_winners: number; winners: number; flat: number
      losers: number; rugged: number; win_rate: number; median_return_24h: number | null
    }
    topMatches: { address: string; name: string | null; symbol: string | null; similarity: number }[]
  } | null
  deployerHistory: {
    deployer: string
    totalTokens: number
    rugRate: number
    ruggedTokens: number
    isKnownScammer: boolean
    priorTokens: { address: string; name: string | null; symbol: string | null; peakMcap: number; currentMcap: number }[]
  } | null
  walletIntel: {
    totalSwaps: number; totalWallets: number; totalBuyVol: number; totalSellVol: number; coveragePct: number | null
    attribution: { class: string; swaps: number; wallets: number; buyVol: number; sellVol: number }[]
    pnl: { totalSells: number; profitable: number; unprofitable: number; totalPnl: number; maxProfit: number; maxLoss: number }
    freshness: { total: number; veryFresh: number; moderate: number; notFresh: number; avgFreshness: number; avgNonce: number }
    topProfitable: { clusterId: string; pnl: number; sells: number }[]
    tradingBots: { address: string; label: string; swaps: number; buyVol: number }[]
    classifications: {
      totalTaggedBuyers: number
      whales: number; smartMoney: number; insiders: number
      strategicSnipers: number; snipeBots: number
      degens: number; scammerAdjacent: number
      avgInsiderScore: number | null
    } | null
  } | null
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function fmt$(v: number | null | undefined): string {
  if (v == null || isNaN(v)) return "$0"
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`
  return `$${v.toFixed(0)}`
}

function shortAddr(addr: string): string {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`
}

function fmtAge(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)} min`
  if (minutes < 1440) return `${(minutes / 60).toFixed(1)} hrs`
  return `${(minutes / 1440).toFixed(1)} days`
}

const CLASS_LABELS: Record<string, string> = {
  direct_eoa: "Direct EOA",
  trading_bot_proxy: "Trading Bots",
  unknown_contract_with_eoa_beneficiary: "Smart Contract",
  mev_searcher: "MEV",
  cex_hot_wallet: "CEX",
  aggregator_internal: "Aggregator",
  bridge_inflow: "Bridge",
}

// ─── Score Bar Component ─────────────────────────────────────────────────────

function ScoreBar({ score, type }: { score: number; type: "risk" | "winner" }) {
  const filled = Math.round(score / 10)
  const colorVar = type === "risk"
    ? score >= 70 ? "--nx-danger" : score >= 50 ? "--nx-warning" : score >= 30 ? "--nx-warning" : "--nx-success"
    : score >= 50 ? "--nx-success" : score >= 30 ? "--nx-warning" : "--nx-text-muted"

  return (
    <div className="flex items-center gap-1">
      {Array.from({ length: 10 }).map((_, i) => (
        <div
          key={i}
          className="h-3 flex-1 rounded-sm transition-all"
          style={{
            backgroundColor: i < filled
              ? `var(${colorVar})`
              : "var(--nx-border-subtle)",
          }}
        />
      ))}
      <span className="ml-2 text-sm font-mono font-bold" style={{ color: `var(${colorVar})` }}>
        {score}
      </span>
    </div>
  )
}

// ─── Section Panel ───────────────────────────────────────────────────────────

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="nx-panel rounded-xl overflow-hidden">
      <div className="px-4 py-2.5 border-b border-[var(--nx-border-subtle)]">
        <h3 className="font-mono text-xs font-bold text-[var(--nx-text-primary)] tracking-wide uppercase">
          {title}
        </h3>
      </div>
      <div className="px-4 py-3 space-y-2 text-sm font-mono">
        {children}
      </div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[var(--nx-text-muted)] shrink-0">{label}</span>
      <span className="text-[var(--nx-text-primary)] text-right">{children}</span>
    </div>
  )
}

// ─── Loading Skeleton ────────────────────────────────────────────────────────

function AnalysisSkeleton() {
  return (
    <div className="max-w-5xl mx-auto space-y-4 animate-pulse">
      {[1, 2, 3, 4, 5].map(i => (
        <div key={i} className="nx-panel rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--nx-border-subtle)]">
            <div className="h-4 w-32 rounded bg-[var(--nx-border-subtle)]" />
          </div>
          <div className="px-4 py-3 space-y-3">
            {[1, 2, 3].map(j => (
              <div key={j} className="flex justify-between">
                <div className="h-3 w-24 rounded bg-[var(--nx-border-subtle)]" />
                <div className="h-3 w-16 rounded bg-[var(--nx-border-subtle)]" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

// ─── Main Component ──────────────────────────────────────────────────────────

export function TokenAnalysis({ tokenAddress }: { tokenAddress: string }) {
  const [data, setData] = useState<AnalysisData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fetched, setFetched] = useState(false)

  const fetchAnalysis = useCallback(async () => {
    if (!tokenAddress || fetched) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/cf-api/api/analysis/${tokenAddress}`)
      const json = await res.json()
      if (json.success) {
        setData(json.data)
      } else {
        setError(json.error || "No data available for this token.")
      }
    } catch {
      setError("Failed to connect to analysis service.")
    } finally {
      setLoading(false)
      setFetched(true)
    }
  }, [tokenAddress, fetched])

  useEffect(() => {
    fetchAnalysis()
  }, [fetchAnalysis])

  // Reset when token changes
  useEffect(() => {
    setData(null)
    setFetched(false)
    setError(null)
  }, [tokenAddress])

  if (loading) return <AnalysisSkeleton />

  if (error) {
    return (
      <div className="max-w-5xl mx-auto">
        <div className="nx-panel rounded-xl p-8 text-center">
          <p className="text-[var(--nx-text-muted)] font-mono text-sm mb-4">{error}</p>
          <button
            onClick={() => { setFetched(false) }}
            className="px-4 py-2 rounded-lg bg-[var(--nx-accent-subtle)] text-[var(--nx-accent)] text-sm font-mono hover:bg-[var(--nx-accent-dim)] transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    )
  }

  if (!data || !data.scores) return null

  const { scores, verdict, contractInfo, templateInfo, chartMatches, deployerHistory, walletIntel, tokenInfo } = data
  const m = scores.metrics

  const verdictColor =
    verdict?.level === "danger" ? "--nx-danger"
      : verdict?.level === "warning" ? "--nx-warning"
        : verdict?.level === "success" ? "--nx-success"
          : "--nx-text-muted"

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      {/* Header */}
      <div className="nx-panel rounded-xl p-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="font-mono text-lg font-bold text-[var(--nx-text-primary)]">
              {tokenInfo ? `${tokenInfo.name} ($${tokenInfo.symbol})` : shortAddr(data.address)}
            </h2>
            <code className="text-xs text-[var(--nx-text-muted)] break-all">{data.address}</code>
          </div>
          <div
            className="px-3 py-1.5 rounded-lg font-mono text-sm font-bold"
            style={{
              color: `var(${verdictColor})`,
              backgroundColor: `var(${verdictColor === "--nx-text-muted" ? "--nx-border-subtle" : verdictColor + "-dim"})`,
            }}
          >
            {verdict?.text || "ANALYZING"}
          </div>
        </div>
      </div>

      {/* Scores */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Section title="Risk Assessment">
          <ScoreBar score={scores.risk} type="risk" />
          <p className="text-xs text-[var(--nx-text-muted)]">
            Risk Score: <span className="text-[var(--nx-text-primary)] font-bold">{scores.risk}/100</span>
          </p>
        </Section>
        <Section title="Winner Assessment">
          <ScoreBar score={scores.winner} type="winner" />
          <p className="text-xs text-[var(--nx-text-muted)]">
            Winner Score: <span className="text-[var(--nx-text-primary)] font-bold">{scores.winner}/100</span>
          </p>
        </Section>
      </div>

      {/* Key Metrics */}
      <Section title="Key Metrics">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-2">
          <Row label="Age">{fmtAge(m.ageMinutes)} ({m.totalBuckets} buckets)</Row>
          {m.peakMultiplier > 1.05 && (
            <>
              <Row label="Peak Return">{m.peakMultiplier.toFixed(1)}x</Row>
              <Row label="Current Return">
                {m.currentMultiplier.toFixed(2)}x
                <span className="text-[var(--nx-text-muted)] ml-1">(held {(m.heldPct * 100).toFixed(0)}%)</span>
              </Row>
            </>
          )}
          {m.buyRatio != null && <Row label="Buy Ratio">{m.buyRatio.toFixed(2)}</Row>}
          {m.top10 != null && (
            <Row label="Top10 Concentration">
              {m.top10 < 1 && m.top10 > 0 ? m.top10.toFixed(2) : m.top10.toFixed(0)}%
            </Row>
          )}
          {m.volatility != null && (
            <Row label="Volatility">
              {(m.volatility * 100) < 1 && (m.volatility * 100) > 0
                ? (m.volatility * 100).toFixed(2) : (m.volatility * 100).toFixed(0)}%
            </Row>
          )}
          <Row label="Total Volume">{fmt$(m.totalVolume)}</Row>
          {m.mcap != null && (
            <Row label="Market Cap">
              {fmt$(m.mcap)}
              {m.peakMcap > 0 && m.peakMcap > m.mcap * 1.1 && (
                <span className="text-[var(--nx-text-muted)] ml-1">(ATH: {fmt$(m.peakMcap)})</span>
              )}
            </Row>
          )}
          {m.holderCount != null && <Row label="Holders">{m.holderCount.toLocaleString()}</Row>}
        </div>
      </Section>

      {/* Risk & Winner Signals */}
      {(scores.riskSignals.length > 0 || scores.winnerSignals.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {scores.riskSignals.length > 0 && (
            <Section title="Risk Signals">
              {scores.riskSignals.map((s, i) => (
                <div key={i} className="flex items-start gap-2 text-xs">
                  <span className="text-[var(--nx-danger)] shrink-0">&#9888;</span>
                  <span className="text-[var(--nx-text-secondary)]">{s}</span>
                </div>
              ))}
            </Section>
          )}
          {scores.winnerSignals.length > 0 && (
            <Section title="Positive Signals">
              {scores.winnerSignals.map((s, i) => (
                <div key={i} className="flex items-start gap-2 text-xs">
                  <span className="text-[var(--nx-success)] shrink-0">&#10003;</span>
                  <span className="text-[var(--nx-text-secondary)]">{s}</span>
                </div>
              ))}
            </Section>
          )}
        </div>
      )}

      {/* Contract Info */}
      {contractInfo && (
        <Section title="Contract Info">
          {contractInfo.lpStatus && (
            <Row label="LP Status">
              <span className={
                contractInfo.lpStatus === "burned" ? "text-[var(--nx-success)]"
                  : contractInfo.lpStatus === "locked" ? "text-[var(--nx-info)]"
                    : contractInfo.lpStatus === "drained" ? "text-[var(--nx-danger)]"
                      : "text-[var(--nx-text-primary)]"
              }>
                {contractInfo.lpStatus.charAt(0).toUpperCase() + contractInfo.lpStatus.slice(1)}
                {contractInfo.lpLockerName ? ` (${contractInfo.lpLockerName})` : ""}
              </span>
            </Row>
          )}
          {contractInfo.isHoneypot === true && (
            <Row label="Honeypot">
              <span className="text-[var(--nx-danger)] font-bold">
                YES {contractInfo.honeypotReason ? `(${contractInfo.honeypotReason})` : ""}
              </span>
            </Row>
          )}
          {contractInfo.isHoneypot === false && (
            <Row label="Honeypot">
              <span className="text-[var(--nx-success)]">
                No
                {(contractInfo.buyTax != null || contractInfo.sellTax != null) && (
                  <span className="text-[var(--nx-text-muted)] ml-1">
                    (Buy: {(contractInfo.buyTax ?? 0).toFixed(0)}% | Sell: {(contractInfo.sellTax ?? 0).toFixed(0)}%)
                  </span>
                )}
              </span>
            </Row>
          )}
          {contractInfo.mainDexType && (() => {
            let dexLabel = contractInfo.mainDex || "unknown"
            if (dexLabel === "unknown" && ["v2", "v3", "v4"].includes((contractInfo.mainDexType || "").toLowerCase())) dexLabel = "Uniswap"
            let poolStr = `${dexLabel.charAt(0).toUpperCase() + dexLabel.slice(1)} ${contractInfo.mainDexType.toUpperCase()}`
            if (contractInfo.pairSymbol) poolStr += ` / ${contractInfo.pairSymbol}`
            if (contractInfo.mainFee != null && contractInfo.mainFee > 0 && contractInfo.mainFee <= 100000) {
              const feePct = contractInfo.mainFee / 10000
              poolStr += feePct < 1 ? ` (${feePct}% fee)` : ` (${feePct.toFixed(0)}% fee)`
            }
            if (contractInfo.poolCount > 1) poolStr += ` +${contractInfo.poolCount - 1} more`
            return <Row label="Pair">{poolStr}</Row>
          })()}
          {contractInfo.hookRiskLevel && (
            <Row label="V4 Hook">
              <span className={
                contractInfo.hookRiskLevel === "low" ? "text-[var(--nx-success)]"
                  : contractInfo.hookRiskLevel === "high" ? "text-[var(--nx-danger)]"
                    : "text-[var(--nx-warning)]"
              }>
                {contractInfo.hookRiskLevel}
                {contractInfo.hookRugRate != null && contractInfo.hookRugRate > 0 && (
                  <span className="ml-1">({(contractInfo.hookRugRate * 100).toFixed(0)}% rug rate)</span>
                )}
              </span>
            </Row>
          )}
          {contractInfo.isRugged && (
            <Row label="Status">
              <span className="text-[var(--nx-danger)] font-bold">RUGGED</span>
            </Row>
          )}
        </Section>
      )}

      {/* Contract Template */}
      {templateInfo && (
        <Section title="Contract Template">
          {templateInfo.unique ? (
            <Row label="Contract"><span className="text-[var(--nx-accent)]">Unique bytecode</span></Row>
          ) : (
            <>
              <Row label="Clones">{templateInfo.totalClones?.toLocaleString()} tokens share this template</Row>
              <Row label="Clone Rug Rate">
                {templateInfo.ruggedClones != null && templateInfo.ruggedClones > 0 ? (
                  <span className="text-[var(--nx-danger)]">
                    {((templateInfo.rugRate ?? 0) * 100).toFixed(0)}% ({templateInfo.ruggedClones} rugged)
                  </span>
                ) : (
                  <span className="text-[var(--nx-success)]">0%</span>
                )}
              </Row>
              {templateInfo.topClone && (
                <Row label="Top Clone">
                  <a
                    href={`https://gmgn.ai/eth/token/${templateInfo.topClone.address}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--nx-accent)] hover:underline"
                  >
                    {templateInfo.topClone.symbol
                      ? `${templateInfo.topClone.name || templateInfo.topClone.symbol} ($${templateInfo.topClone.symbol})`
                      : shortAddr(templateInfo.topClone.address)}
                  </a>
                  {(templateInfo.topClone.peakMcap > 0 || templateInfo.topClone.currentMcap > 0) && (
                    <span className="text-[var(--nx-text-muted)] ml-1">
                      {templateInfo.topClone.peakMcap > 0 && `ATH: ${fmt$(templateInfo.topClone.peakMcap)}`}
                      {templateInfo.topClone.peakMcap > 0 && templateInfo.topClone.currentMcap > 0 && " → "}
                      {templateInfo.topClone.currentMcap > 0 && `Now: ${fmt$(templateInfo.topClone.currentMcap)}`}
                    </span>
                  )}
                </Row>
              )}
            </>
          )}
        </Section>
      )}

      {/* Chart Pattern Matches */}
      {chartMatches && chartMatches.topMatches && chartMatches.topMatches.length > 0 && (
        <Section title="Chart Pattern Match">
          <Row label="Similar Patterns">{chartMatches.totalMatches} tokens matched</Row>
          {chartMatches.outcomes && chartMatches.outcomes.total > 0 && (
            <>
              <div className="flex flex-wrap gap-2 text-xs">
                {chartMatches.outcomes.big_winners > 0 && (
                  <span className="px-2 py-0.5 rounded bg-[var(--nx-success-dim)] text-[var(--nx-success)]">
                    {chartMatches.outcomes.big_winners} big winner{chartMatches.outcomes.big_winners > 1 ? "s" : ""}
                  </span>
                )}
                {chartMatches.outcomes.winners > 0 && (
                  <span className="px-2 py-0.5 rounded bg-[var(--nx-success-dim)] text-[var(--nx-success)]">
                    {chartMatches.outcomes.winners} winner{chartMatches.outcomes.winners > 1 ? "s" : ""}
                  </span>
                )}
                {chartMatches.outcomes.flat > 0 && (
                  <span className="px-2 py-0.5 rounded bg-[var(--nx-border-subtle)] text-[var(--nx-text-muted)]">
                    {chartMatches.outcomes.flat} flat
                  </span>
                )}
                {chartMatches.outcomes.losers > 0 && (
                  <span className="px-2 py-0.5 rounded bg-[var(--nx-danger-dim)] text-[var(--nx-danger)]">
                    {chartMatches.outcomes.losers} loser{chartMatches.outcomes.losers > 1 ? "s" : ""}
                  </span>
                )}
                {chartMatches.outcomes.rugged > 0 && (
                  <span className="px-2 py-0.5 rounded bg-[var(--nx-danger-dim)] text-[var(--nx-danger)]">
                    {chartMatches.outcomes.rugged} rugged
                  </span>
                )}
              </div>
              <Row label="Win Rate">
                <span className={chartMatches.outcomes.win_rate >= 0.5 ? "text-[var(--nx-success)]" : "text-[var(--nx-danger)]"}>
                  {(chartMatches.outcomes.win_rate * 100).toFixed(0)}%
                </span>
                {chartMatches.outcomes.median_return_24h != null && (
                  <span className="text-[var(--nx-text-muted)] ml-2">
                    Median 24h: {chartMatches.outcomes.median_return_24h > 0 ? "+" : ""}
                    {(chartMatches.outcomes.median_return_24h * 100).toFixed(0)}%
                  </span>
                )}
              </Row>
            </>
          )}
          <div className="pt-1 space-y-1">
            {chartMatches.topMatches.map((m, i) => (
              <div key={i} className="flex items-center justify-between text-xs">
                <a
                  href={`https://gmgn.ai/eth/token/${m.address}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--nx-accent)] hover:underline truncate"
                >
                  {m.symbol ? `${m.name || m.symbol} ($${m.symbol})` : shortAddr(m.address)}
                </a>
                <span className="text-[var(--nx-text-muted)] shrink-0 ml-2">
                  {(m.similarity * 100).toFixed(0)}% match
                </span>
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* Wallet Intelligence */}
      {walletIntel && (
        <Section title="Wallet Intelligence">
          <div className="space-y-3">
            {/* Overview */}
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
              <span>
                <span className="text-[var(--nx-text-muted)]">Tracked:</span>{" "}
                <span className="text-[var(--nx-text-primary)]">{walletIntel.totalSwaps} swaps</span>
                <span className="text-[var(--nx-text-muted)]"> from </span>
                <span className="text-[var(--nx-text-primary)]">{walletIntel.totalWallets} wallets</span>
                {walletIntel.coveragePct != null && (
                  <span className={walletIntel.coveragePct >= 95 ? "text-[var(--nx-success)] ml-1" : "text-[var(--nx-text-muted)] ml-1"}>
                    ({walletIntel.coveragePct >= 95 ? "realtime" : `${walletIntel.coveragePct}% indexed`})
                  </span>
                )}
              </span>
              <span>
                <span className="text-[var(--nx-success)]">Buy: {fmt$(walletIntel.totalBuyVol)}</span>
                <span className="text-[var(--nx-text-muted)]"> | </span>
                <span className="text-[var(--nx-danger)]">Sell: {fmt$(walletIntel.totalSellVol)}</span>
              </span>
            </div>

            {/* Attribution */}
            <div className="space-y-1">
              {walletIntel.attribution.filter(a => a.wallets > 0).map((a, i) => {
                const pct = walletIntel.totalBuyVol > 0 ? ((a.buyVol / walletIntel.totalBuyVol) * 100).toFixed(0) : "0"
                return (
                  <div key={i} className="flex items-center justify-between text-xs">
                    <span className="text-[var(--nx-text-secondary)]">{CLASS_LABELS[a.class] || a.class}</span>
                    <span className="text-[var(--nx-text-muted)]">{a.wallets} wallets ({pct}% of buys)</span>
                  </div>
                )
              })}
            </div>

            {/* Wallet Classifications */}
            {walletIntel.classifications && walletIntel.classifications.totalTaggedBuyers > 0 && (
              <div className="pt-1">
                <p className="text-xs font-bold text-[var(--nx-text-primary)] mb-1">Buyer Classifications</p>
                <div className="flex flex-wrap gap-2">
                  {walletIntel.classifications.smartMoney > 0 && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[var(--nx-success)]/15 text-[var(--nx-success)]">
                      Smart Money: {walletIntel.classifications.smartMoney}
                    </span>
                  )}
                  {walletIntel.classifications.whales > 0 && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[var(--nx-accent)]/15 text-[var(--nx-accent)]">
                      Whales: {walletIntel.classifications.whales}
                    </span>
                  )}
                  {walletIntel.classifications.insiders > 0 && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[var(--nx-warning)]/15 text-[var(--nx-warning)]">
                      Insiders: {walletIntel.classifications.insiders}
                    </span>
                  )}
                  {walletIntel.classifications.strategicSnipers > 0 && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[#8b5cf6]/15 text-[#8b5cf6]">
                      Strategic Snipers: {walletIntel.classifications.strategicSnipers}
                    </span>
                  )}
                  {walletIntel.classifications.snipeBots > 0 && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[#f59e0b]/15 text-[#f59e0b]">
                      Snipe Bots: {walletIntel.classifications.snipeBots}
                    </span>
                  )}
                  {walletIntel.classifications.degens > 0 && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[var(--nx-danger)]/15 text-[var(--nx-danger)]">
                      Degens: {walletIntel.classifications.degens}
                    </span>
                  )}
                  {walletIntel.classifications.scammerAdjacent > 0 && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[#ef4444]/15 text-[#ef4444]">
                      Scammer Adjacent: {walletIntel.classifications.scammerAdjacent}
                    </span>
                  )}
                </div>
                {walletIntel.classifications.avgInsiderScore != null && (
                  <p className="text-[10px] text-[var(--nx-text-muted)] mt-1">
                    Avg insider score: {walletIntel.classifications.avgInsiderScore}/100
                  </p>
                )}
              </div>
            )}

            {/* Trading Bots */}
            {walletIntel.tradingBots.length > 0 && (
              <div className="pt-1">
                <p className="text-xs font-bold text-[var(--nx-text-primary)] mb-1">Top Bots</p>
                {walletIntel.tradingBots.map((b, i) => (
                  <div key={i} className="flex items-center justify-between text-xs">
                    <a
                      href={`https://etherscan.io/address/${b.address}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--nx-accent)] hover:underline truncate"
                    >
                      {b.label}
                    </a>
                    <span className="text-[var(--nx-text-muted)] shrink-0 ml-2">
                      {b.swaps} swaps {b.buyVol > 0 && `(${fmt$(b.buyVol)})`}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* PnL */}
            {walletIntel.pnl.totalSells > 0 && (
              <div className="pt-1">
                <p className="text-xs font-bold text-[var(--nx-text-primary)] mb-1">PnL Tracker</p>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-1 text-xs">
                  <Row label="Sells">
                    {walletIntel.pnl.totalSells} ({walletIntel.pnl.profitable} profit / {walletIntel.pnl.unprofitable} loss)
                  </Row>
                  <Row label="Win Rate">
                    {walletIntel.pnl.totalSells > 0
                      ? ((walletIntel.pnl.profitable / walletIntel.pnl.totalSells) * 100).toFixed(0)
                      : 0}%
                  </Row>
                  <Row label="Net PnL">
                    <span className={walletIntel.pnl.totalPnl >= 0 ? "text-[var(--nx-success)]" : "text-[var(--nx-danger)]"}>
                      {fmt$(walletIntel.pnl.totalPnl)}
                    </span>
                  </Row>
                  <Row label="Best Trade">
                    <span className="text-[var(--nx-success)]">+{fmt$(walletIntel.pnl.maxProfit)}</span>
                  </Row>
                  <Row label="Worst Trade">
                    <span className="text-[var(--nx-danger)]">{fmt$(walletIntel.pnl.maxLoss)}</span>
                  </Row>
                </div>
              </div>
            )}

            {/* Freshness */}
            {walletIntel.freshness.total > 0 && (
              <div className="pt-1">
                <p className="text-xs font-bold text-[var(--nx-text-primary)] mb-1">Buyer Freshness</p>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-1 text-xs">
                  <Row label="Avg Freshness">{walletIntel.freshness.avgFreshness}/100</Row>
                  <Row label="Avg Nonce">{walletIntel.freshness.avgNonce}</Row>
                  {walletIntel.freshness.veryFresh > 0 && (
                    <Row label="Fresh Wallets">
                      <span className={
                        walletIntel.freshness.total > 0 && (walletIntel.freshness.veryFresh / walletIntel.freshness.total) > 0.3
                          ? "text-[var(--nx-warning)]"
                          : "text-[var(--nx-text-primary)]"
                      }>
                        {walletIntel.freshness.veryFresh} ({walletIntel.freshness.total > 0
                          ? ((walletIntel.freshness.veryFresh / walletIntel.freshness.total) * 100).toFixed(0) : 0}%)
                      </span>
                    </Row>
                  )}
                </div>
              </div>
            )}
          </div>
        </Section>
      )}

      {/* Deployer History */}
      {deployerHistory && deployerHistory.priorTokens && deployerHistory.priorTokens.length > 0 && (
        <Section title="Deployer History">
          <div className="space-y-2">
            <Row label="Deployer">
              <code className="text-xs break-all">{deployerHistory.deployer}</code>
            </Row>
            <Row label="Total Tokens">
              {deployerHistory.totalTokens}
              {deployerHistory.ruggedTokens > 0 && (
                <span className="text-[var(--nx-danger)] ml-1">({deployerHistory.ruggedTokens} rugged)</span>
              )}
              {deployerHistory.isKnownScammer && (
                <span className="text-[var(--nx-danger)] font-bold ml-1">KNOWN SCAMMER</span>
              )}
            </Row>
            <div className="pt-1 space-y-1.5">
              {deployerHistory.priorTokens.map((t, i) => (
                <div key={i} className="text-xs">
                  <a
                    href={`https://gmgn.ai/eth/token/${t.address}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--nx-accent)] hover:underline"
                  >
                    {t.symbol ? `${t.name || t.symbol} ($${t.symbol})` : shortAddr(t.address)}
                  </a>
                  {(t.peakMcap > 0 || t.currentMcap > 0) && (
                    <span className="text-[var(--nx-text-muted)] ml-2">
                      {t.peakMcap > 0 && `ATH: ${fmt$(t.peakMcap)}`}
                      {t.peakMcap > 0 && t.currentMcap > 0 && " → "}
                      {t.currentMcap > 0 && `Now: ${fmt$(t.currentMcap)}`}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </Section>
      )}

      {/* Links */}
      <div className="flex flex-wrap gap-3 px-1 text-xs font-mono">
        <a href={`https://gmgn.ai/eth/token/${data.address}`} target="_blank" rel="noopener noreferrer"
          className="text-[var(--nx-accent)] hover:underline">GMGN</a>
        <a href={`https://dexscreener.com/ethereum/${data.address}`} target="_blank" rel="noopener noreferrer"
          className="text-[var(--nx-accent)] hover:underline">DexScreener</a>
        <a href={`https://etherscan.io/token/${data.address}`} target="_blank" rel="noopener noreferrer"
          className="text-[var(--nx-accent)] hover:underline">Etherscan</a>
      </div>
    </div>
  )
}
