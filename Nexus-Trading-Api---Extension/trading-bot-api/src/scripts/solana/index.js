/**
 * Solana Trading Scripts
 *
 * Handles trading on Solana using PumpPortal API:
 * - Supports Raydium, Raydium CPMM, pump.fun, and more
 * - Free API, no API key required
 * - Uses DexScreener data to determine pool type
 *
 * Solana transactions are different from EVM:
 * - Uses versioned transactions
 * - Requires recent blockhash
 * - Different signing mechanism (ed25519)
 *
 * RPC Fallback: Uses multiple RPCs and automatically switches on 429/errors
 */

const {
  Connection,
  PublicKey,
  VersionedTransaction,
  Transaction,
  LAMPORTS_PER_SOL,
  ComputeBudgetProgram
} = require('@solana/web3.js');
const axios = require('axios');
const logger = require('../../utils/logger');

// ============ CONFIGURATION ============
const getConfig = () => ({
  // PumpPortal API - free, supports raydium, pump.fun, etc.
  pumpPortalApi: 'https://pumpportal.fun/api/trade-local',
  // Jupiter Swap API v2 - meta-aggregator, routes through ALL Solana DEXs
  jupiterApi: 'https://api.jup.ag/swap/v2',
  jupiterApiKey: process.env.JUPITER_API_KEY || 'jup_74d4a380f080d7c26f77551830ca0029510e464b81f443b5ccf641fc4f39ab8d',
  // Priority fee in SOL
  priorityFee: parseFloat(process.env.SOLANA_PRIORITY_FEE) || 0.0001,
  // Common token addresses
  NATIVE_SOL: 'So11111111111111111111111111111111111111112', // Wrapped SOL mint
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
});

// ============ RPC FALLBACK SYSTEM ============
// Load all Solana RPCs from environment
function loadRpcEndpoints() {
  const rpcs = [];

  // Primary RPC
  const primary = process.env.RPC_SOLANA;
  if (primary) rpcs.push(primary);

  // Fallback RPCs (RPC_SOLANA_1, RPC_SOLANA_2, etc.)
  for (let i = 1; i <= 10; i++) {
    const rpc = process.env[`RPC_SOLANA_${i}`];
    if (rpc) rpcs.push(rpc);
  }

  // Default fallback if no RPCs configured
  if (rpcs.length === 0) {
    rpcs.push('https://api.mainnet-beta.solana.com');
  }

  return rpcs;
}

// RPC state management
const rpcState = {
  endpoints: null,
  currentIndex: 0,
  connections: new Map(), // Cache connections per endpoint
  failedEndpoints: new Set(), // Track temporarily failed endpoints
  lastFailTime: new Map(), // Track when endpoint failed (for retry after cooldown)
};

// Cooldown period before retrying a failed endpoint (5 minutes)
const FAILED_ENDPOINT_COOLDOWN = 5 * 60 * 1000;

function getEndpoints() {
  if (!rpcState.endpoints) {
    rpcState.endpoints = loadRpcEndpoints();
    logger.info('[SOLANA] Loaded RPC endpoints', {
      count: rpcState.endpoints.length,
      endpoints: rpcState.endpoints.map(e => e.substring(0, 40) + '...')
    });
  }
  return rpcState.endpoints;
}

function getCurrentRpcUrl() {
  const endpoints = getEndpoints();
  return endpoints[rpcState.currentIndex] || endpoints[0];
}

function getConnectionForEndpoint(rpcUrl) {
  if (!rpcState.connections.has(rpcUrl)) {
    rpcState.connections.set(rpcUrl, new Connection(rpcUrl, {
      commitment: 'confirmed',
    }));
  }
  return rpcState.connections.get(rpcUrl);
}

function getConnection() {
  return getConnectionForEndpoint(getCurrentRpcUrl());
}

function switchToNextRpc(failedUrl, error) {
  const endpoints = getEndpoints();

  // Mark current endpoint as failed
  rpcState.failedEndpoints.add(failedUrl);
  rpcState.lastFailTime.set(failedUrl, Date.now());

  // Clear failed endpoints that have passed cooldown
  const now = Date.now();
  for (const [url, failTime] of rpcState.lastFailTime.entries()) {
    if (now - failTime > FAILED_ENDPOINT_COOLDOWN) {
      rpcState.failedEndpoints.delete(url);
      rpcState.lastFailTime.delete(url);
    }
  }

  // Find next available endpoint
  const startIndex = rpcState.currentIndex;
  let attempts = 0;

  do {
    rpcState.currentIndex = (rpcState.currentIndex + 1) % endpoints.length;
    attempts++;

    // If we've tried all endpoints, clear failed set and start over
    if (attempts >= endpoints.length) {
      logger.warn('[SOLANA] All RPCs failed, resetting failed list');
      rpcState.failedEndpoints.clear();
      rpcState.lastFailTime.clear();
      break;
    }
  } while (rpcState.failedEndpoints.has(endpoints[rpcState.currentIndex]));

  const newUrl = endpoints[rpcState.currentIndex];
  logger.info('[SOLANA] Switched RPC endpoint', {
    from: failedUrl.substring(0, 40) + '...',
    to: newUrl.substring(0, 40) + '...',
    reason: error?.message || 'Unknown error',
    failedCount: rpcState.failedEndpoints.size,
    totalEndpoints: endpoints.length
  });

  return newUrl;
}

// Helper to check if error is retryable (429, connection errors)
function isRetryableError(error) {
  if (!error) return false;
  const msg = error.message || '';
  return (
    msg.includes('429') ||
    msg.includes('Too many requests') ||
    msg.includes('rate limit') ||
    msg.includes('ECONNREFUSED') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('ENOTFOUND') ||
    msg.includes('socket hang up') ||
    msg.includes('network error')
  );
}

// Execute RPC call with automatic fallback
async function executeWithFallback(operation, operationName = 'RPC call') {
  const endpoints = getEndpoints();
  const maxAttempts = endpoints.length;
  let lastError = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const currentUrl = getCurrentRpcUrl();
    const connection = getConnectionForEndpoint(currentUrl);

    try {
      return await operation(connection);
    } catch (error) {
      lastError = error;

      if (isRetryableError(error)) {
        logger.warn(`[SOLANA] ${operationName} failed on RPC, trying next`, {
          attempt: attempt + 1,
          maxAttempts,
          error: error.message?.substring(0, 100)
        });
        switchToNextRpc(currentUrl, error);
      } else {
        // Non-retryable error, throw immediately
        throw error;
      }
    }
  }

  // All endpoints failed
  throw lastError || new Error('All Solana RPC endpoints failed');
}

// ============ PUMPPORTAL API HELPERS ============

/**
 * Map DexScreener dexId/labels to PumpPortal pool type
 * Supported pools: 'pump', 'raydium', 'pump-amm', 'launchlab', 'raydium-cpmm', 'bonk', 'auto'
 */
function mapDexToPool(dexId, labels = []) {
  const dex = (dexId || '').toLowerCase();
  const labelsLower = (labels || []).map(l => (l || '').toLowerCase());

  if (dex === 'pumpfun' || dex === 'pump') return 'pump';
  if (dex === 'pump-amm' || labelsLower.includes('pump-amm')) return 'pump-amm';
  if (dex === 'launchlab') return 'launchlab';
  if (dex === 'raydium' && labelsLower.includes('cpmm')) return 'raydium-cpmm';
  if (dex === 'raydium') return 'raydium';
  if (dex === 'bonk') return 'bonk';

  return 'auto';
}

/**
 * Build swap transaction via PumpPortal API
 * @param {Object} params
 * @param {string} params.publicKey - Wallet public key
 * @param {string} params.action - 'buy' or 'sell'
 * @param {string} params.mint - Token mint address
 * @param {number|string} params.amount - Amount in SOL (for buy) or tokens (for sell)
 * @param {boolean} params.denominatedInSol - true if amount is in SOL
 * @param {number} params.slippage - Slippage percentage (e.g., 10 for 10%)
 * @param {string} params.pool - Pool type: 'pump', 'raydium', 'raydium-cpmm', 'auto'
 */
async function getPumpPortalTransaction(params) {
  const config = getConfig();

  const requestBody = {
    publicKey: params.publicKey,
    action: params.action,
    mint: params.mint,
    amount: params.amount,
    denominatedInSol: params.denominatedInSol !== false ? "true" : "false", // API expects string
    slippage: Math.max(params.slippage || 10, 5), // minimum 5% slippage for Solana
    priorityFee: params.priorityFee || config.priorityFee,
    pool: params.pool || 'auto',
  };

  logger.info('[SOLANA] PumpPortal request', requestBody);

  try {
    // Request as arraybuffer to handle binary response properly
    const response = await axios.post(config.pumpPortalApi, requestBody, {
      responseType: 'arraybuffer'
    });

    // Convert to base64
    const base64Tx = Buffer.from(response.data).toString('base64');

    logger.info('[SOLANA] PumpPortal response', {
      rawLength: response.data.byteLength,
      base64Length: base64Tx.length,
      base64Preview: base64Tx.substring(0, 50)
    });

    return base64Tx;
  } catch (error) {
    // Log the actual error response from PumpPortal
    if (error.response) {
      // Response is arraybuffer, convert to string for error message
      let errData = error.response.data;
      if (errData instanceof ArrayBuffer || Buffer.isBuffer(errData)) {
        errData = Buffer.from(errData).toString('utf-8');
      }
      logger.error('[SOLANA] PumpPortal error response', {
        status: error.response.status,
        statusText: error.response.statusText,
        data: errData,
        requestBody
      });
      const errMsg = typeof errData === 'string' ? errData : (errData?.message || errData?.error || error.response.statusText || 'Unknown error');
      throw new Error(`PumpPortal: ${errMsg}`);
    }
    throw error;
  }
}

// ============ JUPITER SWAP API (FALLBACK) ============

/**
 * Build swap transaction via Jupiter Swap API v2
 * Routes through ALL Solana DEXs (Raydium, Orca, Meteora, PumpFun, etc.)
 *
 * @param {Object} params
 * @param {string} params.publicKey - Wallet public key
 * @param {string} params.inputMint - Input token mint
 * @param {string} params.outputMint - Output token mint
 * @param {number} params.amount - Amount in smallest units (lamports for SOL)
 * @param {number} params.slippage - Slippage in BPS (e.g., 1000 = 10%)
 * @returns {string} Base64 encoded transaction
 */
async function getJupiterSwapTransaction(params) {
  const config = getConfig();
  const headers = { 'x-api-key': config.jupiterApiKey };

  // Step 1: Get order (quote + assembled transaction)
  const queryParams = new URLSearchParams({
    inputMint: params.inputMint,
    outputMint: params.outputMint,
    amount: params.amount.toString(),
    taker: params.publicKey,
    slippageBps: params.slippage.toString(),
  });

  logger.info('[SOLANA] Jupiter /order request', {
    inputMint: params.inputMint.substring(0, 8) + '...',
    outputMint: params.outputMint.substring(0, 8) + '...',
    amount: params.amount,
    slippageBps: params.slippage,
    taker: params.publicKey.substring(0, 8) + '...',
  });

  const orderRes = await axios.get(`${config.jupiterApi}/order?${queryParams}`, { headers });

  if (!orderRes.data || !orderRes.data.transaction) {
    const errMsg = orderRes.data?.error || orderRes.data?.message || 'No transaction in Jupiter response';
    throw new Error(`Jupiter: ${errMsg}`);
  }

  const { transaction, requestId, outAmount } = orderRes.data;

  logger.info('[SOLANA] Jupiter /order response', {
    requestId,
    outAmount,
    txLength: transaction.length,
  });

  // Return base64 transaction + requestId for execute
  return { transaction, requestId, outAmount };
}

// ============ BUILD BUY TRANSACTION ============
/**
 * Build a buy transaction (SOL -> Token) via PumpPortal
 *
 * @param {Object} params
 * @param {string} params.walletAddress - Solana wallet address
 * @param {string} params.tokenAddress - Token mint address to buy
 * @param {string} params.amountIn - Amount in SOL (e.g., "0.1")
 * @param {number} params.slippage - Slippage in percentage (e.g., 10 for 10%)
 * @param {number} params.priorityFee - Optional priority fee in SOL
 * @param {string} params.dexId - Optional dexId from DexScreener (e.g., 'raydium', 'pumpfun')
 * @param {string[]} params.labels - Optional labels from DexScreener (e.g., ['CPMM'])
 */
async function buildBuyTx({ walletAddress, tokenAddress, amountIn, slippage, priorityFee, dexId, labels }) {
  const config = getConfig();

  const actualPriorityFee = priorityFee || config.priorityFee;
  logger.info('[SOLANA] Building buy transaction via PumpPortal', {
    wallet: walletAddress.substring(0, 8) + '...',
    token: tokenAddress.substring(0, 8) + '...',
    amount: amountIn,
    slippage,
    priorityFee: actualPriorityFee,
    dexId
  });

  try {
    // Determine pool type from DexScreener data
    const pool = mapDexToPool(dexId, labels);

    const txParams = {
      publicKey: walletAddress,
      action: 'buy',
      mint: tokenAddress,
      amount: parseFloat(amountIn),
      denominatedInSol: true,
      slippage: slippage || 10,
      priorityFee: priorityFee || config.priorityFee,
      pool,
    };

    let txData;
    let usedRouter = 'PumpPortal';

    // Try PumpPortal first (with pool fallbacks)
    try {
      txData = await getPumpPortalTransaction(txParams);
    } catch (firstErr) {
      const fallbacks = pool !== 'auto' ? ['auto'] : ['raydium-cpmm', 'raydium', 'pump'];
      let lastErr = firstErr;
      for (const fb of fallbacks) {
        try {
          logger.info('[SOLANA] Retrying PumpPortal with pool=' + fb);
          txData = await getPumpPortalTransaction({ ...txParams, pool: fb });
          txParams.pool = fb;
          break;
        } catch (retryErr) { lastErr = retryErr; }
      }

      // PumpPortal failed entirely → fall back to Jupiter
      if (!txData) {
        logger.info('[SOLANA] PumpPortal failed, falling back to Jupiter', {
          token: tokenAddress.substring(0, 12) + '...',
          dexId,
          lastError: lastErr.message?.substring(0, 80),
        });
        try {
          const amountLamports = Math.floor(parseFloat(amountIn) * LAMPORTS_PER_SOL);
          const slippageBps = (slippage || 10) * 100; // percent → bps
          const jupResult = await getJupiterSwapTransaction({
            publicKey: walletAddress,
            inputMint: config.NATIVE_SOL,
            outputMint: tokenAddress,
            amount: amountLamports,
            slippage: slippageBps,
          });
          txData = jupResult.transaction;
          usedRouter = 'Jupiter';
        } catch (jupErr) {
          logger.error('[SOLANA] Jupiter fallback also failed', { error: jupErr.message });
          throw lastErr; // throw original PumpPortal error
        }
      }
    }

    // Validate transaction data
    if (!txData || typeof txData !== 'string') {
      throw new Error('No transaction returned from swap router');
    }

    // Get blockhash info for confirmation tracking
    const blockhashInfo = await getRecentBlockhash();

    return {
      success: true,
      type: 'solana',
      transaction: {
        serializedTransaction: txData,
        lastValidBlockHeight: blockhashInfo?.lastValidBlockHeight,
        feePayer: walletAddress,
      },
      quote: {
        inputMint: config.NATIVE_SOL,
        outputMint: tokenAddress,
        amountIn: amountIn,
        amountInLamports: Math.floor(parseFloat(amountIn) * LAMPORTS_PER_SOL).toString(),
        slippage,
        pool: txParams.pool,
        dex: usedRouter,
      }
    };
  } catch (error) {
    logger.error('[SOLANA] Build buy tx failed', error);
    return {
      success: false,
      error: error.response?.data?.message || error.response?.data?.error || error.message
    };
  }
}

// ============ BUILD SELL TRANSACTION ============
/**
 * Build a sell transaction (Token -> SOL) via PumpPortal
 *
 * @param {Object} params
 * @param {string} params.walletAddress - Solana wallet address
 * @param {string} params.tokenAddress - Token mint address to sell
 * @param {string} params.amountIn - Amount of tokens to sell (in token units)
 * @param {number} params.slippage - Slippage in percentage (e.g., 10 for 10%)
 * @param {number} params.decimals - Token decimals (default 9) - used for conversion
 * @param {number} params.priorityFee - Optional priority fee in SOL
 * @param {string} params.dexId - Optional dexId from DexScreener
 * @param {string[]} params.labels - Optional labels from DexScreener
 * @param {string} params.sellPercentage - Optional percentage to sell (e.g., "100" for 100%)
 */
async function buildSellTx({ walletAddress, tokenAddress, amountIn, slippage, decimals = 9, priorityFee, dexId, labels, sellPercentage }) {
  const config = getConfig();

  const actualPriorityFee = priorityFee || config.priorityFee;
  logger.info('[SOLANA] Building sell transaction via PumpPortal', {
    wallet: walletAddress.substring(0, 8) + '...',
    token: tokenAddress.substring(0, 8) + '...',
    amount: amountIn,
    slippage,
    priorityFee: actualPriorityFee,
    dexId,
    sellPercentage
  });

  try {
    // Determine pool type from DexScreener data
    const pool = mapDexToPool(dexId, labels);

    // For PumpPortal sell, amount is in tokens (not SOL denominated)
    const tokenAmount = parseFloat(amountIn);

    const txParams = {
      publicKey: walletAddress,
      action: 'sell',
      mint: tokenAddress,
      amount: tokenAmount,
      denominatedInSol: false, // Selling tokens, not SOL
      slippage: slippage || 10,
      priorityFee: priorityFee || config.priorityFee,
      pool,
    };

    let txData;
    let usedRouter = 'PumpPortal';

    // Try PumpPortal first (with pool fallbacks)
    try {
      txData = await getPumpPortalTransaction(txParams);
    } catch (firstErr) {
      const fallbacks = pool !== 'auto' ? ['auto'] : ['raydium-cpmm', 'raydium', 'pump'];
      let lastErr = firstErr;
      for (const fb of fallbacks) {
        try {
          logger.info('[SOLANA] Retrying PumpPortal sell with pool=' + fb);
          txData = await getPumpPortalTransaction({ ...txParams, pool: fb });
          txParams.pool = fb;
          break;
        } catch (retryErr) { lastErr = retryErr; }
      }

      // PumpPortal failed entirely → fall back to Jupiter
      if (!txData) {
        logger.info('[SOLANA] PumpPortal sell failed, falling back to Jupiter', {
          token: tokenAddress.substring(0, 12) + '...',
          dexId,
          lastError: lastErr.message?.substring(0, 80),
        });
        try {
          const amountSmallest = Math.floor(tokenAmount * Math.pow(10, decimals));
          const slippageBps = (slippage || 10) * 100; // percent → bps
          const jupResult = await getJupiterSwapTransaction({
            publicKey: walletAddress,
            inputMint: tokenAddress,
            outputMint: config.NATIVE_SOL,
            amount: amountSmallest,
            slippage: slippageBps,
          });
          txData = jupResult.transaction;
          usedRouter = 'Jupiter';
        } catch (jupErr) {
          logger.error('[SOLANA] Jupiter sell fallback also failed', { error: jupErr.message });
          throw lastErr;
        }
      }
    }

    // Validate transaction data
    if (!txData || typeof txData !== 'string') {
      throw new Error('No transaction returned from swap router');
    }

    // Get blockhash info for confirmation tracking
    const blockhashInfo = await getRecentBlockhash();

    return {
      success: true,
      type: 'solana',
      transaction: {
        serializedTransaction: txData,
        lastValidBlockHeight: blockhashInfo?.lastValidBlockHeight,
        feePayer: walletAddress,
      },
      quote: {
        inputMint: tokenAddress,
        outputMint: config.NATIVE_SOL,
        amountIn: amountIn,
        amountInSmallestUnit: Math.floor(tokenAmount * Math.pow(10, decimals)).toString(),
        slippage,
        pool: txParams.pool,
        dex: usedRouter,
      }
    };
  } catch (error) {
    logger.error('[SOLANA] Build sell tx failed', error);
    return {
      success: false,
      error: error.response?.data?.message || error.response?.data?.error || error.message
    };
  }
}

// ============ BROADCAST TRANSACTION ============
/**
 * Broadcast a signed transaction
 *
 * @param {string} signedTransaction - Base64 encoded signed transaction
 * @param {Object} options - Broadcast options
 */
async function broadcastTx(signedTransaction, options = {}) {
  logger.info('[SOLANA] Broadcasting transaction...');

  try {
    // Decode the signed transaction
    const txBuffer = Buffer.from(signedTransaction, 'base64');

    // Use fallback system for broadcasting
    const result = await executeWithFallback(async (connection) => {
      let signature;
      let tx;

      // Step 1: Deserialize — try versioned first, fall back to legacy
      let isVersioned = false;
      try {
        tx = VersionedTransaction.deserialize(txBuffer);
        isVersioned = true;
      } catch (deserializeErr) {
        // Not a versioned transaction — try legacy
        tx = Transaction.from(txBuffer);
      }

      // Step 2: Send — use the correct method for the tx type
      if (isVersioned) {
        signature = await connection.sendTransaction(tx, {
          skipPreflight: options.skipPreflight || false,
          maxRetries: options.maxRetries || 3,
          preflightCommitment: 'confirmed'
        });
      } else {
        signature = await connection.sendRawTransaction(txBuffer, {
          skipPreflight: options.skipPreflight || false,
          maxRetries: options.maxRetries || 3,
          preflightCommitment: 'confirmed'
        });
      }

      logger.info('[SOLANA] Transaction sent', { signature });

      // Wait for confirmation using polling (not WebSocket - many RPCs don't support signatureSubscribe)
      if (options.waitForConfirmation !== false) {
        const confirmed = await pollForConfirmation(connection, signature, {
          maxAttempts: options.maxConfirmAttempts || 30,
          intervalMs: options.confirmIntervalMs || 2000,
          lastValidBlockHeight: options.lastValidBlockHeight
        });

        if (!confirmed.success) {
          throw new Error(confirmed.error || 'Transaction confirmation failed');
        }
      }

      return signature;
    }, 'broadcastTx');

    return {
      success: true,
      signature: result,
      explorerUrl: `https://solscan.io/tx/${result}`
    };
  } catch (error) {
    logger.error('[SOLANA] Broadcast failed', error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Poll for transaction confirmation (avoids WebSocket signatureSubscribe)
 * @param {Connection} connection - Solana connection
 * @param {string} signature - Transaction signature
 * @param {Object} options - Polling options
 */
async function pollForConfirmation(connection, signature, options = {}) {
  const maxAttempts = options.maxAttempts || 30;
  const intervalMs = options.intervalMs || 2000;
  const lastValidBlockHeight = options.lastValidBlockHeight;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      // Check if blockhash expired
      if (lastValidBlockHeight) {
        const currentHeight = await connection.getBlockHeight();
        if (currentHeight > lastValidBlockHeight) {
          return { success: false, error: 'Transaction expired (blockhash no longer valid)' };
        }
      }

      // Check signature status
      const status = await connection.getSignatureStatus(signature, {
        searchTransactionHistory: true
      });

      if (status && status.value) {
        const { confirmationStatus, err } = status.value;

        if (err) {
          return { success: false, error: `Transaction failed: ${JSON.stringify(err)}` };
        }

        // confirmed or finalized means success
        if (confirmationStatus === 'confirmed' || confirmationStatus === 'finalized') {
          logger.info('[SOLANA] Transaction confirmed', { signature, confirmationStatus, attempts: attempt + 1 });
          return { success: true, confirmationStatus };
        }
      }

      // Wait before next poll
      if (attempt < maxAttempts - 1) {
        await new Promise(resolve => setTimeout(resolve, intervalMs));
      }
    } catch (error) {
      // Log but continue polling on transient errors
      logger.warn('[SOLANA] Confirmation poll error', { attempt, error: error.message });
      if (attempt < maxAttempts - 1) {
        await new Promise(resolve => setTimeout(resolve, intervalMs));
      }
    }
  }

  // Timed out but transaction might still confirm
  logger.warn('[SOLANA] Confirmation polling timed out', { signature, maxAttempts });
  return { success: true, confirmationStatus: 'pending' }; // Return success - tx was sent, just not confirmed in time
}

// ============ PARSE TRANSACTION FOR SWAP AMOUNTS ============
/**
 * Parse a confirmed transaction to extract actual swap amounts
 *
 * @param {string} signature - Transaction signature
 * @param {string} walletAddress - User's wallet address
 * @param {string} tokenMint - Token mint address being traded
 * @returns {Object} { solAmount, tokenAmount } in smallest units (lamports/raw)
 */
async function getSwapAmounts(signature, walletAddress, tokenMint) {
  try {
    return await executeWithFallback(async (connection) => {
      // Wait a bit for transaction to be indexed
      await new Promise(resolve => setTimeout(resolve, 2000));

      const tx = await connection.getParsedTransaction(signature, {
        commitment: 'confirmed',
        maxSupportedTransactionVersion: 0
      });

      if (!tx || !tx.meta) {
        logger.warn('[SOLANA] Could not fetch transaction details', { signature });
        return null;
      }

      const { preBalances, postBalances, preTokenBalances, postTokenBalances } = tx.meta;
      const accountKeys = tx.transaction.message.accountKeys ||
                          tx.transaction.message.staticAccountKeys || [];

      // Find wallet index
      let walletIndex = -1;
      for (let i = 0; i < accountKeys.length; i++) {
        const key = accountKeys[i].pubkey?.toString() || accountKeys[i].toString();
        if (key === walletAddress) {
          walletIndex = i;
          break;
        }
      }

      // Calculate SOL change (in lamports)
      let solChange = 0;
      if (walletIndex >= 0 && preBalances && postBalances) {
        solChange = postBalances[walletIndex] - preBalances[walletIndex];
      }

      // Calculate token change
      let tokenChange = 0;
      const preToken = preTokenBalances?.find(t =>
        t.mint === tokenMint && t.owner === walletAddress
      );
      const postToken = postTokenBalances?.find(t =>
        t.mint === tokenMint && t.owner === walletAddress
      );

      const preBal = preToken?.uiTokenAmount?.amount || '0';
      const postBal = postToken?.uiTokenAmount?.amount || '0';
      tokenChange = BigInt(postBal) - BigInt(preBal);

      logger.info('[SOLANA] Parsed swap amounts', {
        signature: signature.substring(0, 20) + '...',
        solChange,
        tokenChange: tokenChange.toString(),
        walletIndex
      });

      return {
        solChange, // Can be negative (spent) or positive (received)
        tokenChange: tokenChange.toString(), // Can be negative or positive
        solChangeAbs: Math.abs(solChange),
        tokenChangeAbs: tokenChange < 0 ? (-tokenChange).toString() : tokenChange.toString()
      };
    }, 'getSwapAmounts');
  } catch (error) {
    logger.error('[SOLANA] Failed to parse swap amounts', error);
    return null;
  }
}

// ============ GET TRANSACTION STATUS ============
/**
 * Get transaction status
 *
 * @param {string} signature - Transaction signature
 */
async function getTxStatus(signature) {
  try {
    return await executeWithFallback(async (connection) => {
      const status = await connection.getSignatureStatus(signature, {
        searchTransactionHistory: true
      });

      if (!status || !status.value) {
        return {
          status: 'pending',
          confirmations: 0
        };
      }

      const { confirmationStatus, err, slot } = status.value;

      return {
        status: err ? 'failed' : confirmationStatus || 'pending',
        confirmations: status.value.confirmations || 0,
        slot,
        error: err ? JSON.stringify(err) : null,
        explorerUrl: `https://solscan.io/tx/${signature}`
      };
    }, 'getTxStatus');
  } catch (error) {
    logger.error('[SOLANA] Get tx status failed', error);
    return {
      status: 'unknown',
      error: error.message
    };
  }
}

// ============ GET TOKEN BALANCE ============
/**
 * Get SPL token balance for a wallet
 *
 * @param {string} walletAddress - Wallet public key
 * @param {string} tokenMint - Token mint address
 */
async function getTokenBalance(walletAddress, tokenMint) {
  try {
    const walletPubkey = new PublicKey(walletAddress);
    const mintPubkey = new PublicKey(tokenMint);

    return await executeWithFallback(async (connection) => {
      // Get all token accounts for this mint
      const tokenAccounts = await connection.getParsedTokenAccountsByOwner(
        walletPubkey,
        { mint: mintPubkey }
      );

      if (tokenAccounts.value.length === 0) {
        return {
          balance: '0',
          decimals: 9,
          uiAmount: '0'
        };
      }

      const accountInfo = tokenAccounts.value[0].account.data.parsed.info;
      const tokenAmount = accountInfo.tokenAmount;

      return {
        balance: tokenAmount.amount,
        decimals: tokenAmount.decimals,
        uiAmount: tokenAmount.uiAmountString || tokenAmount.uiAmount?.toString() || '0'
      };
    }, 'getTokenBalance');
  } catch (error) {
    logger.error('[SOLANA] Get token balance failed', error);
    return {
      balance: '0',
      decimals: 9,
      uiAmount: '0',
      error: error.message
    };
  }
}

// ============ GET SOL BALANCE ============
/**
 * Get native SOL balance
 *
 * @param {string} walletAddress - Wallet public key
 */
async function getSolBalance(walletAddress) {
  try {
    const pubkey = new PublicKey(walletAddress);

    return await executeWithFallback(async (connection) => {
      const balance = await connection.getBalance(pubkey);

      return {
        balance: balance.toString(),
        balanceSol: (balance / LAMPORTS_PER_SOL).toFixed(9),
        lamports: balance
      };
    }, 'getSolBalance');
  } catch (error) {
    logger.error('[SOLANA] Get SOL balance failed', error);
    return {
      balance: '0',
      balanceSol: '0',
      lamports: 0,
      error: error.message
    };
  }
}

// ============ GET RECENT BLOCKHASH ============
/**
 * Get recent blockhash for transaction building
 */
async function getRecentBlockhash() {
  try {
    return await executeWithFallback(async (connection) => {
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');

      return {
        blockhash,
        lastValidBlockHeight
      };
    }, 'getRecentBlockhash');
  } catch (error) {
    logger.error('[SOLANA] Get blockhash failed', error);
    return null;
  }
}

// ============ GET TOKEN INFO ============
/**
 * Get token metadata
 *
 * @param {string} tokenMint - Token mint address
 */
async function getTokenInfo(tokenMint) {
  try {
    const mintPubkey = new PublicKey(tokenMint);

    return await executeWithFallback(async (connection) => {
      const mintInfo = await connection.getParsedAccountInfo(mintPubkey);

      if (!mintInfo.value || mintInfo.value.data.program !== 'spl-token') {
        return null;
      }

      const data = mintInfo.value.data.parsed.info;

      return {
        address: tokenMint,
        decimals: data.decimals,
        supply: data.supply,
        freezeAuthority: data.freezeAuthority,
        mintAuthority: data.mintAuthority
      };
    }, 'getTokenInfo');
  } catch (error) {
    logger.error('[SOLANA] Get token info failed', error);
    return null;
  }
}

// ============ VALIDATE ADDRESS ============
/**
 * Validate Solana address
 *
 * @param {string} address - Address to validate
 */
function isValidSolanaAddress(address) {
  try {
    new PublicKey(address);
    return true;
  } catch {
    return false;
  }
}

// ============ EXPORTS ============
module.exports = {
  // Config
  getConfig,
  getConnection,

  // Trading
  buildBuyTx,
  buildSellTx,
  broadcastTx,

  // Status
  getTxStatus,
  getSwapAmounts,

  // Balances
  getTokenBalance,
  getSolBalance,

  // Utils
  getRecentBlockhash,
  getTokenInfo,
  isValidSolanaAddress,
  mapDexToPool,

  // PumpPortal + Jupiter helpers (for advanced use)
  getPumpPortalTransaction,
  getJupiterSwapTransaction,

  // RPC fallback helpers (for advanced use)
  executeWithFallback,
  getCurrentRpcUrl,
};
