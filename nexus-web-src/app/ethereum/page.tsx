"use client"

import { useState, useEffect } from "react"
import { EthereumDashboard } from "@/components/ethereum/dashboard"
import TokenDiscovery from "@/components/ethereum/token-discovery"

export default function EthereumPage() {
  const [mode, setMode] = useState<"loading" | "discovery" | "dashboard">("loading")

  useEffect(() => {
    // Check URL for token address: /ethereum/token/0x... or ?token=0x...
    const pathMatch = window.location.pathname.match(/\/ethereum\/token\/(0x[a-fA-F0-9]{40})/i)
    const params = new URLSearchParams(window.location.search)
    const queryToken = params.get("token")

    if (pathMatch || (queryToken && /^0x[a-fA-F0-9]{40}$/i.test(queryToken))) {
      setMode("dashboard")
    } else {
      setMode("discovery")
    }

    // Listen for navigation changes (pushState from dashboard)
    const onPopState = () => {
      const match = window.location.pathname.match(/\/ethereum\/token\/(0x[a-fA-F0-9]{40})/i)
      if (match) {
        setMode("dashboard")
      } else if (window.location.pathname === "/ethereum/" || window.location.pathname === "/ethereum") {
        setMode("discovery")
      }
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [])

  if (mode === "loading") {
    return <div className="min-h-screen bg-[var(--nx-bg-base)]" />
  }

  if (mode === "discovery") {
    return <TokenDiscovery />
  }

  return <EthereumDashboard />
}
