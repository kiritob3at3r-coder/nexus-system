"use client"

import { Zap, Brain, TrendingUp, Shield, BarChart3, Bell } from "lucide-react"

const features = [
  {
    icon: Zap,
    title: "One-Click Trading",
    description: "See a token, click buy. No more copying addresses or switching tabs. It's that simple.",
    color: "#00dcff"
  },
  {
    icon: Brain,
    title: "Grok AI Analysis",
    description: "Get intelligent feedback and social sentiment analysis powered by Grok AI technology.",
    color: "#ff00c8"
  },
  {
    icon: TrendingUp,
    title: "7 Chains, One Interface",
    description: "Ethereum, Base, Arbitrum, Polygon, Avalanche, BSC, and Solana - trade across all chains from a single panel.",
    color: "#00ff88"
  },
  {
    icon: Shield,
    title: "Your Keys, Your Crypto",
    description: "Generate fresh wallets or import your own. Private keys are encrypted and never leave your device.",
    color: "#00dcff"
  },
  {
    icon: BarChart3,
    title: "Track Everything",
    description: "Portfolio overview across all chains, complete transaction history, and exportable PDF reports.",
    color: "#ff00c8"
  },
  {
    icon: Bell,
    title: "Stay in Control",
    description: "Customizable buy amounts, adjustable slippage protection, gas settings, and real-time balance display.",
    color: "#00ff88"
  }
]

export function Features() {
  return (
    <section id="features" className="py-24 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center mb-16">
          <h2 className="font-mono text-3xl sm:text-4xl font-bold mb-4">
            <span className="bg-gradient-to-r from-[#00dcff] to-[#ff00c8] bg-clip-text text-transparent">
              Built for Speed
            </span>
          </h2>
          <p className="text-muted-foreground max-w-2xl mx-auto text-lg">
            When opportunities move fast, NEXUS moves faster. Lightweight, responsive, and always one click away.
          </p>
        </div>
        
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
          {features.map((feature, index) => (
            <div
              key={feature.title}
              className="glass-card rounded-2xl p-6 hover:scale-[1.02] transition-transform duration-300 group"
              style={{
                animationDelay: `${index * 100}ms`
              }}
            >
              <div 
                className="w-12 h-12 rounded-xl flex items-center justify-center mb-4"
                style={{ 
                  backgroundColor: `${feature.color}20`,
                  boxShadow: `0 0 20px ${feature.color}30`
                }}
              >
                <feature.icon 
                  className="w-6 h-6" 
                  style={{ color: feature.color }}
                />
              </div>
              
              <h3 className="font-mono text-xl font-semibold mb-2 text-foreground group-hover:text-primary transition-colors">
                {feature.title}
              </h3>
              
              <p className="text-muted-foreground leading-relaxed">
                {feature.description}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
