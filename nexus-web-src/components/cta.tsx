"use client"

import { Button } from "@/components/ui/button"
import { Chrome, ArrowRight } from "lucide-react"

export function CTA() {
  return (
    <section className="py-24 relative overflow-hidden">
      {/* Background Effects */}
      <div className="absolute inset-0 cyber-grid" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-gradient-to-r from-[#00dcff] to-[#ff00c8] rounded-full blur-[200px] opacity-20" />
      
      <div className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
        <h2 className="font-mono text-3xl sm:text-4xl lg:text-5xl font-bold mb-6">
          <span className="text-foreground">Trade Smarter.</span>
          <br />
          <span className="bg-gradient-to-r from-[#00dcff] to-[#ff00c8] bg-clip-text text-transparent text-glow-cyan">
            Trade Faster. Trade with NEXUS.
          </span>
        </h2>
        
        <p className="text-muted-foreground text-lg mb-10 max-w-2xl mx-auto leading-relaxed">
          Stop missing pumps. Stop copying addresses. Stop switching tabs. 
          Install NEXUS and start trading directly from DexScreener, GMGN, and Four.meme in seconds.
        </p>
        
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <a href="https://chromewebstore.google.com/detail/nexus-trading/kfploggkhdnnblgbnnlfonfpmpadnnge" target="_blank" rel="noopener noreferrer">
            <Button
              size="lg"
              className="bg-gradient-to-r from-[#00dcff] to-[#ff00c8] text-background font-semibold text-lg px-10 py-6 hover:opacity-90 transition-all neon-glow-cyan"
            >
              <Chrome className="w-5 h-5 mr-2" />
              Install NEXUS Free
            </Button>
          </a>
          <a href="/docs.html">
            <Button
              size="lg"
              variant="outline"
              className="border-[#00dcff]/50 text-foreground hover:bg-[#00dcff]/10 font-semibold text-lg px-10 py-6 group bg-transparent"
            >
              Learn More
              <ArrowRight className="w-5 h-5 ml-2 group-hover:translate-x-1 transition-transform" />
            </Button>
          </a>
        </div>
        
        <div className="mt-12 flex flex-wrap items-center justify-center gap-8 text-sm text-muted-foreground">
          <div className="flex items-center gap-2">
            <svg className="w-5 h-5 text-[#00ff88]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
            <span>Free Forever</span>
          </div>
          <div className="flex items-center gap-2">
            <svg className="w-5 h-5 text-[#00ff88]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
            <span>Self-Custody</span>
          </div>
          <div className="flex items-center gap-2">
            <svg className="w-5 h-5 text-[#00ff88]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
            <span>7 Chains Supported</span>
          </div>
        </div>
      </div>
    </section>
  )
}
