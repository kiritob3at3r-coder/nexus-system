"use client"

import Image from "next/image"
import Link from "next/link"
import { useState } from "react"
import { Menu, X } from "lucide-react"
import { Button } from "@/components/ui/button"

export function Navbar() {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 glass">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          <Link href="/" className="flex items-center gap-3">
            <Image
              src="/images/logo.png"
              alt="NEXUS Logo"
              width={40}
              height={40}
              className="w-10 h-10"
            />
            <span className="font-mono text-xl font-bold bg-gradient-to-r from-[#00dcff] to-[#ff00c8] bg-clip-text text-transparent">
              NEXUS
            </span>
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden md:flex items-center gap-8">
            <a href="#features" className="text-muted-foreground hover:text-primary transition-colors">
              Features
            </a>
            <a href="#platforms" className="text-muted-foreground hover:text-primary transition-colors">
              Platforms
            </a>
            <a href="#ai" className="text-muted-foreground hover:text-primary transition-colors">
              AI Integration
            </a>
            <a href="/docs.html" className="text-muted-foreground hover:text-primary transition-colors">
              Docs
            </a>
            <a href="https://chromewebstore.google.com/detail/nexus-trading/kfploggkhdnnblgbnnlfonfpmpadnnge" target="_blank" rel="noopener noreferrer">
              <Button className="bg-gradient-to-r from-[#00dcff] to-[#ff00c8] text-background font-semibold hover:opacity-90 transition-opacity neon-glow-cyan">
                Install Extension
              </Button>
            </a>
          </div>

          {/* Mobile Menu Button */}
          <button
            className="md:hidden text-foreground"
            onClick={() => setIsOpen(!isOpen)}
            aria-label="Toggle menu"
          >
            {isOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation */}
      {isOpen && (
        <div className="md:hidden glass-card">
          <div className="px-4 py-4 space-y-4">
            <a
              href="#features"
              className="block text-muted-foreground hover:text-primary transition-colors"
              onClick={() => setIsOpen(false)}
            >
              Features
            </a>
            <a
              href="#platforms"
              className="block text-muted-foreground hover:text-primary transition-colors"
              onClick={() => setIsOpen(false)}
            >
              Platforms
            </a>
            <a
              href="#ai"
              className="block text-muted-foreground hover:text-primary transition-colors"
              onClick={() => setIsOpen(false)}
            >
              AI Integration
            </a>
            <a
              href="/docs.html"
              className="block text-muted-foreground hover:text-primary transition-colors"
              onClick={() => setIsOpen(false)}
            >
              Docs
            </a>
            <a href="https://chromewebstore.google.com/detail/nexus-trading/kfploggkhdnnblgbnnlfonfpmpadnnge" target="_blank" rel="noopener noreferrer">
              <Button className="w-full bg-gradient-to-r from-[#00dcff] to-[#ff00c8] text-background font-semibold">
                Install Extension
              </Button>
            </a>
          </div>
        </div>
      )}
    </nav>
  )
}
