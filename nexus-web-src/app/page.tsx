import { Navbar } from "@/components/navbar"
import { Hero } from "@/components/hero"
import { Features } from "@/components/features"
import { Platforms } from "@/components/platforms"
import { AIIntegration } from "@/components/ai-integration"
import { CTA } from "@/components/cta"
import { Footer } from "@/components/footer"

export default function Home() {
  return (
    <main className="min-h-screen bg-background overflow-x-hidden">
      <Navbar />
      <Hero />
      <Features />
      <Platforms />
      <AIIntegration />
      <CTA />
      <Footer />
    </main>
  )
}
