/**
 * Chain configuration for the app
 * Matches the backend chain config
 */

export interface ChainCurrency {
  name: string;
  decimals: number;
  address: string;
}

export interface ChainConfig {
  chainId: number | null;
  name: string;
  symbol: string;
  type: 'EVM' | 'SOLANA';
  decimals: number;
  scanner: string;
  coingeckoId: string;
  icon?: string;
}

export const chains: Record<string, ChainConfig> = {
  ethereum: {
    chainId: 1,
    name: 'Ethereum',
    symbol: 'ETH',
    type: 'EVM',
    decimals: 18,
    scanner: 'https://etherscan.io',
    coingeckoId: 'ethereum',
  },
  base: {
    chainId: 8453,
    name: 'Base',
    symbol: 'ETH',
    type: 'EVM',
    decimals: 18,
    scanner: 'https://basescan.org',
    coingeckoId: 'ethereum',
  },
  arbitrum: {
    chainId: 42161,
    name: 'Arbitrum',
    symbol: 'ETH',
    type: 'EVM',
    decimals: 18,
    scanner: 'https://arbiscan.io',
    coingeckoId: 'ethereum',
  },
  polygon: {
    chainId: 137,
    name: 'Polygon',
    symbol: 'MATIC',
    type: 'EVM',
    decimals: 18,
    scanner: 'https://polygonscan.com',
    coingeckoId: 'matic-network',
  },
  avalanche: {
    chainId: 43114,
    name: 'Avalanche',
    symbol: 'AVAX',
    type: 'EVM',
    decimals: 18,
    scanner: 'https://snowscan.xyz',
    coingeckoId: 'avalanche-2',
  },
  bsc: {
    chainId: 56,
    name: 'BNB Chain',
    symbol: 'BNB',
    type: 'EVM',
    decimals: 18,
    scanner: 'https://bscscan.com',
    coingeckoId: 'binancecoin',
  },
  solana: {
    chainId: null,
    name: 'Solana',
    symbol: 'SOL',
    type: 'SOLANA',
    decimals: 9,
    scanner: 'https://solscan.io',
    coingeckoId: 'solana',
  },
} as const;

export const chainList = Object.entries(chains).map(([key, config]) => ({
  id: key,
  ...config,
}));

export const evmChains = chainList.filter((c) => c.type === 'EVM');
export const solanaChain = chains.solana;

export const getChainById = (id: string): ChainConfig | undefined => {
  return chains[id];
};

export const getChainByChainId = (chainId: number): ChainConfig | undefined => {
  return Object.values(chains).find((c) => c.chainId === chainId);
};

export const getScannerUrl = (chain: string, txHash?: string): string => {
  if (!txHash) return '';
  const config = chains[chain];
  if (!config) return '';

  if (config.type === 'SOLANA') {
    return `${config.scanner}/tx/${txHash}`;
  }
  return `${config.scanner}/tx/${txHash}`;
};
