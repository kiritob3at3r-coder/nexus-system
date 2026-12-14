/**
 * Chain and DEX Configuration
 * 
 * Complete configuration for all supported chains and DEXes
 * Based on working production config
 */

module.exports = {
  bsc: {
    chainId: 56,
    name: 'BNB Smart Chain',
    symbol: 'BNB',
    type: 'EVM',
    decimals: 18,
    scanner: "https://bscscan.com",
    coingeckoId: 'binancecoin',
    currency: {
      BNB: {
        name: "BNB",
        decimals: 18,
        address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c"
      },
      BUSD: {
        name: "BUSD",
        decimals: 18,
        address: "0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56"
      },
      USDT: {
        name: "USDT",
        decimals: 18,
        address: "0x55d398326f99059fF775485246999027B3197955"
      },
      USDC: {
        name: "USDC",
        decimals: 18,
        address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d"
      },
      DAI: {
        name: "DAI",
        decimals: 18,
        address: "0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3"
      }
    },
    dex: {
      PancakeSwapV2: {
        name: "PancakeSwapV2",
        router: "0x10ED43C718714eb63d5aA57B78B54704E256024E",
        factory: "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      PancakeSwapV3: {
        name: "PancakeSwapV3",
        router: "0x13f4EA83D0bd40E75C8222255bc855a974568Dd4",
        factory: "0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865",
        version: 'v3',
        pairFunctionAbi: "function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)",
        pairEventAbi: "PoolCreated(address,address,uint24,int24,address)",
        hasFeePair: true,
        fee: [100, 500, 2500, 10000]
      },
      UniSwapV2: {
        name: "UniSwapV2",
        router: "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
        factory: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      SushiSwap: {
        name: "SushiSwap",
        router: "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
        factory: "0xc35DADB65012eC5796536bD9864eD8773aBc74C4",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      BiSwap: {
        name: "BiSwap",
        router: "0x3a6d8cA21D1CF76F653A67577FA0D27453350dD8",
        factory: "0x858E3312ed3A876947EA49d572A7C42DE08af7EE",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      ApeSwap: {
        name: "ApeSwap",
        router: "0xcF0feBd3f17CEf5b47b0cD257aCf6025c5BFf3b7",
        factory: "0x0841BD0B734E4F5853f0dD8d7Ea041c241fb0Da6",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      BabySwap: {
        name: "BabySwap",
        router: "0x325E343f1dE602396E256B67eFd1F61C3A6B38Bd",
        factory: "0x86407bEa2078ea5f5EB5A52B2caA963bC1F889Da",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      }
    },
    // Default DEX to use for this chain
    defaultDex: 'PancakeSwapV2'
  },

  ethereum: {
    chainId: 1,
    name: 'Ethereum',
    symbol: 'ETH',
    type: 'EVM',
    decimals: 18,
    scanner: "https://etherscan.io",
    coingeckoId: 'ethereum',
    currency: {
      ETH: {
        name: "ETH",
        decimals: 18,
        address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"
      },
      USDT: {
        name: "USDT",
        decimals: 6,
        address: "0xdAC17F958D2ee523a2206206994597C13D831ec7"
      },
      USDC: {
        name: "USDC",
        decimals: 6,
        address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"
      },
      DAI: {
        name: "DAI",
        decimals: 18,
        address: "0x6B175474E89094C44Da98b954EedeAC495271d0F"
      }
    },
    dex: {
      UniSwapV4: {
        name: "UniSwapV4",
        router: "0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af",
        poolManager: "0x000000000004444c5dc75cB358380D2e3dE08A90",
        quoter: "0x52f0E24D1c21C8A0cB1e5a5dD6198556BD86D4E7",
        version: 'v4',
        hasFeePair: true,
        fee: [100, 500, 3000, 10000]
      },
      UniSwapV2: {
        name: "UniSwapV2",
        router: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
        factory: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      UniSwapV3: {
        name: "UniSwapV3",
        router: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
        factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
        version: 'v3',
        pairFunctionAbi: "function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)",
        pairEventAbi: "PoolCreated(address,address,uint24,int24,address)",
        hasFeePair: true,
        fee: [100, 500, 3000, 10000]
      },
      SushiSwap: {
        name: "SushiSwap",
        router: "0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F",
        factory: "0xC0AEe478e3658e2610c5F7A4A2E1777cE9e4f2Ac",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      }
    },
    defaultDex: 'UniSwapV2'
  },

  arbitrum: {
    chainId: 42161,
    name: 'Arbitrum',
    symbol: 'ETH',
    type: 'EVM',
    decimals: 18,
    scanner: "https://arbiscan.io",
    coingeckoId: 'ethereum',
    currency: {
      ETH: {
        name: "ETH",
        decimals: 18,
        address: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1"
      },
      USDT: {
        name: "USDT",
        decimals: 6,
        address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9"
      },
      USDC: {
        name: "USDC",
        decimals: 6,
        address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831"
      },
      DAI: {
        name: "DAI",
        decimals: 18,
        address: "0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1"
      }
    },
    dex: {
      UniSwapV4: {
        name: "UniSwapV4",
        router: "0xA51afAFe0263b40EdaEf0Df8781eA9aa03E381a3",
        poolManager: "0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32",
        quoter: "0x3972c00F7ED4885e145823eB7c655c0c411ca0E3",
        version: 'v4',
        hasFeePair: true,
        fee: [100, 500, 3000, 10000]
      },
      Camelot: {
        name: "Camelot",
        router: "0xc873fEcbd354f5A56E00E710B90EF4201db2448d",
        factory: "0x6EcCab422D763aC031210895C81787E87B43A652",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      TraderJoeLB: {
        name: "TraderJoeLB",
        router: "0xb4315e873dBcf96Ffd0acd8EA43f689D8c20fB30",
        factory: "0x8e42f2F4101563bF679975178e880FD87d3eFd4e",
        version: 'lb',
        pairFunctionAbi: "function getLBPairInformation(address tokenA, address tokenB, uint256 binStep) external view returns (tuple(uint16 binStep, address LBPair, bool createdByOwner, bool ignoredForRouting))",
        pairEventAbi: "LBPairCreated(address,address,uint256,address,uint256)",
        hasFeePair: true,
        fee: [1, 5, 10, 15, 20, 25]
      },
      Zyberswap: {
        name: "Zyberswap",
        router: "0x16e71B13fE6079B4312063F7E81F76d165Ad32Ad",
        factory: "0xAC2ee06A14c52570Ef3B9812Ed240BCe359772e7",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      UniSwapV3: {
        name: "UniSwapV3",
        router: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
        factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
        version: 'v3',
        pairFunctionAbi: "function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)",
        pairEventAbi: "PoolCreated(address,address,uint24,int24,address)",
        hasFeePair: true,
        fee: [100, 500, 3000, 10000]
      },
      SushiSwap: {
        name: "SushiSwap",
        router: "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
        factory: "0xc35DADB65012eC5796536bD9864eD8773aBc74C4",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      }
    },
    defaultDex: 'Camelot'
  },

  polygon: {
    chainId: 137,
    name: 'Polygon',
    symbol: 'MATIC',
    type: 'EVM',
    decimals: 18,
    scanner: "https://polygonscan.com",
    coingeckoId: 'matic-network',
    currency: {
      MATIC: {
        name: "MATIC",
        decimals: 18,
        address: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270"
      },
      USDT: {
        name: "USDT",
        decimals: 6,
        address: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F"
      },
      USDC: {
        name: "USDC",
        decimals: 6,
        address: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174"
      },
      DAI: {
        name: "DAI",
        decimals: 18,
        address: "0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063"
      }
    },
    dex: {
      QuickSwap: {
        name: "QuickSwap",
        router: "0xa5E0829CaCEd8fFDD4De3c43696c57F7D7A678ff",
        factory: "0x5757371414417b8C6CAad45bAeF941aBc7d3Ab32",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      QuickSwapV3: {
        name: "QuickSwapV3",
        router: "0xf5b509bB0909a69B1c207E495f687a596C168E12",
        factory: "0x411b0fAcC3489691f28ad58c47006AF5E3Ab3A28",
        version: 'v3',
        pairFunctionAbi: "function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)",
        pairEventAbi: "PoolCreated(address,address,uint24,int24,address)",
        hasFeePair: true,
        fee: [100, 500, 3000, 10000]
      },
      SushiSwap: {
        name: "SushiSwap",
        router: "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
        factory: "0xc35DADB65012eC5796536bD9864eD8773aBc74C4",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      ApeSwap: {
        name: "ApeSwap",
        router: "0xC0788A3aD43d79aa53B09c2EaCc313A787d1d607",
        factory: "0xCf083Be4164828f00cAE704EC15a36D711491284",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      UniSwapV3: {
        name: "UniSwapV3",
        router: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
        factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
        version: 'v3',
        pairFunctionAbi: "function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)",
        pairEventAbi: "PoolCreated(address,address,uint24,int24,address)",
        hasFeePair: true,
        fee: [100, 500, 3000, 10000]
      }
    },
    defaultDex: 'QuickSwap'
  },

  base: {
    chainId: 8453,
    name: 'Base',
    symbol: 'ETH',
    type: 'EVM',
    decimals: 18,
    scanner: "https://basescan.org",
    coingeckoId: 'ethereum',
    currency: {
      ETH: {
        name: "ETH",
        decimals: 18,
        address: "0x4200000000000000000000000000000000000006"
      },
      USDT: {
        name: "USDT",
        decimals: 6,
        address: "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2"
      },
      USDC: {
        name: "USDC",
        decimals: 6,
        address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
      },
      DAI: {
        name: "DAI",
        decimals: 18,
        address: "0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb"
      }
    },
    dex: {
      // UniswapV4 - Latest Uniswap version
      UniSwapV4: {
        name: "UniSwapV4",
        router: "0x6fF5693b99212Da76ad316178A184AB56D299b43",
        poolManager: "0x498581fF718922c3f8e6A244956aF099B2652b2b",
        quoter: "0x0d5e0F971ED27FBfF6c2837bf31316121532048D",
        version: 'v4',
        hasFeePair: true,
        fee: [100, 500, 3000, 10000]
      },
      // Aerodrome - THE dominant DEX on Base (highest volume)
      Aerodrome: {
        name: "Aerodrome",
        router: "0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43",
        factory: "0x420DD381b31aEf6683db6B902084cB0FFECe40Da",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB, bool stable) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,bool,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      // BaseSwap - Popular V2 DEX
      BaseSwap: {
        name: "BaseSwap",
        router: "0x327Df1E6de05895d2ab08513aaDD9313Fe505d86",
        factory: "0xFDa619b6d20975be80A10332dD78a927cd4c0455",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      UniSwapV2: {
        name: "UniSwapV2",
        router: "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
        factory: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      UniSwapV3: {
        name: "UniSwapV3",
        router: "0x2626664c2603336E57B271c5C0b26F421741e481",
        factory: "0x33128a8fC17869897dcE68Ed026d694621f6FDfD",
        version: 'v3',
        pairFunctionAbi: "function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)",
        pairEventAbi: "PoolCreated(address,address,uint24,int24,address)",
        hasFeePair: true,
        fee: [100, 500, 3000, 10000]
      },
      SushiSwap: {
        name: "SushiSwap",
        router: "0x0389879e0156033202C44BF784ac18fC02edeE4f",
        factory: "0x71524B4f93c58fcbF659783284E38825f0622859",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      // AlienBase - Another popular Base DEX
      AlienBase: {
        name: "AlienBase",
        router: "0x8c1A3cF8f83074169FE5D7aD50B978e1cD6b37c7",
        factory: "0x3E84D913803b02A4a7f027165E8cA42C14C0FdE7",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      }
    },
    defaultDex: 'Aerodrome'  // Aerodrome has highest volume on Base
  },

  avalanche: {
    chainId: 43114,
    name: 'Avalanche',
    symbol: 'AVAX',
    type: 'EVM',
    decimals: 18,
    scanner: "https://snowscan.xyz",
    coingeckoId: 'avalanche-2',
    currency: {
      AVAX: {
        name: "AVAX",
        decimals: 18,
        address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7"
      },
      USDT: {
        name: "USDT",
        decimals: 6,
        address: "0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7"
      },
      USDC: {
        name: "USDC",
        decimals: 6,
        address: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E"
      },
      DAI: {
        name: "DAI",
        decimals: 18,
        address: "0xd586E7F844cEa2F87f50152665BCbc2C279D8d70"
      }
    },
    dex: {
      TraderJoe: {
        name: "TraderJoe",
        router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4",
        factory: "0x9Ad6C38BE94206cA50bb0d90783181662f0Cfa10",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      TraderJoeLB: {
        name: "TraderJoeLB",
        router: "0xb4315e873dBcf96Ffd0acd8EA43f689D8c20fB30",
        factory: "0x8e42f2F4101563bF679975178e880FD87d3eFd4e",
        version: 'lb',
        pairFunctionAbi: "function getLBPairInformation(address tokenA, address tokenB, uint256 binStep) external view returns (tuple(uint16 binStep, address LBPair, bool createdByOwner, bool ignoredForRouting))",
        pairEventAbi: "LBPairCreated(address,address,uint256,address,uint256)",
        hasFeePair: true,
        fee: [1, 5, 10, 15, 20, 25]
      },
      Pangolin: {
        name: "Pangolin",
        router: "0xE54Ca86531e17Ef3616d22Ca28b0D458b6C89106",
        factory: "0xefa94DE7a4656D787667C749f7E1223D71E9FD88",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      },
      UniSwapV3: {
        name: "UniSwapV3",
        router: "0xbb00FF08d01D300023C629E8fFfFcb65A5a578cE",
        factory: "0x740b1c1de25031C31FF4fC9A62f554A55cdC1baD",
        version: 'v3',
        pairFunctionAbi: "function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)",
        pairEventAbi: "PoolCreated(address,address,uint24,int24,address)",
        hasFeePair: true,
        fee: [100, 500, 3000, 10000]
      },
      SushiSwap: {
        name: "SushiSwap",
        router: "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
        factory: "0xc35DADB65012eC5796536bD9864eD8773aBc74C4",
        version: 'v2',
        pairFunctionAbi: "function getPair(address tokenA, address tokenB) external view returns (address pair)",
        pairEventAbi: "PairCreated(address,address,address,uint256)",
        hasFeePair: false,
        fee: null
      }
    },
    defaultDex: 'TraderJoe'
  },

  solana: {
    chainId: null,
    name: 'Solana',
    symbol: 'SOL',
    type: 'SOLANA',
    decimals: 9,
    scanner: "https://solscan.io",
    coingeckoId: 'solana',
    currency: {
      SOL: {
        name: "SOL",
        decimals: 9,
        address: "So11111111111111111111111111111111111111112"
      },
      USDC: {
        name: "USDC",
        decimals: 6,
        address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
      },
      USDT: {
        name: "USDT",
        decimals: 6,
        address: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"
      }
    },
    dex: {
      Jupiter: {
        name: "Jupiter",
        api: "https://quote-api.jup.ag/v6",
        version: 'aggregator'
      },
      Raydium: {
        name: "Raydium",
        api: "https://api.raydium.io",
        version: 'amm'
      }
    },
    defaultDex: 'Jupiter'
  },

  // Common addresses
  extra: {
    dead: '0x000000000000000000000000000000000000dead',
    zero: '0x0000000000000000000000000000000000000000'
  }
};
