"use client"

import { useEffect } from "react"

export default function TokenRedirect() {
  useEffect(() => {
    // /ethereum/token/ without an address → redirect to discovery at /ethereum/
    // /ethereum/token/0x... is handled by the main /ethereum/ page via pushState
    window.location.replace("/ethereum/")
  }, [])

  return <div className="min-h-screen bg-[var(--nx-bg-base)]" />
}
