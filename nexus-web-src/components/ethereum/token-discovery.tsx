"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import {
  TrendingUp, Rocket, AlertTriangle, Bug, Search, RefreshCw,
  ArrowUpRight, ArrowDownRight, ExternalLink, ChevronRight, Flame,
  Shield, ShieldAlert, Lock, Unlock, Clock, Globe, Twitter, Zap, Eye,
  Sun, Moon,
} from "lucide-react"

const API = "/indexer/api/v1"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Socials {
  websites?: string[]; twitter?: string | null
  telegram?: string | null; discord?: string | null
}

interface FamilyStats {
  total: number; rugged: number; live: number
  topATH: number; bestLiveToken: string | null
}

interface TrendingToken {
  address: string; symbol: string | null; name: string | null
  lastPriceUsd: number; volume: number; swapCount: number
  riskScore: number; isRugged: boolean; isHoneypot: boolean
  lpStatus: string | null; dexType: string | null; liquidityUsd: number
  totalSupply: string | null; decimals: number; poolCount: number
  socials: Socials | null
}

interface NewLaunch {
  address: string; symbol: string | null; name: string | null
  lastPriceUsd: number; totalSupply: string | null; decimals: number
  poolCount: number; firstSeenBlock: number | null
  riskScore: number; isRugged: boolean; isHoneypot: boolean
  buyTax: number | null; sellTax: number | null
  lpStatus: string | null; dexType: string | null; liquidityUsd: number
  pairSymbol: string | null; deployer: string | null
  socials: Socials | null; family: FamilyStats | null
}

interface TopGainer {
  address: string; symbol: string | null; name: string | null
  lastPriceUsd: number; priceChange: number; volume: number
  riskScore: number; isRugged: boolean; isHoneypot: boolean
  lpStatus: string | null; dexType: string | null; liquidityUsd: number
}

interface RecentRug {
  address: string; symbol: string | null; name: string | null
  deployer: string | null; peakLiquidityUsd: number
  rugDetectedAt: string | null; riskScore: number; lpStatus: string | null
  socials: Socials | null
}

interface Honeypot {
  address: string; symbol: string | null; name: string | null
  deployer: string | null
  honeypotReason: string | null; buyTax: number | null; sellTax: number | null
  riskScore: number; honeypotTestedAt: string | null
}

interface TrackedBuy {
  address: string
  symbol: string | null
  name: string | null
  lastPriceUsd: number
  totalSupply: string | null
  decimals: number
  poolCount: number
  riskScore: number
  isRugged: boolean
  isHoneypot: boolean
  lpStatus: string | null
  dexType: string | null
  liquidityUsd: number
  socials: Socials | null
  alertedAt: string | null
  source: string | null
  priceChange: number | null
  volume: number
  swapCount: number
}

interface DiscoveryData {
  trending: TrendingToken[]
  newLaunches: NewLaunch[]
  topGainers: TopGainer[]
  recentRugs: RecentRug[]
  honeypots: Honeypot[]
}

interface Gainer5m {
  address: string; symbol: string | null; name: string | null
  lastPriceUsd: number; priceChange: number; volume: number
  riskScore: number
}

interface SearchResult {
  address: string; symbol: string; name: string
  decimals?: number; lastPriceUsd?: number
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmtUsd(n: number): string {
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B"
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M"
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(2) + "K"
  if (n >= 0.01) return "$" + n.toFixed(2)
  if (n > 0) return "$" + n.toFixed(6)
  return "$0"
}

function fmtPct(n: number): string {
  const sign = n >= 0 ? "+" : ""
  const abs = Math.abs(n)
  if (abs >= 1e6) return sign + (n / 1e6).toFixed(1) + "M%"
  if (abs >= 1e3) return sign + (n / 1e3).toFixed(1) + "K%"
  if (abs >= 100) return sign + Math.round(n) + "%"
  return sign + n.toFixed(1) + "%"
}

function truncAddr(a: string): string {
  if (!a || a.length < 10) return a || ""
  return a.slice(0, 6) + "\u2026" + a.slice(-4)
}

function timeAgo(dateStr: string | null): string {
  if (!dateStr) return "?"
  const ms = Date.now() - new Date(dateStr).getTime()
  const min = Math.floor(ms / 60000)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  return `${Math.floor(hr / 24)}d ago`
}

function mcap(price: number, supply: string | null, decimals: number): number {
  if (!supply || !price) return 0
  const s = Number(supply) / (10 ** decimals)
  return s * price
}

async function api<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API}${path}`)
    if (!res.ok) return null
    const json = await res.json()
    return json.data ?? json
  } catch { return null }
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
// Badge Components
// ---------------------------------------------------------------------------

function RiskBadge({ score }: { score: number }) {
  if (score < 30) return null
  const color = score >= 70
    ? "text-[var(--nx-danger)] bg-[var(--nx-danger-dim)]"
    : score >= 50
    ? "text-[var(--nx-warning)] bg-[var(--nx-warning-dim)]"
    : "text-[var(--nx-warning)] bg-[var(--nx-warning-dim)]"
  return <span className={`nx-badge ${color}`}>{score}</span>
}

function LpBadge({ status }: { status: string | null }) {
  if (!status) return null
  const map: Record<string, { label: string; color: string }> = {
    burned: { label: "BURNED", color: "text-[var(--nx-success)] bg-[var(--nx-success-dim)]" },
    locked: { label: "LOCKED", color: "text-[var(--nx-info)] bg-[var(--nx-info-dim)]" },
    unlocked: { label: "UNLOCKED", color: "text-[var(--nx-warning)] bg-[var(--nx-warning-dim)]" },
    drained: { label: "DRAINED", color: "text-[var(--nx-danger)] bg-[var(--nx-danger-dim)]" },
  }
  const cfg = map[status]
  if (!cfg) return null
  return <span className={`nx-badge ${cfg.color}`}>{cfg.label}</span>
}

function RugBadge() {
  return <span className="nx-badge text-[var(--nx-danger)] bg-[var(--nx-danger-dim)]">RUG</span>
}

function HpBadge() {
  return <span className="nx-badge text-[var(--nx-warning)] bg-[var(--nx-warning-dim)]">HP</span>
}

function DexBadge({ dexType }: { dexType: string | null }) {
  if (!dexType) return null
  const color = dexType === "v4"
    ? "text-[var(--nx-dex-v4)] bg-[var(--nx-dex-v4)]/10"
    : dexType === "v3"
    ? "text-[var(--nx-dex-v3)] bg-[var(--nx-accent-subtle)]"
    : "text-[var(--nx-text-muted)] bg-[var(--nx-border-subtle)]"
  return <span className={`nx-badge ${color}`}>{dexType.toUpperCase()}</span>
}

function SocialIcons({ socials }: { socials: Socials | null }) {
  if (!socials) return null
  const has = socials.twitter || socials.telegram || (socials.websites && socials.websites.length > 0)
  if (!has) return null
  return (
    <span className="inline-flex items-center gap-1">
      {socials.websites && socials.websites[0] && (
        <a href={socials.websites[0]} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
          className="text-[var(--nx-text-muted)] hover:text-[var(--nx-accent)] nx-transition"><Globe className="w-3 h-3" /></a>
      )}
      {socials.twitter && (
        <a href={socials.twitter} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
          className="text-[var(--nx-text-muted)] hover:text-[var(--nx-info)] nx-transition"><Twitter className="w-3 h-3" /></a>
      )}
      {socials.telegram && (
        <a href={socials.telegram} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
          className="text-[var(--nx-text-muted)] hover:text-[var(--nx-info)] nx-transition">
          <svg className="w-3 h-3" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.37 0 0 5.37 0 12s5.37 12 12 12 12-5.37 12-12S18.63 0 12 0zm5.94 8.2l-1.83 8.64c-.14.62-.5.77-.99.48l-2.78-2.05-1.34 1.29c-.15.15-.27.27-.56.27l.2-2.83 5.16-4.66c.22-.2-.05-.31-.35-.12l-6.38 4.01-2.74-.85c-.6-.19-.61-.6.12-.89l10.71-4.13c.5-.18.93.12.78.84z"/></svg>
        </a>
      )}
    </span>
  )
}

function FamilyBadge({ family, onBestClick }: { family: FamilyStats | null; onBestClick?: (addr: string) => void }) {
  if (!family) return <span className="text-[var(--nx-text-muted)] text-[10px]">-</span>
  const live = family.live
  const rugged = family.rugged
  const color = rugged > live ? "text-[var(--nx-danger)]" : rugged > 0 ? "text-[var(--nx-warning)]" : "text-[var(--nx-success)]"
  return (
    <span className="inline-flex items-center gap-1">
      <span className={`text-[10px] font-mono ${color}`}>{rugged}R/{live}L</span>
      {family.topATH > 0 && <span className="text-[10px] font-mono text-[var(--nx-text-muted)]">ATH {fmtUsd(family.topATH)}</span>}
      {family.bestLiveToken && onBestClick && (
        <button onClick={e => { e.stopPropagation(); onBestClick(family.bestLiveToken!) }}
          className="text-[10px] text-[var(--nx-accent)] hover:text-[var(--nx-text-primary)] nx-transition">top</button>
      )}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Section Components
// ---------------------------------------------------------------------------

function SectionHeader({ icon, title, count }: { icon: React.ReactNode; title: string; count?: number }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      {icon}
      <h2 className="nx-heading text-xs font-semibold text-[var(--nx-text-secondary)] uppercase tracking-wider">{title}</h2>
      {count !== undefined && <span className="text-[10px] font-mono text-[var(--nx-text-muted)]">({count})</span>}
    </div>
  )
}

// --- Trending Cards (horizontal scroll) ---
function TrendingSection({ tokens, onSelect }: { tokens: TrendingToken[]; onSelect: (addr: string) => void }) {
  if (tokens.length === 0) return null
  return (
    <div className="mb-6">
      <SectionHeader icon={<Flame className="w-4 h-4 text-[var(--nx-warning)]" />} title="Trending (24h Volume)" count={tokens.length} />
      <div className="flex gap-3 overflow-x-auto pb-2 nx-scrollbar">
        {tokens.map((t) => {
          const mc = mcap(t.lastPriceUsd, t.totalSupply, t.decimals)
          return (
            <button
              key={t.address}
              onClick={() => onSelect(t.address)}
              className="flex-shrink-0 w-[160px] nx-panel rounded-lg p-3 hover:bg-[var(--nx-bg-panel-hover)] nx-transition text-left group"
            >
              <div className="flex items-center gap-1.5 mb-2">
                <span className="font-mono text-sm font-bold text-[var(--nx-text-primary)] truncate">{t.symbol || "???"}</span>
                <DexBadge dexType={t.dexType} />
                <SocialIcons socials={t.socials} />
              </div>
              <div className="text-xs text-[var(--nx-text-secondary)] truncate mb-2">{t.name || truncAddr(t.address)}</div>
              <div className="font-mono text-sm text-[var(--nx-text-primary)] mb-1">{fmtUsd(t.lastPriceUsd)}</div>
              <div className="flex items-center gap-1 text-xs text-[var(--nx-text-muted)] mb-2">
                <span>Vol {fmtUsd(t.volume)}</span>
              </div>
              {mc > 0 && <div className="text-[10px] text-[var(--nx-text-muted)] font-mono mb-1">MCap {fmtUsd(mc)}</div>}
              <div className="flex items-center gap-1 flex-wrap mt-1">
                {t.isRugged && <RugBadge />}
                {t.isHoneypot && <HpBadge />}
                <RiskBadge score={t.riskScore} />
                <LpBadge status={t.lpStatus} />
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

// --- Top Gainers (horizontal scroll) ---
function GainersSection({ tokens, onSelect }: { tokens: TopGainer[]; onSelect: (addr: string) => void }) {
  if (tokens.length === 0) return null
  return (
    <div className="mb-6">
      <SectionHeader icon={<TrendingUp className="w-4 h-4 text-[var(--nx-success)]" />} title="Top Gainers (24h)" count={tokens.length} />
      <div className="flex gap-3 overflow-x-auto pb-2 nx-scrollbar">
        {tokens.map((t) => (
          <button
            key={t.address}
            onClick={() => onSelect(t.address)}
            className="flex-shrink-0 w-[150px] nx-panel rounded-lg p-3 hover:bg-[var(--nx-bg-panel-hover)] nx-transition text-left"
          >
            <div className="flex items-center gap-1.5 mb-1">
              <span className="font-mono text-sm font-bold text-[var(--nx-text-primary)] truncate">{t.symbol || "???"}</span>
              <DexBadge dexType={t.dexType} />
            </div>
            <div className="font-mono text-lg font-bold text-[var(--nx-success)] mb-1">{fmtPct(t.priceChange)}</div>
            <div className="font-mono text-xs text-[var(--nx-text-primary)] mb-1">{fmtUsd(t.lastPriceUsd)}</div>
            <div className="text-[10px] text-[var(--nx-text-muted)]">Vol {fmtUsd(t.volume)}</div>
            <div className="flex items-center gap-1 flex-wrap mt-1">
              <RiskBadge score={t.riskScore} />
              <LpBadge status={t.lpStatus} />
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}

// --- Tracked Buys (horizontal scroll, enriched from indexer, fast-polling) ---
function TrackedBuysSection({ tokens, newEntries, onSelect }: {
  tokens: TrackedBuy[]; newEntries: Set<string>; onSelect: (addr: string) => void
}) {
  if (tokens.length === 0) return null
  return (
    <div className="mb-6">
      <div className="flex items-center gap-2 mb-3">
        <Eye className="w-4 h-4 text-[var(--nx-accent)]" />
        <h2 className="nx-heading text-xs font-semibold text-[var(--nx-text-secondary)] uppercase tracking-wider">Tracked Buys</h2>
        <span className="text-[10px] font-mono text-[var(--nx-text-muted)]">({tokens.length})</span>
        <span className="flex items-center gap-1 ml-1">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--nx-accent)] opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-[var(--nx-accent)]" />
          </span>
          <span className="text-[10px] font-mono text-[var(--nx-accent)] font-bold">LIVE</span>
        </span>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2 nx-scrollbar">
        {tokens.map((t) => {
          const mc = mcap(t.lastPriceUsd, t.totalSupply, t.decimals)
          return (
            <button
              key={t.address}
              onClick={() => onSelect(t.address)}
              className={`flex-shrink-0 w-[160px] nx-panel rounded-lg p-3 hover:bg-[var(--nx-bg-panel-hover)] nx-transition text-left group ${
                newEntries.has(t.address) ? "nx-animate-entry-glow" : ""
              }`}
            >
              <div className="flex items-center gap-1.5 mb-2">
                <span className="font-mono text-sm font-bold text-[var(--nx-text-primary)] truncate">{t.symbol || "???"}</span>
                <DexBadge dexType={t.dexType} />
                <SocialIcons socials={t.socials} />
              </div>
              <div className="text-xs text-[var(--nx-text-secondary)] truncate mb-2">{t.name || truncAddr(t.address)}</div>
              {t.priceChange != null && (
                <div className={`flex items-center gap-0.5 font-mono text-sm font-bold mb-1 ${t.priceChange >= 0 ? "text-[var(--nx-success)]" : "text-[var(--nx-danger)]"}`}>
                  {t.priceChange >= 0 ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                  {fmtPct(t.priceChange)}
                </div>
              )}
              <div className="font-mono text-sm text-[var(--nx-text-primary)] mb-1">{fmtUsd(t.lastPriceUsd)}</div>
              {mc > 0 && <div className="text-[10px] text-[var(--nx-text-muted)] font-mono mb-1">MCap {fmtUsd(mc)}</div>}
              <div className="flex items-center gap-1 text-xs text-[var(--nx-text-muted)] mb-1">
                <span>Vol {fmtUsd(t.volume)}</span>
              </div>
              <div className="flex items-center gap-1 flex-wrap mt-1">
                <RiskBadge score={t.riskScore} />
                <LpBadge status={t.lpStatus} />
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

// --- Top Gainers 5min (streaming) ---
function Gainers5mSection({ tokens, newEntries, onSelect }: {
  tokens: Gainer5m[]; newEntries: Set<string>; onSelect: (addr: string) => void
}) {
  if (tokens.length === 0) return null
  return (
    <div className="mb-6">
      <div className="flex items-center gap-2 mb-3">
        <Zap className="w-4 h-4 text-[var(--nx-accent)]" />
        <h2 className="nx-heading text-xs font-semibold text-[var(--nx-text-secondary)] uppercase tracking-wider">Top Gainers (5min)</h2>
        <span className="text-[10px] font-mono text-[var(--nx-text-muted)]">({tokens.length})</span>
        <span className="flex items-center gap-1 ml-1">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--nx-success)] opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-[var(--nx-success)]" />
          </span>
          <span className="text-[10px] font-mono text-[var(--nx-success)] font-bold">LIVE</span>
        </span>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2 nx-scrollbar">
        {tokens.map((t) => (
          <button
            key={t.address}
            onClick={() => onSelect(t.address)}
            className={`flex-shrink-0 w-[150px] nx-panel rounded-lg p-3 hover:bg-[var(--nx-bg-panel-hover)] nx-transition text-left ${
              newEntries.has(t.address) ? "nx-animate-entry-glow" : ""
            }`}
          >
            <div className="flex items-center gap-1.5 mb-1">
              <span className="font-mono text-sm font-bold text-[var(--nx-text-primary)] truncate">{t.symbol || "???"}</span>
            </div>
            <div className="flex items-center gap-1 font-mono text-lg font-bold text-[var(--nx-success)] mb-1">
              <ArrowUpRight className="w-3.5 h-3.5" />
              {fmtPct(t.priceChange)}
            </div>
            <div className="font-mono text-xs text-[var(--nx-text-primary)] mb-1">{fmtUsd(t.lastPriceUsd)}</div>
            <div className="text-[10px] text-[var(--nx-text-muted)]">5m Vol {fmtUsd(t.volume)}</div>
            <div className="flex items-center gap-1 flex-wrap mt-1">
              <RiskBadge score={t.riskScore} />
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}

// --- New Launches Table ---
function NewLaunchesSection({ tokens, onSelect }: { tokens: NewLaunch[]; onSelect: (addr: string) => void }) {
  if (tokens.length === 0) return null
  return (
    <div className="mb-6">
      <SectionHeader icon={<Rocket className="w-4 h-4 text-[var(--nx-accent)]" />} title="New Launches" count={tokens.length} />
      <div className="nx-panel rounded-lg overflow-hidden">
        <div className="overflow-x-auto nx-scrollbar">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[var(--nx-border-hairline)] text-[var(--nx-text-muted)] font-mono">
                <th className="text-left p-2 pl-3">Token</th>
                <th className="text-right p-2">MCap</th>
                <th className="text-center p-2">Pair</th>
                <th className="text-right p-2">Liquidity</th>
                <th className="text-center p-2">Family</th>
                <th className="text-center p-2">Risk</th>
                <th className="text-center p-2">LP</th>
                <th className="text-center p-2">Links</th>
              </tr>
            </thead>
            <tbody>
              {tokens.map((t) => {
                const mc = mcap(t.lastPriceUsd, t.totalSupply, t.decimals)
                return (
                  <tr
                    key={t.address}
                    onClick={() => onSelect(t.address)}
                    className="border-b border-[var(--nx-border-subtle)] hover:bg-[var(--nx-bg-panel-hover)] cursor-pointer nx-transition"
                  >
                    <td className="p-2 pl-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-[var(--nx-text-primary)]">{t.symbol || "???"}</span>
                        <DexBadge dexType={t.dexType} />
                        {t.isRugged && <RugBadge />}
                        {t.isHoneypot && <HpBadge />}
                      </div>
                      <div className="text-[10px] text-[var(--nx-text-muted)] truncate max-w-[140px]">{t.name}</div>
                    </td>
                    <td className="text-right p-2 font-mono text-[var(--nx-text-secondary)]">{mc > 0 ? fmtUsd(mc) : "-"}</td>
                    <td className="text-center p-2">
                      <span className="font-mono text-[11px] text-[var(--nx-text-secondary)]">{t.pairSymbol || "-"}</span>
                    </td>
                    <td className="text-right p-2 font-mono text-[var(--nx-text-secondary)]">{t.liquidityUsd > 0 ? fmtUsd(t.liquidityUsd) : "-"}</td>
                    <td className="text-center p-2">
                      <FamilyBadge family={t.family} onBestClick={onSelect} />
                    </td>
                    <td className="text-center p-2"><RiskBadge score={t.riskScore} /></td>
                    <td className="text-center p-2"><LpBadge status={t.lpStatus} /></td>
                    <td className="text-center p-2">
                      <SocialIcons socials={t.socials} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// --- Recent Rugs ---
function RecentRugsSection({ tokens, onSelect }: { tokens: RecentRug[]; onSelect: (addr: string) => void }) {
  if (tokens.length === 0) return null
  return (
    <div>
      <SectionHeader icon={<AlertTriangle className="w-4 h-4 text-[var(--nx-danger)]" />} title="Recent Rugs" count={tokens.length} />
      <div className="space-y-1.5">
        {tokens.map((t) => (
          <button
            key={t.address}
            onClick={() => onSelect(t.address)}
            className="w-full nx-panel rounded-lg p-2.5 hover:bg-[var(--nx-bg-panel-hover)] nx-transition text-left flex items-center gap-3"
          >
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-xs font-bold text-[var(--nx-text-primary)]">{t.symbol || truncAddr(t.address)}</span>
                <RugBadge />
                <LpBadge status={t.lpStatus} />
                <SocialIcons socials={t.socials} />
              </div>
              <div className="text-[10px] text-[var(--nx-text-muted)] font-mono mt-0.5">
                Deployer: {t.deployer ? truncAddr(t.deployer) : "?"}
              </div>
            </div>
            <div className="text-right flex-shrink-0">
              <div className="text-xs font-mono text-[var(--nx-danger)]">Peak {fmtUsd(t.peakLiquidityUsd)}</div>
              <div className="text-[10px] text-[var(--nx-text-muted)]">{timeAgo(t.rugDetectedAt)}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}

// --- Honeypots ---
function HoneypotsSection({ tokens, onSelect }: { tokens: Honeypot[]; onSelect: (addr: string) => void }) {
  if (tokens.length === 0) return null

  const reasonLabel: Record<string, string> = {
    sell_failed: "Sell Failed",
    buy_failed: "Buy Failed",
    high_sell_tax: "High Sell Tax",
    high_buy_tax: "High Buy Tax",
    bytecode_family: "Known Family",
  }

  return (
    <div>
      <SectionHeader icon={<Bug className="w-4 h-4 text-[var(--nx-warning)]" />} title="Honeypots Detected" count={tokens.length} />
      <div className="space-y-1.5">
        {tokens.map((t) => (
          <button
            key={t.address}
            onClick={() => onSelect(t.address)}
            className="w-full nx-panel rounded-lg p-2.5 hover:bg-[var(--nx-bg-panel-hover)] nx-transition text-left flex items-center gap-3"
          >
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-xs font-bold text-[var(--nx-text-primary)]">{t.symbol || truncAddr(t.address)}</span>
                <HpBadge />
              </div>
              <div className="text-[10px] text-[var(--nx-text-muted)] mt-0.5">
                {t.honeypotReason ? reasonLabel[t.honeypotReason] || t.honeypotReason : "Unknown"}
                {t.deployer && <span className="ml-1 text-[var(--nx-text-faint)]">by {truncAddr(t.deployer)}</span>}
              </div>
            </div>
            <div className="text-right flex-shrink-0">
              <div className="text-xs font-mono">
                <span className="text-[var(--nx-text-muted)]">B:</span>
                <span className={t.buyTax != null && t.buyTax > 20 ? "text-[var(--nx-danger)]" : "text-[var(--nx-text-secondary)]"}> {t.buyTax != null ? t.buyTax + "%" : "?"}</span>
                <span className="text-[var(--nx-text-muted)] mx-1">/</span>
                <span className="text-[var(--nx-text-muted)]">S:</span>
                <span className={t.sellTax != null && t.sellTax > 20 ? "text-[var(--nx-danger)]" : "text-[var(--nx-text-secondary)]"}> {t.sellTax != null ? t.sellTax + "%" : "?"}</span>
              </div>
              <div className="text-[10px] text-[var(--nx-text-muted)]">{timeAgo(t.honeypotTestedAt)}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Search Results
// ---------------------------------------------------------------------------

function SearchResults({ results, onSelect }: { results: SearchResult[]; onSelect: (addr: string) => void }) {
  if (results.length === 0) {
    return <div className="text-center text-[var(--nx-text-muted)] text-sm py-8">No results found</div>
  }
  return (
    <div className="nx-panel rounded-lg overflow-hidden">
      {results.map((r) => (
        <button
          key={r.address}
          onClick={() => onSelect(r.address)}
          className="w-full flex items-center gap-3 p-3 hover:bg-[var(--nx-bg-panel-hover)] nx-transition text-left border-b border-[var(--nx-border-subtle)] last:border-0"
        >
          <div className="flex-1 min-w-0">
            <div className="font-mono text-sm font-bold text-[var(--nx-text-primary)]">{r.symbol}</div>
            <div className="text-xs text-[var(--nx-text-muted)] truncate">{r.name}</div>
          </div>
          <div className="text-xs font-mono text-[var(--nx-text-secondary)]">{truncAddr(r.address)}</div>
          {r.lastPriceUsd ? <div className="text-xs font-mono text-[var(--nx-text-primary)]">{fmtUsd(r.lastPriceUsd)}</div> : null}
          <ChevronRight className="w-3 h-3 text-[var(--nx-text-muted)]" />
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export default function TokenDiscovery() {
  const [data, setData] = useState<DiscoveryData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null)
  const [searching, setSearching] = useState(false)
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Tracked buys streaming state
  const [trackedBuys, setTrackedBuys] = useState<TrackedBuy[]>([])
  const [newEntriesTracked, setNewEntriesTracked] = useState<Set<string>>(new Set())
  const prevTrackedRef = useRef<Set<string>>(new Set())

  // 5min gainers streaming state
  const [gainers5m, setGainers5m] = useState<Gainer5m[]>([])
  const [newEntries5m, setNewEntries5m] = useState<Set<string>>(new Set())
  const prevAddrsRef = useRef<Set<string>>(new Set())

  const fetchData = useCallback(async () => {
    try {
      const result = await api<DiscoveryData>("/tokens/discovery")
      if (result) {
        setData(result)
        setError(false)
      }
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  // Initial load + auto-refresh
  useEffect(() => {
    fetchData()
    const iv = setInterval(fetchData, 30_000)
    return () => clearInterval(iv)
  }, [fetchData])

  // Tracked buys — independent 10s polling
  useEffect(() => {
    const fetchTracked = async () => {
      const result = await api<TrackedBuy[]>("/tokens/tracked-buys")
      if (result && Array.isArray(result)) {
        const incoming = new Set(result.map(t => t.address))
        const fresh = new Set<string>()
        for (const addr of incoming) {
          if (!prevTrackedRef.current.has(addr)) fresh.add(addr)
        }
        prevTrackedRef.current = incoming
        setTrackedBuys(result)
        if (fresh.size > 0) {
          setNewEntriesTracked(fresh)
          setTimeout(() => setNewEntriesTracked(new Set()), 1100)
        }
      }
    }
    fetchTracked()
    const iv = setInterval(fetchTracked, 10_000)
    return () => clearInterval(iv)
  }, [])

  // 5min gainers — independent 10s polling
  useEffect(() => {
    const fetch5m = async () => {
      const result = await api<Gainer5m[]>("/tokens/gainers5m")
      if (result && Array.isArray(result)) {
        // Detect new entries
        const incoming = new Set(result.map(t => t.address))
        const fresh = new Set<string>()
        for (const addr of incoming) {
          if (!prevAddrsRef.current.has(addr)) fresh.add(addr)
        }
        prevAddrsRef.current = incoming
        setGainers5m(result)
        if (fresh.size > 0) {
          setNewEntries5m(fresh)
          // Clear glow after animation completes
          setTimeout(() => setNewEntries5m(new Set()), 1100)
        }
      }
    }
    fetch5m()
    const iv = setInterval(fetch5m, 10_000)
    return () => clearInterval(iv)
  }, [])

  // Search
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults(null)
      return
    }
    if (searchTimeout.current) clearTimeout(searchTimeout.current)
    searchTimeout.current = setTimeout(async () => {
      setSearching(true)
      const q = searchQuery.trim()
      const res = await api<{ data: SearchResult[] } | SearchResult[]>(`/tokens?search=${encodeURIComponent(q)}&limit=10`)
      if (res) {
        const arr = Array.isArray(res) ? res : (res as any).data || res
        setSearchResults(Array.isArray(arr) ? arr : [])
      }
      setSearching(false)
    }, 300)
    return () => { if (searchTimeout.current) clearTimeout(searchTimeout.current) }
  }, [searchQuery])

  const selectToken = useCallback((addr: string) => {
    // Navigate to token detail — dashboard reads from /ethereum/token/0x...
    window.open(`/ethereum/token/${addr}`, '_blank')
  }, [])

  // Loading state
  if (loading && !data) {
    return (
      <div className="min-h-screen bg-[var(--nx-bg-base)] p-4 md:p-6">
        <div className="max-w-7xl mx-auto">
          <div className="flex items-center justify-between mb-6">
            <h1 className="nx-heading text-lg font-bold text-[var(--nx-text-primary)] flex items-center gap-2">
              <Search className="w-5 h-5 text-[var(--nx-accent)]" />
              NEXUS Token Explorer
            </h1>
          </div>
          <div className="space-y-6">
            {[1, 2, 3].map(i => (
              <div key={i} className="nx-panel rounded-xl p-4">
                <div className="animate-pulse">
                  <div className="h-3 bg-[var(--nx-border-subtle)] rounded w-1/4 mb-4" />
                  <div className="flex gap-3">
                    {[1, 2, 3, 4].map(j => (
                      <div key={j} className="h-28 w-40 bg-[var(--nx-border-subtle)] rounded-lg flex-shrink-0" />
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  // Error state
  if (error && !data) {
    return (
      <div className="min-h-screen bg-[var(--nx-bg-base)] flex items-center justify-center">
        <div className="nx-panel rounded-xl p-6 text-center">
          <p className="text-sm text-[var(--nx-text-secondary)] mb-3">Failed to load discovery data</p>
          <button
            onClick={() => { setLoading(true); setError(false); fetchData() }}
            className="flex items-center gap-1.5 text-[var(--nx-accent)] text-xs font-mono hover:text-[var(--nx-text-primary)] nx-transition mx-auto"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      </div>
    )
  }

  const showSearch = searchQuery.trim().length > 0

  return (
    <div className="min-h-screen bg-[var(--nx-bg-base)] text-[var(--nx-text-primary)]">
      {/* Header */}
      <div className="sticky top-0 z-20 nx-glass-nav">
        <div className="max-w-7xl mx-auto px-4 md:px-6 py-3 flex items-center gap-4">
          <a href="/ethereum/" className="nx-heading text-sm font-bold text-[var(--nx-text-primary)] flex items-center gap-2 flex-shrink-0 hover:text-[var(--nx-accent)] nx-transition">
            <Search className="w-4 h-4 text-[var(--nx-accent)]" />
            Token Explorer
          </a>
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--nx-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by name, symbol, or address..."
              className="w-full bg-[var(--nx-bg-panel-hover)] border border-[var(--nx-border-hairline)] rounded-lg pl-9 pr-3 py-2 text-xs font-mono text-[var(--nx-text-primary)] placeholder-[var(--nx-text-muted)] focus:outline-none focus:border-[var(--nx-border-accent)] nx-transition"
            />
            {searching && <RefreshCw className="absolute right-3 top-1/2 -translate-y-1/2 w-3 h-3 text-[var(--nx-text-muted)] animate-spin" />}
          </div>
          <ThemeToggle />
          <a
            href="/ethereum/"
            className="text-xs font-mono text-[var(--nx-text-muted)] hover:text-[var(--nx-accent)] nx-transition flex-shrink-0 flex items-center gap-1"
          >
            Dashboard <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-7xl mx-auto px-4 md:px-6 py-6">
        {showSearch && searchResults ? (
          <div>
            <div className="flex items-center gap-2 mb-4">
              <span className="text-xs text-[var(--nx-text-muted)] font-mono">Search results for &quot;{searchQuery}&quot;</span>
              <button onClick={() => setSearchQuery("")} className="text-[10px] text-[var(--nx-accent)] font-mono hover:text-[var(--nx-text-primary)]">Clear</button>
            </div>
            <SearchResults results={searchResults} onSelect={selectToken} />
          </div>
        ) : data ? (
          <>
            {/* Trending */}
            <TrendingSection tokens={data.trending} onSelect={selectToken} />

            {/* Tracked Buys (live-polling) */}
            {trackedBuys.length > 0 && (
              <TrackedBuysSection tokens={trackedBuys} newEntries={newEntriesTracked} onSelect={selectToken} />
            )}

            {/* Top Gainers 5min (streaming) */}
            <Gainers5mSection tokens={gainers5m} newEntries={newEntries5m} onSelect={selectToken} />

            {/* Top Gainers 24h */}
            <GainersSection tokens={data.topGainers} onSelect={selectToken} />

            {/* New Launches */}
            <NewLaunchesSection tokens={data.newLaunches} onSelect={selectToken} />

            {/* Bottom: Rugs + Honeypots side by side */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <RecentRugsSection tokens={data.recentRugs} onSelect={selectToken} />
              <HoneypotsSection tokens={data.honeypots} onSelect={selectToken} />
            </div>
          </>
        ) : null}
      </div>
    </div>
  )
}
