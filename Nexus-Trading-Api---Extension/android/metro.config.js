const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

// Shim path for Node.js built-ins not available in React Native
const emptyShim = path.resolve(__dirname, 'shims/empty.js');

// Add Node.js core module polyfills/shims for React Native
// These are needed because some packages import Node.js-specific modules
config.resolver.extraNodeModules = {
  crypto: emptyShim,
  stream: emptyShim,
  http: emptyShim,
  https: emptyShim,
  http2: emptyShim,
  url: emptyShim,
  zlib: emptyShim,
  net: emptyShim,
  tls: emptyShim,
  fs: emptyShim,
  dns: emptyShim,
  child_process: emptyShim,
  util: emptyShim,
  events: emptyShim,
  path: emptyShim,
  os: emptyShim,
  assert: emptyShim,
  querystring: emptyShim,
  buffer: emptyShim,
};

// Prefer browser/react-native builds over Node.js builds
config.resolver.resolverMainFields = ['react-native', 'browser', 'main'];

// Force axios to use its browser build
config.resolver.resolveRequest = (context, moduleName, platform) => {
  // Redirect axios node CJS to the browser ESM build
  if (
    context.originModulePath &&
    context.originModulePath.includes('axios') &&
    context.originModulePath.includes('node')
  ) {
    // Let's try to redirect to browser build
    if (moduleName === 'http' || moduleName === 'https' || moduleName === 'http2' ||
        moduleName === 'util' || moduleName === 'zlib' || moduleName === 'stream' ||
        moduleName === 'crypto' || moduleName === 'url' || moduleName === 'net' ||
        moduleName === 'tls' || moduleName === 'fs' || moduleName === 'dns') {
      return {
        filePath: emptyShim,
        type: 'sourceFile',
      };
    }
  }

  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
