/**
 * EVM Trading Scripts
 * 
 * Main entry point for EVM trading.
 * Uses RouterFactory to select and use the appropriate DEX router.
 * 
 * Supported:
 * - Uniswap V2 and forks (PancakeSwap, SushiSwap, QuickSwap, etc.)
 * - Uniswap V3 and forks (PancakeSwap V3)
 * - TraderJoe LB (Avalanche)
 */

const routerFactory = require('./routerFactory');
const chainsConfig = require('../../config/chains');
const ethers = require('ethers');

// Re-export router factory methods (bound to instance)
const getProvider = (chain) => routerFactory.getProvider(chain);
const getBroadcastProvider = (chain) => routerFactory.getBroadcastProvider(chain);
const getChainConfig = (chain) => routerFactory.getChainConfig(chain);
const getWethAddress = (chain) => routerFactory.getWethAddress(chain);
const getAvailableDexes = (chain) => routerFactory.getAvailableDexes(chain);
const getGasPrice = (chain) => routerFactory.getGasPrice(chain);
const estimateGas = (chain, tx) => routerFactory.estimateGas(chain, tx);
const getBestQuote = (...args) => routerFactory.getBestQuote(...args);
const broadcastTransaction = (chain, signedTx) => routerFactory.broadcastTransaction(chain, signedTx);
const getTransactionStatus = (chain, txHash) => routerFactory.getTransactionStatus(chain, txHash);

/**
 * Build BUY transaction (Native -> Token)
 * If quoteToken is provided and it's not the native wrapped token,
 * we need to do a multi-hop swap: Native -> QuoteToken -> Token
 */
async function buildBuyTransaction({
  chain,
  walletAddress,
  tokenAddress,
  amountIn,
  slippage = 1,
  dexName = null,
  quoteToken = null, // { address, symbol } - for multi-hop
  pairAddress = null, // Direct pair address from DexScreener
}) {
  console.log(`\n[EVM] Building BUY transaction on ${chain}...`);
  console.log(`  Token: ${tokenAddress}`);
  console.log(`  Amount: ${amountIn} ${chainsConfig[chain]?.symbol || 'native'}`);
  console.log(`  Slippage: ${slippage}%`);
  if (dexName) console.log(`  DEX: ${dexName}`);
  if (quoteToken) console.log(`  Quote Token: ${quoteToken.symbol} (multi-hop)`);
  if (pairAddress) console.log(`  Pair Address: ${pairAddress}`);
  
  const result = await routerFactory.buildBuyTransaction({
    chain,
    walletAddress,
    tokenAddress,
    amountIn,
    slippage,
    dexName,
    quoteToken,
    pairAddress,
  });
  
  console.log(`[EVM] Quote: ${result.quote.amountInFormatted} -> ${result.quote.expectedOut} tokens`);
  console.log(`[EVM] Router: ${result.quote.router} (${result.quote.dexType})`);
  if (result.quote.path) console.log(`[EVM] Path: ${result.quote.path.join(' -> ')}`);
  
  return result;
}

/**
 * Build SELL transaction (Token -> Native)
 * If quoteToken is provided and it's not the native wrapped token,
 * we need to do a multi-hop swap: Token -> QuoteToken -> Native
 */
async function buildSellTransaction({
  chain,
  walletAddress,
  tokenAddress,
  amountIn,
  tokenDecimals = 18,
  slippage = 1,
  dexName = null,
  quoteToken = null, // { address, symbol } - for multi-hop
  pairAddress = null, // Direct pair address if known
}) {
  console.log(`\n[EVM] Building SELL transaction on ${chain}...`);
  console.log(`  Token: ${tokenAddress}`);
  console.log(`  Amount: ${amountIn} tokens`);
  console.log(`  Slippage: ${slippage}%`);
  if (dexName) console.log(`  DEX: ${dexName}`);
  if (quoteToken) console.log(`  Quote Token: ${quoteToken.symbol} (multi-hop sell)`);
  if (pairAddress) console.log(`  Pair: ${pairAddress}`);

  const result = await routerFactory.buildSellTransaction({
    chain,
    walletAddress,
    tokenAddress,
    amountIn,
    tokenDecimals,
    slippage,
    dexName,
    quoteToken,
    pairAddress,
  });

  console.log(`[EVM] Needs approval: ${result.needsApproval}`);
  console.log(`[EVM] Quote: ${amountIn} tokens -> ${result.quote.expectedOutFormatted || result.quote.expectedOut} native`);
  console.log(`[EVM] Router: ${result.quote.router} (${result.quote.dexType})`);
  if (result.quote.isMultiHop) console.log(`[EVM] Multi-hop: Yes`);

  return result;
}

/**
 * Build fee transfer transaction
 */
function buildFeeTransfer({
  chain,
  treasuryAddress,
  feeAmount,
}) {
  const config = chainsConfig[chain];
  if (!config) {
    throw new Error(`Unsupported chain: ${chain}`);
  }
  
  // Use toFixed(18) to avoid scientific notation for small numbers
  const feeAmountStr = typeof feeAmount === 'number'
    ? feeAmount.toFixed(18)
    : parseFloat(feeAmount).toFixed(18);
  const feeAmountWei = ethers.parseEther(feeAmountStr);
  
  return {
    type: 'fee',
    transaction: {
      to: treasuryAddress,
      value: feeAmountWei.toString(),
      data: '0x',
      chainId: config.chainId,
      gasLimit: '21000',
    },
  };
}

/**
 * Check token allowance
 */
async function checkAllowance({
  chain,
  tokenAddress,
  walletAddress,
  spenderAddress = null,
  dexName = null,
}) {
  const router = await routerFactory.getRouter(chain, dexName);
  return router.checkAllowance(tokenAddress, walletAddress, spenderAddress);
}

/**
 * Get token info
 */
async function getTokenInfo(chain, tokenAddress) {
  const provider = routerFactory.getProvider(chain);
  
  const ERC20_ABI = [
    'function name() view returns (string)',
    'function symbol() view returns (string)',
    'function decimals() view returns (uint8)',
  ];
  
  const token = new ethers.Contract(tokenAddress, ERC20_ABI, provider);
  
  try {
    const [name, symbol, decimals] = await Promise.all([
      token.name(),
      token.symbol(),
      token.decimals(),
    ]);
    
    return { address: tokenAddress, name, symbol, decimals: Number(decimals) };
  } catch (error) {
    console.error(`[EVM] Error getting token info:`, error.message);
    return null;
  }
}

/**
 * Get current nonce for address
 */
async function getNonce(chain, walletAddress) {
  const provider = routerFactory.getProvider(chain);
  return await provider.getTransactionCount(walletAddress, 'pending');
}

/**
 * Get native balance
 */
async function getNativeBalance(chain, walletAddress) {
  const provider = routerFactory.getProvider(chain);
  const balance = await provider.getBalance(walletAddress);
  
  return {
    balance: balance.toString(),
    balanceFormatted: ethers.formatEther(balance),
  };
}

/**
 * Get token balance
 */
async function getTokenBalance(chain, tokenAddress, walletAddress) {
  console.log(`[EVM] Getting token balance...`);
  console.log(`  Chain: ${chain}`);
  console.log(`  Token: ${tokenAddress}`);
  console.log(`  Wallet: ${walletAddress}`);

  const provider = routerFactory.getProvider(chain);

  const ERC20_ABI = [
    'function balanceOf(address) view returns (uint256)',
    'function decimals() view returns (uint8)',
    'function symbol() view returns (string)',
  ];

  const token = new ethers.Contract(tokenAddress, ERC20_ABI, provider);

  try {
    const [balance, decimals, symbol] = await Promise.all([
      token.balanceOf(walletAddress),
      token.decimals(),
      token.symbol(),
    ]);

    console.log(`[EVM] Token balance result:`);
    console.log(`  Raw balance: ${balance.toString()}`);
    console.log(`  Decimals: ${decimals}`);
    console.log(`  Symbol: ${symbol}`);
    console.log(`  Formatted: ${ethers.formatUnits(balance, decimals)}`);

    return {
      balance: balance.toString(),
      balanceFormatted: ethers.formatUnits(balance, decimals),
      decimals: Number(decimals),
      symbol,
    };
  } catch (error) {
    console.error(`[EVM] Error getting token balance:`, error.message);
    return null;
  }
}

// ============ EXPORTS ============
module.exports = {
  // Main functions
  buildBuyTransaction,
  buildSellTransaction,
  buildFeeTransfer,
  checkAllowance,
  
  // Info functions
  getTokenInfo,
  getNonce,
  getNativeBalance,
  getTokenBalance,
  
  // From router factory
  getProvider,
  getBroadcastProvider,
  getChainConfig: (chain) => chainsConfig[chain],
  getWethAddress: (chain) => routerFactory.getWethAddress(chain),
  getAvailableDexes: (chain) => routerFactory.getAvailableDexes(chain),
  getGasPrice: (chain) => routerFactory.getGasPrice(chain),
  getBestQuote: (params) => routerFactory.getBestQuote(params),
  broadcastTransaction: (chain, signedTx) => routerFactory.broadcastTransaction(chain, signedTx),
  getTransactionStatus: (chain, txHash) => routerFactory.getTransactionStatus(chain, txHash),
  
  // Router factory direct access
  routerFactory,
};
