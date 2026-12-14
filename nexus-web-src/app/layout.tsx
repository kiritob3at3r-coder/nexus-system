import React from "react"
import type { Metadata } from 'next'
import { Orbitron, Rajdhani } from 'next/font/google'
import './globals.css'

const orbitron = Orbitron({ subsets: ["latin"], variable: '--font-orbitron' });
const rajdhani = Rajdhani({ subsets: ["latin"], weight: ['400', '500', '600', '700'], variable: '--font-rajdhani' });

export const metadata: Metadata = {
  title: 'NEXUS | AI-Powered Crypto Trading Extension',
  description: 'NEXUS is the ultimate Chrome extension for crypto traders. Auto-loads on DexScreener, GMGN, and Four.meme with Grok AI integration for real-time feedback and social sentiment analysis.',
  generator: 'v0.app',
  icons: {
    icon: '/images/logo.png',
    apple: '/images/logo.png',
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className="dark">
      <body className={`${orbitron.variable} ${rajdhani.variable} font-sans antialiased`}>
        {children}
      </body>
    </html>
  )
}
