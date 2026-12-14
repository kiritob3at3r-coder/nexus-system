"use client"

import { CheckCircle } from "lucide-react"

const platforms = [
  {
    name: "DexScreener",
    description: "Spot a token? Buy it instantly without leaving the page. NEXUS floats alongside your research, ready when you are.",
    features: ["Instant buy overlay", "Real-time price data", "One-click trading", "AI sentiment badge"],
    gradient: "from-[#00dcff] to-[#00ff88]"
  },
  {
    name: "GMGN",
    description: "Track smart money and whale wallets with enhanced NEXUS overlays. Never miss another alpha call.",
    features: ["Wallet tracking", "Smart money alerts", "Copy trading ready", "Risk scoring"],
    gradient: "from-[#ff00c8] to-[#00dcff]"
  },
  {
    name: "Four.meme",
    description: "Catch meme coins at launch with Grok AI sentiment analysis and community trend detection.",
    features: ["Launch detection", "Social sentiment", "Grok AI analysis", "Quick snipe"],
    gradient: "from-[#00ff88] to-[#ff00c8]"
  }
]

export function Platforms() {
  return (
    <section id="platforms" className="py-24 relative cyber-grid">
      <div className="absolute inset-0 bg-gradient-to-b from-transparent via-background/50 to-transparent" />
      
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center mb-16">
          <h2 className="font-mono text-3xl sm:text-4xl font-bold mb-4">
            <span className="bg-gradient-to-r from-[#00dcff] to-[#ff00c8] bg-clip-text text-transparent">
              Trade Anywhere
            </span>
          </h2>
          <p className="text-muted-foreground max-w-2xl mx-auto text-lg">
            NEXUS automatically loads on your favorite platforms. No setup required - just install and start trading.
          </p>
        </div>
        
        <div className="grid lg:grid-cols-3 gap-8">
          {platforms.map((platform, index) => (
            <div
              key={platform.name}
              className="glass-card rounded-2xl p-8 relative overflow-hidden group hover:scale-[1.02] transition-transform duration-300"
            >
              {/* Gradient Header */}
              <div 
                className={`absolute top-0 left-0 right-0 h-1 bg-gradient-to-r ${platform.gradient}`}
              />
              
              <h3 className={`font-mono text-2xl font-bold mb-3 bg-gradient-to-r ${platform.gradient} bg-clip-text text-transparent`}>
                {platform.name}
              </h3>
              
              <p className="text-muted-foreground mb-6 leading-relaxed">
                {platform.description}
              </p>
              
              <ul className="space-y-3">
                {platform.features.map((feature) => (
                  <li key={feature} className="flex items-center gap-3 text-foreground">
                    <CheckCircle className="w-5 h-5 text-[#00ff88] flex-shrink-0" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
              
              {/* Hover Glow Effect */}
              <div className={`absolute inset-0 bg-gradient-to-r ${platform.gradient} opacity-0 group-hover:opacity-5 transition-opacity duration-300 rounded-2xl`} />
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
