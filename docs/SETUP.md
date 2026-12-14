# Set up Nexus locally

The landing site, Android app, Chrome extension, and APIs are separate packages. Start with the one you need.

## Landing site
Install Node.js and npm. From the repository root:
```sh
cd nexus-web-src
npm ci
npm run dev
```
Use the local URL Next.js prints. For a standard Next.js deployment of the landing site, run `npm run build` and `npm start` in the same directory. This does not start the trading services.

## Trading API and Android app
From the repository root:
```sh
cd Nexus-Trading-Api---Extension/trading-bot-api
npm ci
cp .env.example .env
```
Set `MONGODB_URI` to an empty local test database and choose a local `PORT`. Review enabled-chain and RPC settings, use test credentials only, and inspect startup behavior before running `npm start`. Do not launch transaction workers, add a funded key, or enable production chains for this check. The pools API uses its own package and configuration.

For the Android component, follow the [Android README](../Nexus-Trading-Api---Extension/android/README.md). Install that package's dependencies and run `npm start` from its directory to launch Expo; point it at your local test API if you need to connect it.

## Chrome extension
See the [extension guide](../Nexus-Trading-Api---Extension/docs/extension-guide.md) for behavior. Use a separate Chrome profile with no real wallet. The bundled ethers 6.16.0 library matches the published package. Chrome can load this extension unpacked once local settings are configured. Load only the `nexus-extension` directory and only after reviewing its host permissions and local API settings.
