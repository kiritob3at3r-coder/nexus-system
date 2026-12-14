# Nexus Trading Android App

React Native/Expo Android app for Nexus Trading platform.

## Prerequisites

- Node.js 18+
- npm or yarn
- Expo CLI: `npm install -g expo-cli`
- Android Studio (for emulator) or physical Android device

## Setup

1. **Install dependencies:**
   ```bash
   cd android
   npm install
   ```

2. **Download fonts:**

   Download and place these fonts in `assets/fonts/`:
   - JetBrains Mono: https://www.jetbrains.com/lp/mono/
     - JetBrainsMono-Regular.ttf
     - JetBrainsMono-Medium.ttf
     - JetBrainsMono-SemiBold.ttf
     - JetBrainsMono-Bold.ttf
   - Outfit: https://fonts.google.com/specimen/Outfit
     - Outfit-Regular.ttf
     - Outfit-Medium.ttf
     - Outfit-SemiBold.ttf
     - Outfit-Bold.ttf

3. **Create placeholder assets:**

   Add icon images in `assets/`:
   - `icon.png` (1024x1024)
   - `splash.png` (1284x2778)
   - `adaptive-icon.png` (1024x1024)

## Development

```bash
# Start development server
npm start

# Run on Android
npm run android

# Run on iOS (if configured)
npm run ios
```

## Building

### Development Build
```bash
npx eas build --platform android --profile development
```

### Preview APK
```bash
npx eas build --platform android --profile preview
```

### Production Build
```bash
npx eas build --platform android --profile production
```

## Project Structure

```
android/
├── app/                    # Expo Router screens
│   ├── _layout.tsx         # Root layout
│   ├── index.tsx           # Entry point
│   ├── (auth)/             # Auth screens
│   │   ├── login.tsx
│   │   ├── 2fa.tsx
│   │   └── unlock.tsx
│   └── (app)/              # Main app (tabs)
│       ├── dashboard.tsx   # Trading screen
│       ├── portfolio/      # Holdings & history
│       ├── wallets/        # Wallet management
│       └── settings/       # App settings
├── src/
│   ├── components/         # UI components
│   ├── services/           # API, crypto, storage
│   ├── store/              # Zustand stores
│   ├── constants/          # Theme, chains
│   └── types/              # TypeScript types
└── assets/                 # Fonts, images
```

## Features

- **Authentication**: Email/password, Google OAuth, 2FA
- **Trading**: Buy/sell tokens with quick amount buttons
- **Portfolio**: View holdings and transaction history
- **Wallets**: View and switch between wallets
- **Settings**: Customize slippage, quick amounts, security

## API Compatibility

The app connects to `https://nexus-aio.com/trading` and uses the same:
- Nonce-based encryption for secure fields
- AES-256-GCM encryption (matching extension)
- Token-based authentication

## Security

- All sensitive data stored with expo-secure-store
- Passwords encrypted with nonce before transmission
- Optional biometric unlock
- 2FA support
