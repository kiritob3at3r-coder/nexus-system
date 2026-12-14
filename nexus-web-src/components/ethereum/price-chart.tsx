"use client"

import { useEffect, useRef, useMemo, useState, useCallback } from "react"
import {
  createChart,
  createTextWatermark,
  ColorType,
  CandlestickSeries,
  HistogramSeries,
  type IChartApi,
  type ISeriesApi,
  type CandlestickData,
  type HistogramData,
  type Time,
} from "lightweight-charts"

interface Candle {
  timestamp: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  txCount: number
}

export type ChartUpdateFn = (candle: { time: number; open: number; high: number; low: number; close: number; volume: number }) => void

interface PriceChartProps {
  data: Candle[]
  timeframe: string
  loading?: boolean
  onReady?: (update: ChartUpdateFn) => void
  onLoadMore?: (oldestTimestamp: string) => void
  loadingMore?: boolean
}

// Read --nx-* CSS variables from the theme root
function getThemeColors(): {
  bg: string; text: string; grid: string; crosshair: string; crosshairLabel: string
  candleUp: string; candleDown: string; volumeUp: string; volumeDown: string
  watermark: string; border: string
} {
  const root = document.getElementById("nx-eth-root")
  if (!root) {
    // Fallback to dark defaults
    return {
      bg: "#0b0e14", text: "#5d6675", grid: "rgba(255,255,255,0.04)",
      crosshair: "rgba(245,158,11,0.5)", crosshairLabel: "#161c27",
      candleUp: "#3fb950", candleDown: "#f85149",
      volumeUp: "rgba(63,185,80,0.3)", volumeDown: "rgba(248,81,73,0.3)",
      watermark: "rgba(245,158,11,0.06)", border: "rgba(255,255,255,0.06)",
    }
  }
  const s = getComputedStyle(root)
  const v = (prop: string) => s.getPropertyValue(prop).trim()
  return {
    bg: v("--nx-chart-bg") || "#0b0e14",
    text: v("--nx-chart-text") || "#5d6675",
    grid: v("--nx-chart-grid") || "rgba(255,255,255,0.04)",
    crosshair: v("--nx-chart-crosshair") || "rgba(245,158,11,0.5)",
    crosshairLabel: v("--nx-bg-panel") || "#161c27",
    candleUp: v("--nx-chart-candle-up") || "#3fb950",
    candleDown: v("--nx-chart-candle-down") || "#f85149",
    volumeUp: v("--nx-chart-volume-up") || "rgba(63,185,80,0.3)",
    volumeDown: v("--nx-chart-volume-down") || "rgba(248,81,73,0.3)",
    watermark: v("--nx-chart-watermark") || "rgba(245,158,11,0.06)",
    border: v("--nx-border-subtle") || "rgba(255,255,255,0.06)",
  }
}

export function PriceChart({ data, timeframe, loading, onReady, onLoadMore, loadingMore }: PriceChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null)
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null)
  const [ready, setReady] = useState(false)
  const loadMoreCooldown = useRef(false)
  const prevDataRef = useRef<{ firstTime: number | null; lastTime: number | null; length: number }>({ firstTime: null, lastTime: null, length: 0 })

  // Timezone offset in seconds (positive for east of UTC)
  const tzOffsetSec = useMemo(() => -(new Date().getTimezoneOffset() * 60), [])

  // Timeframe interval in seconds
  const intervalSec = useMemo(() => {
    const map: Record<string, number> = { "1s": 1, "30s": 30, "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 }
    return map[timeframe] || 60
  }, [timeframe])

  // Convert candle data to lightweight-charts format with forward-fill for gaps.
  const { candleData, volumeData } = useMemo(() => {
    if (!data.length) return { candleData: [], volumeData: [] }
    const colors = getThemeColors()
    const candles: CandlestickData<Time>[] = []
    const volumes: HistogramData<Time>[] = []
    const maxFill = intervalSec < 300 ? 20 : 0

    for (let i = 0; i < data.length; i++) {
      const c = data[i]
      const time = (Math.floor(new Date(c.timestamp).getTime() / 1000) + tzOffsetSec) as Time
      const isUp = c.close >= c.open
      candles.push({ time, open: c.open, high: c.high, low: c.low, close: c.close })
      volumes.push({
        time,
        value: c.volume,
        color: isUp ? colors.volumeUp : colors.volumeDown,
      })

      if (maxFill > 0 && i < data.length - 1) {
        const currSec = Math.floor(new Date(c.timestamp).getTime() / 1000) + tzOffsetSec
        const nextSec = Math.floor(new Date(data[i + 1].timestamp).getTime() / 1000) + tzOffsetSec
        const gapIntervals = Math.floor((nextSec - currSec) / intervalSec) - 1
        if (gapIntervals > 0 && gapIntervals <= maxFill) {
          const lastClose = c.close
          for (let j = 1; j <= gapIntervals; j++) {
            const fillTime = (currSec + j * intervalSec) as Time
            candles.push({ time: fillTime, open: lastClose, high: lastClose, low: lastClose, close: lastClose })
            volumes.push({ time: fillTime, value: 0, color: "rgba(100, 100, 100, 0.05)" })
          }
        }
      }
    }
    return { candleData: candles, volumeData: volumes }
  }, [data, tzOffsetSec, intervalSec])

  // Apply theme to existing chart + series
  const applyTheme = useCallback(() => {
    const chart = chartRef.current
    const cs = candleSeriesRef.current
    if (!chart || !cs) return
    const colors = getThemeColors()

    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: colors.bg },
        textColor: colors.text,
      },
      grid: {
        vertLines: { color: colors.grid },
        horzLines: { color: colors.grid },
      },
      crosshair: {
        vertLine: { color: colors.crosshair, labelBackgroundColor: colors.crosshairLabel },
        horzLine: { color: colors.crosshair, labelBackgroundColor: colors.crosshairLabel },
      },
      rightPriceScale: { borderColor: colors.border },
      timeScale: { borderColor: colors.border },
    })

    cs.applyOptions({
      upColor: colors.candleUp,
      downColor: colors.candleDown,
      borderUpColor: colors.candleUp,
      borderDownColor: colors.candleDown,
      wickUpColor: colors.candleUp,
      wickDownColor: colors.candleDown,
    })
  }, [])

  // Create chart once container is mounted
  useEffect(() => {
    if (!containerRef.current || chartRef.current) return
    const colors = getThemeColors()

    const chart = createChart(containerRef.current, {
      width: containerRef.current.clientWidth,
      height: 500,
      layout: {
        background: { type: ColorType.Solid, color: colors.bg },
        textColor: colors.text,
        fontFamily: "Inter, system-ui, sans-serif",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: colors.grid },
        horzLines: { color: colors.grid },
      },
      crosshair: {
        vertLine: { color: colors.crosshair, labelBackgroundColor: colors.crosshairLabel },
        horzLine: { color: colors.crosshair, labelBackgroundColor: colors.crosshairLabel },
      },
      rightPriceScale: {
        borderColor: colors.border,
        scaleMargins: { top: 0.1, bottom: 0.25 },
      },
      timeScale: {
        borderColor: colors.border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 5,
      },
      handleScroll: { vertTouchDrag: false },
    })

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: colors.candleUp,
      downColor: colors.candleDown,
      borderUpColor: colors.candleUp,
      borderDownColor: colors.candleDown,
      wickUpColor: colors.candleUp,
      wickDownColor: colors.candleDown,
    })

    chart.applyOptions({
      localization: {
        priceFormatter: (v: number) => {
          if (v >= 1e12) return "$" + (v / 1e12).toFixed(2) + "T"
          if (v >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B"
          if (v >= 1e6) return "$" + (v / 1e6).toFixed(2) + "M"
          if (v >= 1e3) return "$" + (v / 1e3).toFixed(2) + "K"
          if (v >= 1) return "$" + v.toFixed(2)
          if (v >= 0.0001) return "$" + v.toFixed(6)
          return "$" + v.toExponential(2)
        },
      },
    })

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "",
    })
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    })

    // Add NEXUS watermark
    const firstPane = chart.panes()[0]
    createTextWatermark(firstPane, {
      horzAlign: "center",
      vertAlign: "center",
      lines: [{
        text: "NEXUS",
        color: colors.watermark,
        fontSize: 72,
        fontStyle: "bold",
        fontFamily: "Inter, system-ui, sans-serif",
      }],
    })

    chartRef.current = chart
    candleSeriesRef.current = candleSeries
    volumeSeriesRef.current = volumeSeries
    setReady(true)

    // Expose update function to parent
    if (onReady) {
      onReady((c) => {
        const time = c.time as Time
        const isUp = c.close >= c.open
        const liveColors = getThemeColors()
        candleSeries.update({ time, open: c.open, high: c.high, low: c.low, close: c.close })
        volumeSeries.update({
          time,
          value: c.volume,
          color: isUp ? liveColors.volumeUp : liveColors.volumeDown,
        })
      })
    }

    // Observe theme changes on nx-eth-root
    const root = document.getElementById("nx-eth-root")
    let observer: MutationObserver | null = null
    if (root) {
      observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === "attributes" && m.attributeName === "data-theme") {
            applyTheme()
          }
        }
      })
      observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] })
    }

    const resizeObserver = new ResizeObserver(entries => {
      const { width } = entries[0].contentRect
      chart.applyOptions({ width })
    })
    resizeObserver.observe(containerRef.current)

    return () => {
      if (observer) observer.disconnect()
      resizeObserver.disconnect()
      chart.remove()
      chartRef.current = null
      candleSeriesRef.current = null
      volumeSeriesRef.current = null
      setReady(false)
    }
  }, [])

  // Update data when it changes
  useEffect(() => {
    if (!ready || !candleSeriesRef.current || !volumeSeriesRef.current) return

    const prevFirst = prevDataRef.current.firstTime
    const prevLen = prevDataRef.current.length
    const currFirst = candleData.length > 0 ? (candleData[0].time as number) : null
    const currLast = candleData.length > 0 ? (candleData[candleData.length - 1].time as number) : null

    const isFreshLoad = !prevFirst || (prevFirst !== currFirst && candleData.length <= prevLen)
    const isPrepend = prevFirst !== null && prevFirst !== currFirst && candleData.length > prevLen

    let oldRange: { from: number; to: number } | null = null
    if (isPrepend && chartRef.current) {
      oldRange = chartRef.current.timeScale().getVisibleLogicalRange()
    }

    candleSeriesRef.current.setData(candleData)
    volumeSeriesRef.current.setData(volumeData)

    if (chartRef.current && candleData.length > 0) {
      if (isFreshLoad) {
        const barsToShow = 120
        const from = Math.max(0, candleData.length - barsToShow)
        chartRef.current.timeScale().setVisibleLogicalRange({ from, to: candleData.length + 3 })
      } else if (isPrepend && oldRange) {
        const added = candleData.length - prevLen
        chartRef.current.timeScale().setVisibleLogicalRange({
          from: oldRange.from + added,
          to: oldRange.to + added,
        })
      }
    }

    prevDataRef.current = { firstTime: currFirst, lastTime: currLast, length: candleData.length }

    if (onReady && candleSeriesRef.current && volumeSeriesRef.current) {
      const cs = candleSeriesRef.current
      const vs = volumeSeriesRef.current
      onReady((c) => {
        const time = c.time as Time
        const isUp = c.close >= c.open
        const liveColors = getThemeColors()
        cs.update({ time, open: c.open, high: c.high, low: c.low, close: c.close })
        vs.update({
          time,
          value: c.volume,
          color: isUp ? liveColors.volumeUp : liveColors.volumeDown,
        })
      })
    }
  }, [candleData, volumeData, ready])

  // Scroll-back: load more history when user scrolls to the left edge
  useEffect(() => {
    if (!ready || !chartRef.current || !onLoadMore) return
    const chart = chartRef.current

    const handler = () => {
      if (loadMoreCooldown.current || loadingMore) return
      const range = chart.timeScale().getVisibleLogicalRange()
      if (!range) return
      if (range.from < 5 && data.length > 0) {
        loadMoreCooldown.current = true
        onLoadMore(data[0].timestamp)
        setTimeout(() => { loadMoreCooldown.current = false }, 3000)
      }
    }

    chart.timeScale().subscribeVisibleLogicalRangeChange(handler)
    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handler)
    }
  }, [ready, onLoadMore, data, loadingMore])

  // Update time scale on timeframe change
  useEffect(() => {
    if (!chartRef.current) return
    chartRef.current.timeScale().applyOptions({
      timeVisible: true,
      secondsVisible: timeframe === "1s" || timeframe === "30s" || timeframe === "1m",
    })
  }, [timeframe])

  return (
    <div className="relative h-[500px] w-full">
      <div ref={containerRef} className="absolute inset-0" />
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/40 z-10">
          <div className="flex items-center gap-3">
            <div className="w-5 h-5 border-2 border-[var(--nx-accent)] border-t-transparent rounded-full animate-spin" />
            <span className="text-[var(--nx-text-secondary)] font-sans text-sm">Loading chart data...</span>
          </div>
        </div>
      )}
      {loadingMore && (
        <div className="absolute top-2 left-2 z-10 flex items-center gap-2 bg-black/60 rounded px-2 py-1">
          <div className="w-3 h-3 border border-[var(--nx-accent)] border-t-transparent rounded-full animate-spin" />
          <span className="text-[var(--nx-text-secondary)] font-mono text-xs">Loading history...</span>
        </div>
      )}
      {!loading && !data.length && (
        <div className="absolute inset-0 flex items-center justify-center z-10">
          <span className="text-[var(--nx-text-muted)] font-sans text-sm">No candle data available for this token</span>
        </div>
      )}
    </div>
  )
}
