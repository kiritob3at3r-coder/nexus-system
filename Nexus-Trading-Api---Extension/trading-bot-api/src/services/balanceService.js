const logger = require('../utils/logger');
const ethers = require('ethers');
const { getChainConfig, getEnabledChains, isSolanaChain } = require('./chainConfigService');
const { getPriceForChain, getAllPrices } = require('./priceCacheService');
const cacheService = require('./cacheService');

// Lazy load Solana trading to avoid circular deps
let solanaTrading = null;
const getSolanaTrading = () => {
  if (!solanaTrading) {
    solanaTrading = require('../scripts/solana');
  }
  return solanaTrading;
};

// ERC-20 ABI (minimal for balance checking)
const ERC20_ABI = [
  'function balanceOf(address owner) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function name() view returns (string)',
  'function allowance(address owner, address spender) view returns (uint256)'
];

// Provider cache (shared across calls)
const providerCache = new Map();

// ============ GET PROVIDER ============
function getProvider(chainName) {
  // Use cached provider to avoid connection overhead
  if (providerCache.has(chainName)) {
    return providerCache.get(chainName);
  }

  const config = getChainConfig(chainName);
  if (!config || !config.rpc) {
    throw new Error(`No RPC configured for chain: ${chainName}`);
  }

  const provider = new ethers.JsonRpcProvider(config.rpc);
  providerCache.set(chainName, provider);
  return provider;
}

// ============ GET NATIVE BALANCE ============
async function getNativeBalance(address, chainName) {
  try {
    const chainConfig = getChainConfig(chainName);
    if (!chainConfig) throw new Error(`Unknown chain: ${chainName}`);

    const provider = getProvider(chainName);
    
    // Add timeout to prevent hanging (10 seconds)
    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('RPC timeout')), 10000)
    );
    
    const balancePromise = provider.getBalance(address);
    const balance = await Promise.race([balancePromise, timeoutPromise]);
    
    const formattedBalance = ethers.formatEther(balance);

    // Get price from cache
    const priceData = getPriceForChain(chainName);

    return {
      chain: chainName,
      coin: chainConfig.symbol,
      balance: parseFloat(formattedBalance),
      balanceWei: balance.toString(),
      decimals: chainConfig.decimals,
      priceUsd: priceData?.usd || 0,
      usdValue: parseFloat(formattedBalance) * (priceData?.usd || 0)
    };
  } catch (error) {
    logger.error('Error getting native balance', error);
    const chainConfig = getChainConfig(chainName);
    return {
      chain: chainName,
      coin: chainConfig?.symbol || 'UNKNOWN',
      balance: 0,
      error: error.message
    };
  }
}

// ============ GET TOKEN BALANCE ============
async function getTokenBalance(tokenAddress, walletAddress, chainName) {
  try {
    const chainConfig = getChainConfig(chainName);
    if (!chainConfig) throw new Error(`Unknown chain: ${chainName}`);

    const provider = getProvider(chainName);
    const contract = new ethers.Contract(tokenAddress, ERC20_ABI, provider);

    const [balance, decimals, symbol, name] = await Promise.all([
      contract.balanceOf(walletAddress),
      contract.decimals(),
      contract.symbol(),
      contract.name()
    ]);

    const formattedBalance = ethers.formatUnits(balance, decimals);

    return {
      chain: chainName,
      tokenAddress,
      symbol,
      name,
      balance: parseFloat(formattedBalance),
      decimals: Number(decimals),
      balanceRaw: balance.toString()
    };
  } catch (error) {
    logger.error('Error getting token balance', error);
    return null;
  }
}

// ============ CHECK TOKEN ALLOWANCE ============
async function getTokenAllowance(tokenAddress, ownerAddress, spenderAddress, chainName) {
  try {
    const provider = getProvider(chainName);
    const contract = new ethers.Contract(tokenAddress, ERC20_ABI, provider);
    
    const allowance = await contract.allowance(ownerAddress, spenderAddress);
    
    return {
      allowance: allowance.toString(),
      hasAllowance: allowance > 0n,
      isUnlimited: allowance >= ethers.MaxUint256 / 2n
    };
  } catch (error) {
    logger.error('Error getting allowance', error);
    return { allowance: '0', hasAllowance: false, error: error.message };
  }
}

// ============ GET ALL NATIVE BALANCES ============
async function getAllNativeBalances(address, chainsToCheck = null) {
  // Use enabled chains or provided list
  const chains = chainsToCheck || getEnabledChains().filter(c => c !== 'solana'); // Solana handled separately
  
  const balances = await Promise.all(
    chains.map(chain => getNativeBalance(address, chain))
  );

  return balances.reduce((acc, balance) => {
    acc[balance.chain] = balance;
    return acc;
  }, {});
}

// ============ CALCULATE TOTAL BALANCE ============
async function getWalletTotalBalance(address, walletType = 'EVM') {
  try {
    const startTime = Date.now();

    // Get prices from cache (already updated by cron)
    const prices = getAllPrices();
    
    if (walletType === 'SOLANA') {
      // Fetch Solana balance using solana trading module
      try {
        const solana = getSolanaTrading();
        const solBalance = await solana.getSolBalance(address);
        const balance = parseFloat(solBalance.balanceSol) || 0;
        const priceUsd = prices.solana?.usd || 0;
        const usdValue = balance * priceUsd;

        return {
          address,
          chainBalances: {
            solana: {
              native: { coin: 'SOL', balance, priceUsd, usdValue },
              tokens: [],
              totalUsd: usdValue
            }
          },
          totalUsdValue: parseFloat(usdValue.toFixed(2)),
          lastUpdated: new Date(),
          pricesFetched: true
        };
      } catch (error) {
        logger.error('Error fetching Solana balance', error);
        return {
          address,
          chainBalances: {
            solana: {
              native: { coin: 'SOL', balance: 0, priceUsd: prices.solana?.usd || 0, usdValue: 0 },
              tokens: [],
              totalUsd: 0,
              error: error.message
            }
          },
          totalUsdValue: 0,
          lastUpdated: new Date(),
          pricesFetched: true
        };
      }
    }
    
    // Get all native balances for EVM chains
    const nativeBalances = await getAllNativeBalances(address);
    logger.debug('Fetched native balances', { duration: Date.now() - startTime });

    // Calculate chain totals (prices already included from getNativeBalance)
    const chainBalances = {};
    let totalUsdValue = 0;

    for (const [chain, balance] of Object.entries(nativeBalances)) {
      const usdValue = balance.usdValue || 0;

      chainBalances[chain] = {
        native: {
          coin: balance.coin,
          balance: balance.balance,
          priceUsd: balance.priceUsd || 0,
          usdValue: usdValue
        },
        tokens: [],
        totalUsd: usdValue
      };

      totalUsdValue += usdValue;
    }

    return {
      address,
      chainBalances,
      totalUsdValue: parseFloat(totalUsdValue.toFixed(2)),
      lastUpdated: new Date(),
      pricesFetched: Object.keys(prices).length > 0
    };
  } catch (error) {
    logger.error('Error calculating total balance', error);
    throw error;
  }
}

// ============ GET BALANCE WITH CACHE ============
async function getWalletBalanceWithCache(wallet, forceRefresh = false) {
  try {
    const now = new Date();
    
    // Check if cache is valid (15 minutes)
    const cacheValid = 
      wallet.cacheExpiry && 
      wallet.cacheExpiry > now && 
      !forceRefresh;

    if (cacheValid && wallet.chainBalances) {
      return {
        ...wallet.chainBalances,
        totalUsdValue: wallet.totalPortfolioUsd,
        cached: true,
        cacheExpiry: wallet.cacheExpiry
      };
    }

    // Fetch fresh data
    const balances = await getWalletTotalBalance(wallet.address, wallet.type);

    // Update cache
    wallet.chainBalances = balances.chainBalances;
    wallet.totalPortfolioUsd = balances.totalUsdValue;
    wallet.cacheExpiry = new Date(now.getTime() + 15 * 60 * 1000); // 15 minutes

    await wallet.save();

    return {
      ...balances,
      cached: false,
      cacheExpiry: wallet.cacheExpiry
    };
  } catch (error) {
    logger.error('Error getting wallet balance with cache', error);
    
    // Return cached data even if expired (fallback)
    if (wallet.chainBalances) {
      return {
        ...wallet.chainBalances,
        totalUsdValue: wallet.totalPortfolioUsd,
        cached: true,
        cacheExpiry: wallet.cacheExpiry,
        error: 'Using cached data (fresh fetch failed)'
      };
    }

    throw error;
  }
}

// ============ ESTIMATE GAS COST ============
async function estimateGasCost(chainName, gasLimit = 300000) {
  try {
    const provider = getProvider(chainName);

    // Check cache first
    let feeData = await cacheService.getGasPrice(chainName);
    if (!feeData) {
      feeData = await provider.getFeeData();
      // Cache for future calls
      await cacheService.setGasPrice(chainName, {
        gasPrice: feeData.gasPrice?.toString(),
        maxFeePerGas: feeData.maxFeePerGas?.toString(),
        maxPriorityFeePerGas: feeData.maxPriorityFeePerGas?.toString(),
      });
    }

    const gasPrice = BigInt(feeData.gasPrice || feeData.maxFeePerGas || 0);
    const gasCostWei = gasPrice * BigInt(gasLimit);
    const gasCostNative = parseFloat(ethers.formatEther(gasCostWei));

    const priceData = getPriceForChain(chainName);
    const gasCostUsd = gasCostNative * (priceData?.usd || 0);

    return {
      gasLimit,
      gasPrice: gasPrice.toString(),
      gasCostNative,
      gasCostUsd,
      chain: chainName,
      feeData // Include full fee data for reuse
    };
  } catch (error) {
    logger.error('Error estimating gas', error);
    return { gasLimit, gasCostNative: 0, gasCostUsd: 0, error: error.message };
  }
}

// ============ VALIDATE SUFFICIENT BALANCE ============
// OPTIMIZED: Runs balance fetch and gas estimation in parallel
async function validateSufficientBalance(address, chainName, amountNeeded, includeGas = true) {
  // Handle Solana separately
  if (isSolanaChain(chainName)) {
    try {
      const solana = getSolanaTrading();
      const solBalance = await solana.getSolBalance(address);
      const balance = parseFloat(solBalance.balanceSol) || 0;
      // Solana priority fee is much smaller (~0.00005 SOL)
      const gasCostEstimate = includeGas ? 0.001 : 0; // Conservative estimate
      const totalNeeded = parseFloat(amountNeeded) + gasCostEstimate;
      const hasSufficient = balance >= totalNeeded;

      return {
        hasSufficient,
        balance,
        amountNeeded: parseFloat(amountNeeded),
        gasCostEstimate,
        totalNeeded,
        shortfall: hasSufficient ? 0 : totalNeeded - balance,
        feeData: null
      };
    } catch (error) {
      logger.error('Error validating Solana balance', error);
      return {
        hasSufficient: false,
        balance: 0,
        amountNeeded: parseFloat(amountNeeded),
        gasCostEstimate: 0,
        totalNeeded: parseFloat(amountNeeded),
        shortfall: parseFloat(amountNeeded),
        error: error.message
      };
    }
  }

  // EVM chains
  // Run both operations in parallel for speed
  const [balance, gasCost] = await Promise.all([
    getNativeBalance(address, chainName),
    includeGas ? estimateGasCost(chainName) : Promise.resolve({ gasCostNative: 0 })
  ]);

  const totalNeeded = parseFloat(amountNeeded) + gasCost.gasCostNative;
  const hasSufficient = balance.balance >= totalNeeded;

  return {
    hasSufficient,
    balance: balance.balance,
    amountNeeded: parseFloat(amountNeeded),
    gasCostEstimate: gasCost.gasCostNative,
    totalNeeded,
    shortfall: hasSufficient ? 0 : totalNeeded - balance.balance,
    feeData: gasCost.feeData // Pass through cached fee data
  };
}

// ============ EXPORT FUNCTIONS ============
module.exports = {
  getProvider,
  getNativeBalance,
  getTokenBalance,
  getTokenAllowance,
  getAllNativeBalances,
  getWalletTotalBalance,
  getWalletBalanceWithCache,
  estimateGasCost,
  validateSufficientBalance,
  ERC20_ABI
};