# Nexus Ethereum Dashboard — Design System

## Overview

Sci-fi terminal aesthetic (Bloomberg Terminal x spacecraft UI) with an amber accent color and dual dark/light theme support. The landing page at `/` is completely untouched — all theme tokens are scoped to the `[data-theme]` attribute on the ethereum layout wrapper.

## Token System

All CSS variables are prefixed `--nx-` and defined in `app/ethereum/ethereum.css`. Two theme variants exist: `[data-theme="dark"]` (default) and `[data-theme="light"]`.

### Color Categories

| Category | Dark | Light |
|----------|------|-------|
| `--nx-bg-base` | `#0a0e14` | `#f6f8fa` |
| `--nx-bg-elevated` | `#11161f` | `#ffffff` |
| `--nx-bg-panel` | `#161c27` | `#ffffff` |
| `--nx-bg-panel-hover` | `rgba(255,255,255,0.03)` | `rgba(0,0,0,0.02)` |
| `--nx-text-primary` | `#e6edf3` | `#1f2328` |
| `--nx-text-secondary` | `#9ba3af` | `#656d76` |
| `--nx-text-muted` | `#5d6675` | `#8b949e` |
| `--nx-text-faint` | `#3d4553` | `#b1bac4` |
| `--nx-accent` | `#f59e0b` (amber) | `#b45309` (darker for WCAG AA) |
| `--nx-success` | `#3fb950` | `#1a7f37` |
| `--nx-danger` | `#f85149` | `#cf222e` |
| `--nx-warning` | `#d29922` | `#9a6700` |
| `--nx-info` | `#58a6ff` | `#0969da` |

Each semantic color has a `-dim` variant (e.g. `--nx-success-dim`) at ~10% opacity for badge backgrounds.

### Border Tokens

- `--nx-border-hairline`: Panel borders
- `--nx-border-accent`: Focused/active element borders (amber-tinted)
- `--nx-border-subtle`: Table row dividers, faint separators

### Chart Tokens

All prefixed `--nx-chart-*`: `bg`, `candle-up`, `candle-down`, `volume-up`, `volume-down`, `grid`, `crosshair`, `text`, `watermark`.

### DEX Badge Colors

- `--nx-dex-v4`: Purple
- `--nx-dex-v3`: Amber
- `--nx-dex-v2`: Muted gray

## Utility Classes

All scoped under `[data-theme]` so they never affect the landing page.

| Class | Purpose |
|-------|---------|
| `.nx-panel` | Card/panel with hairline border, backdrop-blur. Replaces `.glass-card`. |
| `.nx-glass-nav` | Sticky nav bar with glass effect. |
| `.nx-scrollbar` | Amber-tinted scrollbar. Replaces `.cyber-scrollbar`. |
| `.nx-focus` | Keyboard focus ring (2px solid accent, 2px offset). |
| `.nx-badge` | 10px JetBrains Mono bold badge styling. |
| `.nx-scanline` | Subtle scanline overlay (dark theme only, via `::before`). |
| `.nx-transition` | 150ms ease transitions on color/bg/border/shadow/opacity only. |
| `.nx-heading` | Space Grotesk headings. |
| `.nx-mono` | JetBrains Mono with `tabular-nums`. |

## Animations

| Class | Duration | Behavior |
|-------|----------|----------|
| `.nx-animate-pulse` | 2s ease | Opacity pulse for live indicators |
| `.nx-animate-blink` | 1s step-end | Terminal cursor blink |
| `.nx-animate-entry-glow` | 1.5s ease-out | New entry amber glow (tracked buys, 5m gainers) |
| `.nx-animate-value-flash` | 0.6s ease-out | Background flash on value update |

All animations are disabled under `prefers-reduced-motion: reduce`.

## Typography

- **Section headings**: Space Grotesk (loaded in `ethereum/layout.tsx`)
- **Body text**: Inter 15-16px desktop, 14-15px mobile
- **Numbers/data**: JetBrains Mono with `font-variant-numeric: tabular-nums`
- **Badges**: 10px JetBrains Mono bold
- **Minimum text size**: 13px (except 10px badges)

## Theme Switching

### How it works

1. `ethereum/layout.tsx` renders an inline `<script>` that runs before paint
2. It reads `localStorage.getItem('nexus-theme')` or falls back to `prefers-color-scheme`
3. Sets `data-theme` attribute on `#nx-eth-root`
4. `ThemeToggle` component (in both discovery and dashboard pages) flips the attribute + persists to localStorage
5. Price chart uses a `MutationObserver` on `#nx-eth-root` to detect theme changes and calls `chart.applyOptions()`

### Key: no flash on load

The inline script in `layout.tsx` sets the theme attribute synchronously before React hydrates, preventing a dark-to-light flash.

## Adding New Components

1. Use `--nx-*` variables for all colors (never hardcode hex values)
2. Use `.nx-panel` for cards, `.nx-scrollbar` for scrollable areas
3. Use `.nx-badge` for small labels, `.nx-heading` for section titles
4. Add `.nx-transition` for smooth theme switching
5. Add `.nx-focus` to interactive elements for keyboard accessibility
6. Test in both themes (toggle via the sun/moon button in the header)

## Accessibility

- All text combos pass WCAG AA (4.5:1 body text, 3:1 UI components)
- Light theme uses darker amber (`#b45309`) and darker semantic colors
- Focus ring: 2px solid accent with 2px offset via `.nx-focus:focus-visible`
- Price up/down always has arrow icon alongside color (ArrowUpRight/ArrowDownRight)
- All icon buttons have `aria-label`
- `prefers-reduced-motion: reduce` disables all animations

## File Map

| File | Role |
|------|------|
| `app/ethereum/ethereum.css` | All `--nx-*` tokens + utility classes + animations |
| `app/globals.css` | Imports `ethereum.css` (1 line added) |
| `app/ethereum/layout.tsx` | Font loading (Space Grotesk), `data-theme` wrapper, theme init script |
| `components/ethereum/token-discovery.tsx` | Discovery page with themed badges, sections, ThemeToggle |
| `components/ethereum/dashboard.tsx` | Token detail page with themed nav, chart, swaps, launches, ThemeToggle |
| `components/ethereum/token-insights.tsx` | Sidebar insights cards, all themed |
| `components/ethereum/price-chart.tsx` | Chart with `getComputedStyle` + `MutationObserver` for live theme switching |
