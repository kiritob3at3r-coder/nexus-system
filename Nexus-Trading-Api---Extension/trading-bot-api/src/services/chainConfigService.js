/**
 * Chain Configuration Service
 * 
 * Manages chain configurations dynamically from .env
 * Provides chain info, RPC endpoints, contract addresses
 */

// ============ CHAIN DEFINITIONS ============
const CHAIN_CONFIG = {
  ethereum: {
    id: 'ethereum',
    chainId: 1,
    name: 'Ethereum',
    symbol: 'ETH',
    type: 'EVM',
    decimals: 18,
    explorer: 'https://etherscan.io',
    coingeckoId: 'ethereum',
  },
  base: {
    id: 'base',
    chainId: 8453,
    name: 'Base',
    symbol: 'ETH',
    type: 'EVM',
    decimals: 18,
    explorer: 'https://basescan.org',
    coingeckoId: 'ethereum', // Base uses ETH
  },
  arbitrum: {
    id: 'arbitrum',
    chainId: 42161,
    name: 'Arbitrum',
    symbol: 'ETH',
    type: 'EVM',
    decimals: 18,
    explorer: 'https://arbiscan.io',
    coingeckoId: 'ethereum',
  },
  polygon: {
    id: 'polygon',
    chainId: 137,
    name: 'Polygon',
    symbol: 'MATIC',
    type: 'EVM',
    decimals: 18,
    explorer: 'https://polygonscan.com',
    coingeckoId: 'matic-network',
  },
  avalanche: {
    id: 'avalanche',
    chainId: 43114,
    name: 'Avalanche',
    symbol: 'AVAX',
    type: 'EVM',
    decimals: 18,
    explorer: 'https://snowtrace.io',
    coingeckoId: 'avalanche-2',
  },
  bsc: {
    id: 'bsc',
    chainId: 56,
    name: 'BNB Smart Chain',
    symbol: 'BNB',
    type: 'EVM',
    decimals: 18,
    explorer: 'https://bscscan.com',
    coingeckoId: 'binancecoin',
  },
  solana: {
    id: 'solana',
    chainId: null, // Solana doesn't use chainId
    name: 'Solana',
    symbol: 'SOL',
    type: 'SOLANA',
    decimals: 9,
    explorer: 'https://solscan.io',
    coingeckoId: 'solana',
  },
};

// ============ GET ENABLED CHAINS ============
function getEnabledChains() {
  const enabled = [];
  
  for (const chainId of Object.keys(CHAIN_CONFIG)) {
    const envKey = `CHAIN_ENABLED_${chainId.toUpperCase()}`;
    const isEnabled = process.env[envKey] === 'true';
    
    if (isEnabled) {
      enabled.push(chainId);
    }
  }
  
  return enabled;
}

// ============ GET CHAIN CONFIG ============
function getChainConfig(chainId) {
  const chain = CHAIN_CONFIG[chainId];
  if (!chain) {
    return null;
  }
  
  const chainUpper = chainId.toUpperCase();
  
  // Check if enabled
  const isEnabled = process.env[`CHAIN_ENABLED_${chainUpper}`] === 'true';
  
  return {
    ...chain,
    enabled: isEnabled,
    rpc: process.env[`RPC_${chainUpper}`] || null,
    feeRouter: process.env[`CONTRACT_${chainUpper}`] || null,
    dexRouter: process.env[`ROUTER_${chainUpper}`] || null,
    factory: process.env[`FACTORY_${chainUpper}`] || null,
    weth: process.env[`WETH_${chainUpper}`] || null,
  };
}

// ============ GET ALL CHAINS CONFIG ============
function getAllChainsConfig() {
  const configs = {};
  
  for (const chainId of Object.keys(CHAIN_CONFIG)) {
    configs[chainId] = getChainConfig(chainId);
  }
  
  return configs;
}

// ============ GET FEE CONFIGURATION ============
function getFeeConfig() {
  return {
    tradingFee: parseFloat(process.env.TRADING_FEE) || 0.002,
    collectThreshold: parseFloat(process.env.FEE_COLLECT_THRESHOLD) || 100, // USD threshold
    treasuryEvm: process.env.TREASURY_WALLET_EVM || null,
    treasurySolana: process.env.TREASURY_WALLET_SOLANA || null,
  };
}

// ============ VALIDATE CHAIN ============
function isChainEnabled(chainId) {
  const envKey = `CHAIN_ENABLED_${chainId.toUpperCase()}`;
  return process.env[envKey] === 'true';
}

function isChainSupported(chainId) {
  return CHAIN_CONFIG.hasOwnProperty(chainId);
}

// ============ GET EXPLORER URL ============
function getExplorerUrl(chainId, txHash) {
  const chain = CHAIN_CONFIG[chainId];
  if (!chain) return null;
  
  if (chain.type === 'SOLANA') {
    return `${chain.explorer}/tx/${txHash}`;
  }
  
  return `${chain.explorer}/tx/${txHash}`;
}

function getAddressExplorerUrl(chainId, address) {
  const chain = CHAIN_CONFIG[chainId];
  if (!chain) return null;
  
  if (chain.type === 'SOLANA') {
    return `${chain.explorer}/account/${address}`;
  }
  
  return `${chain.explorer}/address/${address}`;
}

// ============ GET EVM VS SOLANA CHAINS ============
function getEvmChains() {
  return Object.keys(CHAIN_CONFIG).filter(id => CHAIN_CONFIG[id].type === 'EVM');
}

function getSolanaChains() {
  return Object.keys(CHAIN_CONFIG).filter(id => CHAIN_CONFIG[id].type === 'SOLANA');
}

function isEvmChain(chainId) {
  return CHAIN_CONFIG[chainId]?.type === 'EVM';
}

function isSolanaChain(chainId) {
  return CHAIN_CONFIG[chainId]?.type === 'SOLANA';
}

// ============ LOG CONFIG ON STARTUP ============
function logChainConfig() {
  console.log('\n📊 Chain Configuration:');
  console.log('─'.repeat(50));
  
  const feeConfig = getFeeConfig();
  console.log(`💰 Trading Fee: ${(feeConfig.tradingFee * 100).toFixed(2)}%`);
  console.log(`📦 Collect Threshold: $${feeConfig.collectThreshold} USD`);
  console.log(`🏦 Treasury EVM: ${feeConfig.treasuryEvm}`);
  console.log(`🏦 Treasury SOL: ${feeConfig.treasurySolana}`);
  console.log('─'.repeat(50));
  
  for (const chainId of Object.keys(CHAIN_CONFIG)) {
    const config = getChainConfig(chainId);
    const status = config.enabled ? '✅' : '❌';
    const rpcStatus = config.rpc ? '🔗' : '⚠️';
    const contractStatus = config.feeRouter && config.feeRouter !== '0x0000000000000000000000000000000000000000' ? '📄' : '⏳';
    
    console.log(`${status} ${config.name.padEnd(15)} ${rpcStatus} RPC ${contractStatus} Contract`);
  }
  
  console.log('─'.repeat(50));
  console.log(`Enabled: ${getEnabledChains().join(', ')}\n`);
}

module.exports = {
  CHAIN_CONFIG,
  getEnabledChains,
  getChainConfig,
  getAllChainsConfig,
  getFeeConfig,
  isChainEnabled,
  isChainSupported,
  getExplorerUrl,
  getAddressExplorerUrl,
  getEvmChains,
  getSolanaChains,
  isEvmChain,
  isSolanaChain,
  logChainConfig,
};
