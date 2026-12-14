import Image from "next/image"
import Link from "next/link"
import { Twitter, MessageCircle } from "lucide-react"

export function Footer() {
  return (
    <footer className="py-12 border-t border-border">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid md:grid-cols-4 gap-8 mb-8">
          {/* Brand */}
          <div className="md:col-span-2">
            <Link href="/" className="flex items-center gap-3 mb-4">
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
            <p className="text-muted-foreground max-w-sm leading-relaxed">
              The ultimate AI-powered Chrome extension for crypto traders. 
              Trade smarter with real-time insights and Grok AI integration.
            </p>
          </div>
          
          {/* Links */}
          <div>
            <h4 className="font-semibold text-foreground mb-4">Product</h4>
            <ul className="space-y-2">
              <li>
                <a href="#features" className="text-muted-foreground hover:text-primary transition-colors">
                  Features
                </a>
              </li>
              <li>
                <a href="#platforms" className="text-muted-foreground hover:text-primary transition-colors">
                  Platforms
                </a>
              </li>
              <li>
                <a href="#ai" className="text-muted-foreground hover:text-primary transition-colors">
                  AI Integration
                </a>
              </li>
              <li>
                <Link href="/docs.html#fees" className="text-muted-foreground hover:text-primary transition-colors">
                  Pricing
                </Link>
              </li>
            </ul>
          </div>
          
          {/* Resources */}
          <div>
            <h4 className="font-semibold text-foreground mb-4">Resources</h4>
            <ul className="space-y-2">
              <li>
                <Link href="/docs.html" className="text-muted-foreground hover:text-primary transition-colors">
                  Documentation
                </Link>
              </li>
              <li>
                <a href="mailto:office.nexus.aio@gmail.com" className="text-muted-foreground hover:text-primary transition-colors">
                  Support
                </a>
              </li>
              <li>
                <Link href="/privacy-policy.html" className="text-muted-foreground hover:text-primary transition-colors">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link href="/terms.html" className="text-muted-foreground hover:text-primary transition-colors">
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link href="/delete-account.html" className="text-muted-foreground hover:text-primary transition-colors">
                  Delete Account
                </Link>
              </li>
            </ul>
          </div>
        </div>
        
        <div className="pt-8 border-t border-border flex flex-col sm:flex-row items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">
            &copy; {new Date().getFullYear()} NEXUS. All rights reserved.
          </p>
          
          <div className="flex items-center gap-4">
            <Link
              href="https://x.com/nexus_aio_com"
              target="_blank"
              rel="noopener noreferrer"
              className="w-10 h-10 rounded-lg glass flex items-center justify-center text-muted-foreground hover:text-[#00dcff] transition-colors"
              aria-label="Twitter"
            >
              <Twitter className="w-5 h-5" />
            </Link>
            <Link
              href="https://t.me/nexus_aio"
              target="_blank"
              rel="noopener noreferrer"
              className="w-10 h-10 rounded-lg glass flex items-center justify-center text-muted-foreground hover:text-[#00dcff] transition-colors"
              aria-label="Telegram"
            >
              <MessageCircle className="w-5 h-5" />
            </Link>
          </div>
        </div>
      </div>
    </footer>
  )
}
