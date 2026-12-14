import { Inter, JetBrains_Mono, Space_Grotesk } from 'next/font/google'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' })
const jetbrains = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains' })
const spaceGrotesk = Space_Grotesk({ subsets: ['latin'], variable: '--font-space-grotesk', display: 'swap' })

export default function EthereumLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <div
      id="nx-eth-root"
      className={`${inter.variable} ${jetbrains.variable} ${spaceGrotesk.variable} eth-fonts`}
    >
      {/* Inline script: set data-theme before paint to prevent flash */}
      <script
        dangerouslySetInnerHTML={{
          __html: `(function(){try{var t=localStorage.getItem('nexus-theme');if(!t){t=window.matchMedia('(prefers-color-scheme:light)').matches?'light':'dark'}document.getElementById('nx-eth-root').setAttribute('data-theme',t)}catch(e){document.getElementById('nx-eth-root').setAttribute('data-theme','dark')}})()`,
        }}
      />
      {children}
    </div>
  )
}
