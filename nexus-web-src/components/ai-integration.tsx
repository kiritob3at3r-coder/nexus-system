"use client"

import { MessageSquare, TrendingUp, AlertTriangle, Target } from "lucide-react"

const capabilities = [
  {
    icon: MessageSquare,
    title: "Natural Language Queries",
    description: "Ask Grok anything about a token and get instant, detailed analysis."
  },
  {
    icon: TrendingUp,
    title: "Market Predictions",
    description: "AI-generated price predictions based on technical and sentiment analysis."
  },
  {
    icon: AlertTriangle,
    title: "Risk Detection",
    description: "Automatic flagging of potential scams, rug pulls, and suspicious activity."
  },
  {
    icon: Target,
    title: "Entry/Exit Points",
    description: "Smart suggestions for optimal buy and sell positions based on AI analysis."
  }
]

export function AIIntegration() {
  return (
    <section id="ai" className="py-24 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid lg:grid-cols-2 gap-16 items-center">
          {/* Left Content */}
          <div>
            <div className="inline-flex items-center gap-2 px-4 py-2 glass rounded-full mb-6">
              <div className="w-2 h-2 rounded-full bg-[#00ff88] animate-pulse" />
              <span className="text-sm text-muted-foreground">Grok AI Integration</span>
            </div>
            
            <h2 className="font-mono text-3xl sm:text-4xl font-bold mb-6">
              <span className="text-foreground">Powered by</span>
              <br />
              <span className="bg-gradient-to-r from-[#00dcff] to-[#ff00c8] bg-clip-text text-transparent">
                Advanced AI
              </span>
            </h2>
            
            <p className="text-muted-foreground text-lg mb-8 leading-relaxed">
              Connect your Grok AI account to unlock powerful analysis capabilities. Get real-time feedback, 
              social sentiment analysis, and intelligent trading suggestions directly within your browser.
            </p>
            
            <div className="grid sm:grid-cols-2 gap-4">
              {capabilities.map((capability) => (
                <div key={capability.title} className="flex gap-4">
                  <div className="w-10 h-10 rounded-lg bg-[#00dcff]/10 flex items-center justify-center flex-shrink-0">
                    <capability.icon className="w-5 h-5 text-[#00dcff]" />
                  </div>
                  <div>
                    <h4 className="font-semibold text-foreground mb-1">{capability.title}</h4>
                    <p className="text-sm text-muted-foreground">{capability.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
          
          {/* Right Content - Chat Preview */}
          <div className="relative">
            <div className="absolute inset-0 bg-gradient-to-r from-[#00dcff] to-[#ff00c8] rounded-3xl blur-[60px] opacity-20" />
            
            <div className="relative glass-card rounded-2xl p-6 neon-glow-cyan">
              <div className="flex items-center gap-3 mb-6 pb-4 border-b border-border">
                <div className="w-10 h-10 rounded-full bg-gradient-to-r from-[#00dcff] to-[#ff00c8] flex items-center justify-center">
                  <span className="font-mono font-bold text-background">G</span>
                </div>
                <div>
                  <div className="font-semibold text-foreground">Grok AI</div>
                  <div className="text-xs text-[#00ff88]">Online</div>
                </div>
              </div>
              
              {/* Chat Messages */}
              <div className="space-y-4">
                <div className="flex gap-3">
                  <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                    <span className="text-xs">You</span>
                  </div>
                  <div className="glass rounded-xl rounded-tl-none p-3 max-w-[80%]">
                    <p className="text-sm text-foreground">{"Analyze $PEPE sentiment"}</p>
                  </div>
                </div>
                
                <div className="flex gap-3">
                  <div className="w-8 h-8 rounded-full bg-gradient-to-r from-[#00dcff] to-[#ff00c8] flex items-center justify-center flex-shrink-0">
                    <span className="text-xs text-background font-bold">G</span>
                  </div>
                  <div className="glass-card rounded-xl rounded-tl-none p-4 max-w-[85%]">
                    <p className="text-sm text-foreground mb-3">
                      Based on my analysis of 50K+ social posts:
                    </p>
                    <div className="space-y-2">
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Sentiment Score</span>
                        <span className="text-[#00ff88] font-mono">+78.5%</span>
                      </div>
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Social Volume</span>
                        <span className="text-[#00dcff] font-mono">+245%</span>
                      </div>
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Risk Level</span>
                        <span className="text-yellow-400 font-mono">Medium</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              
              {/* Input */}
              <div className="mt-6 flex gap-2">
                <input 
                  type="text" 
                  placeholder="Ask Grok about any token..."
                  className="flex-1 bg-input border border-border rounded-xl px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <button className="bg-gradient-to-r from-[#00dcff] to-[#ff00c8] text-background px-6 rounded-xl font-semibold hover:opacity-90 transition-opacity">
                  Send
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
