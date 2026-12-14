"use client"

import Image from "next/image"
import { Button } from "@/components/ui/button"
import { Chrome, Sparkles, Smartphone } from "lucide-react"

function TradingChart({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 100" className={className} fill="none">
      {/* Candlesticks */}
      <g stroke="currentColor" strokeWidth="1">
        {/* Green candles */}
        <line x1="20" y1="70" x2="20" y2="40" className="stroke-[#00ff88]" />
        <rect x="17" y="50" width="6" height="15" className="fill-[#00ff88]" />
        
        <line x1="40" y1="75" x2="40" y2="35" className="stroke-[#00ff88]" />
        <rect x="37" y="40" width="6" height="25" className="fill-[#00ff88]" />
        
        <line x1="80" y1="55" x2="80" y2="20" className="stroke-[#00ff88]" />
        <rect x="77" y="25" width="6" height="20" className="fill-[#00ff88]" />
        
        <line x1="120" y1="50" x2="120" y2="15" className="stroke-[#00ff88]" />
        <rect x="117" y="20" width="6" height="20" className="fill-[#00ff88]" />
        
        <line x1="160" y1="45" x2="160" y2="10" className="stroke-[#00ff88]" />
        <rect x="157" y="15" width="6" height="20" className="fill-[#00ff88]" />
        
        {/* Red candles */}
        <line x1="60" y1="80" x2="60" y2="45" className="stroke-[#ff4466]" />
        <rect x="57" y="50" width="6" height="20" className="fill-[#ff4466]" />
        
        <line x1="100" y1="65" x2="100" y2="30" className="stroke-[#ff4466]" />
        <rect x="97" y="35" width="6" height="20" className="fill-[#ff4466]" />
        
        <line x1="140" y1="55" x2="140" y2="25" className="stroke-[#ff4466]" />
        <rect x="137" y="30" width="6" height="15" className="fill-[#ff4466]" />
        
        <line x1="180" y1="40" x2="180" y2="20" className="stroke-[#ff4466]" />
        <rect x="177" y="22" width="6" height="12" className="fill-[#ff4466]" />
      </g>
      
      {/* Trend line */}
      <path d="M10 75 Q50 60 80 45 T150 20 T195 15" className="stroke-[#00dcff]" strokeWidth="2" strokeDasharray="4 2" />
    </svg>
  )
}

function LineChart({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 80" className={className} fill="none">
      <path 
        d="M0 60 L20 55 L40 58 L60 45 L80 50 L100 35 L120 40 L140 25 L160 30 L180 15 L200 20" 
        className="stroke-[#ff00c8]" 
        strokeWidth="2"
        fill="none"
      />
      <path 
        d="M0 60 L20 55 L40 58 L60 45 L80 50 L100 35 L120 40 L140 25 L160 30 L180 15 L200 20 L200 80 L0 80 Z" 
        fill="url(#chartGradient)"
        opacity="0.3"
      />
      <defs>
        <linearGradient id="chartGradient" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#ff00c8" />
          <stop offset="100%" stopColor="transparent" />
        </linearGradient>
      </defs>
    </svg>
  )
}

export function Hero() {
  return (
    <section className="relative min-h-screen flex items-center justify-center overflow-hidden cyber-grid">
      {/* Background Charts */}
      <div className="absolute inset-0 overflow-hidden opacity-20">
        <TradingChart className="absolute top-20 left-10 w-64 h-32 opacity-40" />
        <TradingChart className="absolute top-40 right-20 w-80 h-40 opacity-30 rotate-3" />
        <TradingChart className="absolute bottom-40 left-1/4 w-72 h-36 opacity-25 -rotate-2" />
        <LineChart className="absolute top-1/3 left-0 w-full h-24 opacity-20" />
        <LineChart className="absolute bottom-1/4 left-0 w-full h-32 opacity-15" />
        <TradingChart className="absolute bottom-20 right-10 w-56 h-28 opacity-35" />
      </div>
      
      {/* Gradient Orbs */}
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-[#00dcff] rounded-full blur-[150px] opacity-20" />
      <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-[#ff00c8] rounded-full blur-[150px] opacity-20" />
      
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-24 pb-16">
        <div className="grid lg:grid-cols-2 gap-12 items-center">
          {/* Text Content */}
          <div className="text-center lg:text-left space-y-8">
            <div className="inline-flex items-center gap-2 px-4 py-2 glass rounded-full">
              <Sparkles className="w-4 h-4 text-[#00dcff]" />
              <span className="text-sm text-muted-foreground">AI-Powered Trading Assistant</span>
            </div>
            
            <h1 className="font-mono text-4xl sm:text-5xl lg:text-6xl font-bold leading-tight">
              <span className="text-foreground">Trade Crypto Faster</span>
              <br />
              <span className="bg-gradient-to-r from-[#00dcff] to-[#ff00c8] bg-clip-text text-transparent text-glow-cyan">
                Directly From Your Browser
              </span>
            </h1>
            
            <p className="text-lg text-muted-foreground max-w-xl mx-auto lg:mx-0 leading-relaxed">
              Spot a token on DexScreener? Buy it instantly without leaving the page. 
              NEXUS floats alongside your research, ready when you are. No more copying addresses, switching tabs, or missing pumps.
            </p>
            
            <div className="flex flex-col sm:flex-row gap-4 justify-center lg:justify-start">
              <a href="https://chromewebstore.google.com/detail/nexus-trading/kfploggkhdnnblgbnnlfonfpmpadnnge" target="_blank" rel="noopener noreferrer">
                <Button
                  size="lg"
                  className="bg-gradient-to-r from-[#00dcff] to-[#ff00c8] text-background font-semibold text-lg px-8 hover:opacity-90 transition-all neon-glow-cyan"
                >
                  <Chrome className="w-5 h-5 mr-2" />
                  Add to Chrome
                </Button>
              </a>
              <a href="/download-android.html">
                <Button
                  size="lg"
                  variant="outline"
                  className="border-[#00dcff]/50 text-foreground hover:bg-[#00dcff]/10 font-semibold text-lg px-8 bg-transparent"
                >
                  <Smartphone className="w-5 h-5 mr-2" />
                  Download Android App
                </Button>
              </a>
            </div>
            
            <div className="flex items-center gap-8 justify-center lg:justify-start text-sm text-muted-foreground">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-[#00ff88]" />
                <span>10K+ Active Users</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-[#00dcff]" />
                <span>Free to Use</span>
              </div>
            </div>
          </div>
          
          {/* AI Humanoid Image */}
          <div className="relative flex justify-center lg:justify-end">
            <div className="relative group">
              {/* Animated Glow Effect Behind Image */}
              <div className="absolute inset-0 bg-gradient-to-r from-[#00dcff] to-[#ff00c8] rounded-full blur-[80px] opacity-40 animate-pulse" />
              <div className="absolute inset-0 bg-gradient-to-r from-[#ff00c8] to-[#00dcff] rounded-full blur-[100px] opacity-20 animate-[pulse_3s_ease-in-out_infinite_0.5s]" />
              
              {/* Main Image Container with Animations */}
              <div className="relative glass-card rounded-3xl p-4 neon-glow-cyan transition-all duration-500 hover:scale-[1.02] hover:neon-glow-magenta">
                {/* Scanning Line Animation */}
                <div className="absolute inset-4 rounded-2xl overflow-hidden pointer-events-none z-10">
                  <div className="absolute inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-[#00dcff] to-transparent animate-[scan_3s_ease-in-out_infinite] opacity-60" />
                </div>
                
                {/* Image with Hover Effect */}
                <Image
                  src="/images/ai-humanoid.jpg"
                  alt="NEXUS AI Assistant"
                  width={500}
                  height={600}
                  className="rounded-2xl object-cover transition-all duration-500 group-hover:brightness-110 group-hover:contrast-105"
                  priority
                />
                
                {/* Holographic Overlay */}
                <div className="absolute inset-4 rounded-2xl bg-gradient-to-t from-[#00dcff]/10 via-transparent to-[#ff00c8]/10 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
                
                {/* Floating Stats Card */}
                <div className="absolute -right-4 top-1/4 glass-card rounded-xl p-4 neon-glow-cyan animate-[float_4s_ease-in-out_infinite]">
                  <div className="text-xs text-muted-foreground">AI Confidence</div>
                  <div className="text-2xl font-mono font-bold text-[#00dcff]">98.7%</div>
                </div>
                
                {/* Floating Sentiment Card */}
                <div className="absolute -left-4 bottom-1/4 glass-card rounded-xl p-4 neon-glow-magenta animate-[float_4s_ease-in-out_infinite_1s]">
                  <div className="text-xs text-muted-foreground">Social Sentiment</div>
                  <div className="text-2xl font-mono font-bold text-[#00ff88]">Bullish</div>
                </div>
                
                {/* Corner Accents */}
                <div className="absolute top-2 left-2 w-8 h-8 border-l-2 border-t-2 border-[#00dcff] rounded-tl-lg opacity-60" />
                <div className="absolute top-2 right-2 w-8 h-8 border-r-2 border-t-2 border-[#ff00c8] rounded-tr-lg opacity-60" />
                <div className="absolute bottom-2 left-2 w-8 h-8 border-l-2 border-b-2 border-[#ff00c8] rounded-bl-lg opacity-60" />
                <div className="absolute bottom-2 right-2 w-8 h-8 border-r-2 border-b-2 border-[#00dcff] rounded-br-lg opacity-60" />
              </div>
            </div>
          </div>
        </div>
      </div>
      
      {/* Bottom Gradient */}
      <div className="absolute bottom-0 left-0 right-0 h-32 bg-gradient-to-t from-background to-transparent" />
    </section>
  )
}
