const Transaction = require('../models/Transaction');
const Wallet = require('../models/Wallet');
const User = require('../models/User');
const UserHolding = require('../models/UserHolding');
const crypto = require('crypto');
const ethers = require('ethers');
const logger = require('../utils/logger');

// Import services
const { getChainConfig, isChainEnabled, isEvmChain, isSolanaChain, getExplorerUrl, getFeeConfig } = require('../services/chainConfigService');
const { calculateTradeFee, recordTrade, accumulateFee, shouldCollectFees, collectPendingFees } = require('../services/feeService');
const { validateSufficientBalance, getTokenBalance, estimateGasCost } = require('../services/balanceService');
const { getPriceForChain } = require('../services/priceCacheService');

// Import trading scripts
const evmTrading = require('../scripts/evm');
const solanaTrading = require('../scripts/solana');

// Import four.meme service for BSC bonding curve tokens
const fourMemeService = require('../services/fourMemeService');

// Import trench.today service for Ethereum bonding curve tokens
const trenchService = require('../services/trenchService');

// Import async transaction service for background confirmation monitoring
const asyncTxService = require('../services/asyncTransactionService');

// Import cache service for optimizations
const cacheService = require('../services/cacheService');

// Import order controller for auto-cancel on manual sell
const { cancelSellOrdersForToken } = require('./orderController');

// Import on-chain token service for pair discovery & pricing fallback
const onChainTokenService = require('../services/onChainTokenService');

// ============ CRYPTO UTILITIES ============
const decryptPrivateKey = (encryptedData, password) => {
  try {
    const { encrypted, iv, salt, authTag } = encryptedData;
    const key = crypto.pbkdf2Sync(password, Buffer.from(salt, 'hex'), 100000, 32, 'sha256');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
    decipher.setAuthTag(Buffer.from(authTag, 'hex'));

    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (error) {
    throw new Error(`Decryption failed: ${error.message}`);
  }
};

const encryptPrivateKey = (privateKey, password) => {
  const iv = crypto.randomBytes(16);
  const salt = crypto.randomBytes(32);
  const key = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

  let encrypted = cipher.update(privateKey, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag();

  return {
    encrypted,
    iv: iv.toString('hex'),
    salt: salt.toString('hex'),
    authTag: authTag.toString('hex')
  };
};

// ============ CONSTANTS ============
const EVM_CHAINS = ['ethereum', 'base', 'arbitrum', 'polygon', 'avalanche', 'bsc'];
const SOLANA_CHAINS = ['solana'];
const SUPPORTED_CHAINS = [...EVM_CHAINS, ...SOLANA_CHAINS];

// ============ GAS COST HELPER ============
// Calculate estimated gas cost in USD
function calculateGasCostUsd(gasLimit, gasPrice, nativePriceUsd) {
  try {
    // gasLimit and gasPrice are bigints or strings
    const gasLimitBig = BigInt(gasLimit || 0);
    const gasPriceBig = BigInt(gasPrice || 0);
    // Gas cost in wei
    const gasCostWei = gasLimitBig * gasPriceBig;
    // Convert to native token (divide by 10^18)
    const gasCostNative = Number(gasCostWei) / 1e18;
    // Convert to USD
    return gasCostNative * (nativePriceUsd || 0);
  } catch (e) {
    return 0;
  }
}

// ============ GAS SETTINGS UTILITIES ============
/**
 * Apply user's gas settings to transaction
 * Returns gas parameters with safety check against current chain gas
 * @param {Object} feeData - Current chain fee data from provider.getFeeData()
 * @param {Object} gasSettings - User's gas settings { mode, multiplier, maxFeeGwei, priorityFeeGwei, gasPriceGwei }
 * @param {boolean} isLegacyChain - Whether chain uses legacy gas pricing (BSC)
 * @returns {Object} - Gas parameters to apply to transaction
 */
function applyGasSettings(feeData, gasSettings, isLegacyChain = false) {
  // Default multiplier for approve transactions (not user-configurable)
  const APPROVE_MULTIPLIER = 1.5;

  if (!gasSettings) {
    // No settings provided, use default 1.1x multiplier
    gasSettings = { mode: 'multiplier', multiplier: 1.1 };
  }

  const result = {};

  if (isLegacyChain) {
    // Legacy gas pricing (BSC)
    const chainGasPrice = feeData.gasPrice || 0n;

    if (gasSettings.mode === 'custom' && gasSettings.gasPriceGwei) {
      // User specified custom gas price
      const customGasPrice = ethers.parseUnits(gasSettings.gasPriceGwei.toString(), 'gwei');
      // Safety check: use the higher of user's gas or chain gas
      result.gasPrice = customGasPrice > chainGasPrice ? customGasPrice : chainGasPrice;
      logger.debug('Gas settings applied (custom legacy)', {
        userGwei: gasSettings.gasPriceGwei,
        chainGwei: ethers.formatUnits(chainGasPrice, 'gwei'),
        usedGwei: ethers.formatUnits(result.gasPrice, 'gwei')
      });
    } else {
      // Apply multiplier
      const multiplier = gasSettings.multiplier || 1.1;
      const multipliedGas = (chainGasPrice * BigInt(Math.round(multiplier * 100))) / 100n;
      result.gasPrice = multipliedGas > chainGasPrice ? multipliedGas : chainGasPrice;
      logger.debug('Gas settings applied (multiplier legacy)', {
        multiplier,
        chainGwei: ethers.formatUnits(chainGasPrice, 'gwei'),
        usedGwei: ethers.formatUnits(result.gasPrice, 'gwei')
      });
    }
  } else {
    // EIP-1559 gas pricing
    const chainMaxFee = feeData.maxFeePerGas || 0n;
    const chainPriorityFee = feeData.maxPriorityFeePerGas || 0n;

    if (gasSettings.mode === 'custom' && (gasSettings.maxFeeGwei || gasSettings.priorityFeeGwei)) {
      // User specified custom gas
      if (gasSettings.maxFeeGwei) {
        const customMaxFee = ethers.parseUnits(gasSettings.maxFeeGwei.toString(), 'gwei');
        result.maxFeePerGas = customMaxFee > chainMaxFee ? customMaxFee : chainMaxFee;
      } else {
        result.maxFeePerGas = chainMaxFee;
      }

      if (gasSettings.priorityFeeGwei) {
        const customPriorityFee = ethers.parseUnits(gasSettings.priorityFeeGwei.toString(), 'gwei');
        result.maxPriorityFeePerGas = customPriorityFee > chainPriorityFee ? customPriorityFee : chainPriorityFee;
      } else {
        result.maxPriorityFeePerGas = chainPriorityFee;
      }

      logger.debug('Gas settings applied (custom EIP-1559)', {
        userMaxFee: gasSettings.maxFeeGwei,
        userPriority: gasSettings.priorityFeeGwei,
        chainMaxFee: ethers.formatUnits(chainMaxFee, 'gwei'),
        chainPriority: ethers.formatUnits(chainPriorityFee, 'gwei'),
        usedMaxFee: ethers.formatUnits(result.maxFeePerGas, 'gwei'),
        usedPriority: ethers.formatUnits(result.maxPriorityFeePerGas, 'gwei')
      });
    } else {
      // Apply multiplier
      const multiplier = gasSettings.multiplier || 1.1;
      const multipliedMaxFee = (chainMaxFee * BigInt(Math.round(multiplier * 100))) / 100n;
      const multipliedPriorityFee = (chainPriorityFee * BigInt(Math.round(multiplier * 100))) / 100n;

      result.maxFeePerGas = multipliedMaxFee > chainMaxFee ? multipliedMaxFee : chainMaxFee;
      result.maxPriorityFeePerGas = multipliedPriorityFee > chainPriorityFee ? multipliedPriorityFee : chainPriorityFee;

      logger.debug('Gas settings applied (multiplier EIP-1559)', {
        multiplier,
        chainMaxFee: ethers.formatUnits(chainMaxFee, 'gwei'),
        chainPriority: ethers.formatUnits(chainPriorityFee, 'gwei'),
        usedMaxFee: ethers.formatUnits(result.maxFeePerGas, 'gwei'),
        usedPriority: ethers.formatUnits(result.maxPriorityFeePerGas, 'gwei')
      });
    }
  }

  return result;
}

/**
 * Get gas parameters for approval transactions (fixed 1.5x multiplier)
 */
function getApprovalGas(feeData, isLegacyChain = false) {
  const APPROVE_MULTIPLIER = 1.5;

  if (isLegacyChain) {
    const chainGasPrice = feeData.gasPrice || 0n;
    return {
      gasPrice: (chainGasPrice * BigInt(Math.round(APPROVE_MULTIPLIER * 100))) / 100n
    };
  } else {
    const chainMaxFee = feeData.maxFeePerGas || 0n;
    const chainPriorityFee = feeData.maxPriorityFeePerGas || 0n;
    return {
      maxFeePerGas: (chainMaxFee * BigInt(Math.round(APPROVE_MULTIPLIER * 100))) / 100n,
      maxPriorityFeePerGas: (chainPriorityFee * BigInt(Math.round(APPROVE_MULTIPLIER * 100))) / 100n
    };
  }
}

/**
 * Auto-collect fees for EVM chains
 * Sends native token transfer to treasury when fee threshold is reached
 *
 * @param {string} userId - User ID
 * @param {string} walletId - Wallet ID
 * @param {string} walletAddress - Wallet address
 * @param {Object} signer - ethers.Wallet signer
 * @param {Object} provider - ethers provider
 * @param {Object} broadcastProvider - broadcast provider for sending tx
 * @param {string} chain - Chain name
 * @param {Object} chainConfig - Chain configuration
 * @param {Object} collectionCheck - Result from shouldCollectFees()
 * @param {number} nativePriceUsd - Native token price in USD
 * @param {Object} feeConfig - Fee config with treasury addresses
 * @param {Object} feeData - Current fee data from provider
 * @returns {Object|null} Collection result or null if failed
 */
async function autoCollectFeesEvm(userId, walletId, walletAddress, signer, provider, broadcastProvider, chain, chainConfig, collectionCheck, nativePriceUsd, feeConfig, feeData) {
  try {
    const treasuryAddress = feeConfig.treasuryEvm;
    if (!treasuryAddress) {
      logger.warn('EVM treasury address not configured, skipping auto-collection');
      return null;
    }

    // Calculate amount to collect in native token
    const amountToCollectNative = nativePriceUsd > 0
      ? collectionCheck.totalPendingUsd / nativePriceUsd
      : 0;

    if (amountToCollectNative <= 0) {
      return null;
    }

    // Check balance first
    const balance = await provider.getBalance(walletAddress);
    const amountWei = ethers.parseEther(amountToCollectNative.toFixed(18));
    const gasLimit = 21000n;
    const gasPrice = feeData.gasPrice || feeData.maxFeePerGas || 0n;
    const estimatedGasCost = gasLimit * gasPrice;

    if (balance < amountWei + estimatedGasCost) {
      logger.warn('Insufficient balance for EVM fee collection', {
        chain,
        balance: ethers.formatEther(balance),
        required: ethers.formatEther(amountWei + estimatedGasCost)
      });
      return null;
    }

    logger.info('Auto-collecting EVM fees', {
      userId,
      chain,
      amountNative: amountToCollectNative,
      amountUsd: collectionCheck.totalPendingUsd,
      treasury: treasuryAddress.substring(0, 10) + '...'
    });

    const feeNonce = await provider.getTransactionCount(walletAddress, 'pending');

    const feeTx = {
      to: treasuryAddress,
      value: amountWei,
      data: '0x',
      chainId: chainConfig.chainId,
      nonce: feeNonce,
      gasLimit: gasLimit,
    };

    // Apply gas pricing
    if (feeData.maxFeePerGas) {
      feeTx.maxFeePerGas = feeData.maxFeePerGas;
      feeTx.maxPriorityFeePerGas = feeData.maxPriorityFeePerGas;
    } else {
      feeTx.gasPrice = feeData.gasPrice;
    }

    const signedFee = await signer.signTransaction(feeTx);
    const feeTxResponse = await broadcastProvider.broadcastTransaction(signedFee);

    logger.tx('fee-collection-evm', {
      chain,
      txHash: feeTxResponse.hash,
      amountNative: amountToCollectNative,
      amountUsd: collectionCheck.totalPendingUsd
    });

    // Clear ALL pending fees after successful collection
    await collectPendingFees(userId, collectionCheck.totalPendingUsd);

    // Log the fee collection transaction
    await Transaction.create({
      userId,
      walletId,
      txHash: feeTxResponse.hash,
      chain,
      type: 'fee_payment',
      status: 'pending', // Will be confirmed asynchronously
      tokenSymbol: chainConfig.symbol,
      amountIn: amountToCollectNative.toString(),
      amountInUsd: collectionCheck.totalPendingUsd,
      nativePriceUsd,
      feeAmount: amountToCollectNative,
      feeAmountUsd: collectionCheck.totalPendingUsd,
      from: walletAddress,
      to: treasuryAddress,
      blockTimestamp: new Date(),
      notes: `Auto fee collection - $${collectionCheck.totalPendingUsd.toFixed(2)} USD`
    });

    return {
      collected: true,
      amountNative: amountToCollectNative,
      amountUsd: collectionCheck.totalPendingUsd,
      txHash: feeTxResponse.hash,
      explorerUrl: getExplorerUrl(chain, feeTxResponse.hash)
    };

  } catch (error) {
    logger.error('EVM fee auto-collection failed', { chain, error: error.message });
    // Fees remain pending, will be collected on next trade or manual payment
    return null;
  }
}

/**
 * Auto-collect fees for Solana chain
 * Sends a SOL transfer to treasury when fee threshold is reached
 *
 * @param {string} userId - User ID
 * @param {string} walletId - Wallet ID
 * @param {string} walletAddress - Wallet public key
 * @param {Keypair} keypair - Solana keypair for signing
 * @param {string} chain - Chain name ('solana')
 * @param {Object} collectionCheck - Result from shouldCollectFees()
 * @param {number} nativePriceUsd - SOL price in USD
 * @param {Object} feeConfig - Fee config with treasury addresses
 * @returns {Object|null} Collection result or null if failed
 */
async function autoCollectFeesSolana(userId, walletId, walletAddress, keypair, chain, collectionCheck, nativePriceUsd, feeConfig) {
  const {
    Connection,
    PublicKey,
    Transaction: SolanaTransaction,
    SystemProgram,
    LAMPORTS_PER_SOL
  } = require('@solana/web3.js');
  const { executeWithFallback } = require('../scripts/solana');

  try {
    const treasuryAddress = feeConfig.treasurySolana;
    if (!treasuryAddress) {
      logger.warn('Solana treasury address not configured, skipping auto-collection');
      return null;
    }

    // Calculate amount to collect in SOL
    const amountToCollectNative = nativePriceUsd > 0
      ? collectionCheck.totalPendingUsd / nativePriceUsd
      : 0;

    if (amountToCollectNative <= 0) {
      return null;
    }

    const lamportsToSend = Math.floor(amountToCollectNative * LAMPORTS_PER_SOL);

    logger.info('Auto-collecting Solana fees', {
      userId,
      amountSol: amountToCollectNative,
      amountUsd: collectionCheck.totalPendingUsd,
      treasury: treasuryAddress.substring(0, 8) + '...'
    });

    // Create transfer instruction
    const transferInstruction = SystemProgram.transfer({
      fromPubkey: keypair.publicKey,
      toPubkey: new PublicKey(treasuryAddress),
      lamports: lamportsToSend
    });

    // Build and send transaction with RPC fallback
    const signature = await executeWithFallback(async (connection) => {
      // Check balance first
      const balance = await connection.getBalance(keypair.publicKey);
      const estimatedFee = 5000; // ~5000 lamports for a simple transfer

      if (balance < lamportsToSend + estimatedFee) {
        logger.warn('Insufficient SOL balance for fee collection', {
          balance: balance / LAMPORTS_PER_SOL,
          required: (lamportsToSend + estimatedFee) / LAMPORTS_PER_SOL
        });
        return null;
      }

      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');

      const transaction = new SolanaTransaction({
        feePayer: keypair.publicKey,
        recentBlockhash: blockhash
      }).add(transferInstruction);

      // Sign transaction
      transaction.sign(keypair);

      // Send transaction
      const sig = await connection.sendRawTransaction(transaction.serialize(), {
        skipPreflight: false,
        preflightCommitment: 'confirmed'
      });

      logger.info('Solana fee collection transaction sent', { signature: sig });

      // Wait for confirmation
      const confirmation = await connection.confirmTransaction({
        signature: sig,
        blockhash,
        lastValidBlockHeight
      }, 'confirmed');

      if (confirmation.value.err) {
        throw new Error(`Transaction failed: ${JSON.stringify(confirmation.value.err)}`);
      }

      return sig;
    }, 'autoCollectFeesSolana');

    if (!signature) {
      return null;
    }

    // Clear ALL pending fees after successful collection
    await collectPendingFees(userId, collectionCheck.totalPendingUsd);

    // Log the fee collection transaction
    await Transaction.create({
      userId,
      walletId,
      txHash: signature,
      chain,
      type: 'fee_payment',
      status: 'confirmed',
      tokenSymbol: 'SOL',
      amountIn: amountToCollectNative.toString(),
      amountInUsd: collectionCheck.totalPendingUsd,
      nativePriceUsd,
      feeAmount: amountToCollectNative,
      feeAmountUsd: collectionCheck.totalPendingUsd,
      from: walletAddress,
      to: treasuryAddress,
      blockTimestamp: new Date(),
      notes: `Auto fee collection - $${collectionCheck.totalPendingUsd.toFixed(2)} USD`
    });

    logger.tx('fee-collection-solana', {
      chain,
      txHash: signature,
      amountNative: amountToCollectNative,
      amountUsd: collectionCheck.totalPendingUsd
    });

    return {
      collected: true,
      amountNative: amountToCollectNative,
      amountUsd: collectionCheck.totalPendingUsd,
      txHash: signature,
      explorerUrl: `https://solscan.io/tx/${signature}`
    };

  } catch (error) {
    logger.error('Solana fee auto-collection failed', { error: error.message });
    // Fees remain pending, will be collected on next trade or manual payment
    return null;
  }
}

// ============ BUILD BUY TRANSACTION ============
// Builds unsigned transaction to swap native token (ETH/SOL/etc) for target token
const buildBuyTransaction = async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      walletId,
      chain,
      tokenAddress,       // Token to buy
      pairAddress,        // DEX pair address
      amountIn,           // Amount of native token to spend (e.g., "0.1" ETH)
      slippage,           // Slippage tolerance in % (e.g., 1 for 1%)
      // Optional additional data
      tokenSymbol,
      tokenDecimals,
      priceNative,        // Current price in native token
      // NEW: DexScreener data for precise routing
      dexId,              // e.g., "uniswap", "pancakeswap", "raydium"
      dexVersion,         // e.g., "v2", "v3", "v4" (from labels array)
      labels,             // DexScreener labels (e.g., ['CPMM'] for Raydium CPMM)
      quoteToken,         // { address, symbol } - the other token in pair (WETH, USDT, etc)
    } = req.body;

    // ===== VALIDATION =====
    if (!walletId || !chain || !tokenAddress || !amountIn) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: walletId, chain, tokenAddress, amountIn'
      });
    }

    // Check if chain is enabled
    if (!isChainEnabled(chain)) {
      return res.status(400).json({
        success: false,
        message: `Chain ${chain} is not enabled`
      });
    }

    // Verify wallet belongs to user
    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    // Verify wallet type matches chain
    const evmChain = isEvmChain(chain);
    const solanaChain = isSolanaChain(chain);
    
    if (evmChain && wallet.type !== 'EVM') {
      return res.status(400).json({
        success: false,
        message: 'EVM chain requires EVM wallet'
      });
    }
    
    if (solanaChain && wallet.type !== 'SOLANA') {
      return res.status(400).json({
        success: false,
        message: 'Solana chain requires Solana wallet'
      });
    }

    // ===== CALCULATE FEES =====
    const feeInfo = await calculateTradeFee(userId, chain, amountIn);
    
    // ===== VALIDATE BALANCE =====
    const balanceCheck = await validateSufficientBalance(
      wallet.address, 
      chain, 
      amountIn, // Full amount (fee is taken by contract)
      true // Include gas estimate
    );
    
    if (!balanceCheck.hasSufficient) {
      return res.status(400).json({
        success: false,
        message: 'Insufficient balance',
        details: {
          balance: balanceCheck.balance,
          required: balanceCheck.totalNeeded,
          shortfall: balanceCheck.shortfall,
          gasEstimate: balanceCheck.gasCostEstimate
        }
      });
    }

    logger.tx('build-buy', { chain, tokenAddress, amount: amountIn });

    // ===== MAP DEX INFO =====
    const dexName = mapDexScreenerToDexName(chain, dexId, dexVersion);
    const nativeWrapped = getNativeWrappedAddress(chain);
    const needsMultiHop = quoteToken &&
      quoteToken.address &&
      quoteToken.address.toLowerCase() !== nativeWrapped.toLowerCase();

    // ===== GET CHAIN CONFIG =====
    const chainConfig = getChainConfig(chain);
    const feeConfig = getFeeConfig();

    // ===== BUILD TRANSACTIONS =====
    const transactions = [];

    if (evmChain) {
      // Build the swap transaction using EVM trading script
      let swapResult;
      try {
        swapResult = await evmTrading.buildBuyTransaction({
          chain,
          walletAddress: wallet.address,
          tokenAddress,
          amountIn: feeInfo.amountAfterFee.toString(), // Swap amount after fee
          slippage: slippage || 1,
          dexName,                                      // Specific DEX from DexScreener
          quoteToken: needsMultiHop ? quoteToken : null, // For multi-hop routing
          pairAddress,                                  // Direct pair address from DexScreener
        });
      } catch (buildErr) {
        return res.status(400).json({
          success: false,
          message: buildErr.message.includes('No liquidity') || buildErr.message.includes('No V4 pool')
            ? 'No liquidity found for this token. The pool may be too thin or not yet available.'
            : `Failed to build swap: ${buildErr.message}`,
        });
      }

      if (!swapResult || !swapResult.transaction) {
        return res.status(400).json({
          success: false,
          message: 'Could not build swap transaction. No pool found or quote failed.',
        });
      }

      // Add swap transaction
      transactions.push({
        type: 'swap',
        ...swapResult.transaction,
      });
      
      // Add fee transfer transaction (if user is not exempt)
      if (!feeInfo.isExempt && feeInfo.feeAmount > 0) {
        const feeTx = evmTrading.buildFeeTransfer({
          chain,
          treasuryAddress: feeConfig.treasuryEvm,
          feeAmount: feeInfo.feeAmount.toString(),
        });
        transactions.push(feeTx);
      }
      
      // Return all transactions to sign
      res.status(200).json({
        success: true,
        message: 'Transactions built successfully',
        transactions,
        quote: swapResult.quote,
        fee: {
          percent: feeInfo.feePercent,
          percentDisplay: feeInfo.feePercentDisplay,
          amount: feeInfo.feeAmount,
          isExempt: feeInfo.isExempt,
          treasuryAddress: feeConfig.treasuryEvm,
        },
        balance: {
          available: balanceCheck.balance,
          required: balanceCheck.totalNeeded,
          gasEstimate: balanceCheck.gasCostEstimate,
        },
        wallet: {
          address: wallet.address,
          type: wallet.type
        },
        meta: {
          chain,
          chainId: chainConfig.chainId,
          tokenAddress,
          router: swapResult.quote.router,
          action: 'buy'
        }
      });
      
    } else if (solanaChain) {
      // Build Solana swap transaction via PumpPortal
      const swapResult = await solanaTrading.buildBuyTx({
        walletAddress: wallet.address,
        tokenAddress,
        amountIn: feeInfo.amountAfterFee.toString(),
        slippage: slippage || 10,
        priorityFee: null, // Use default priority fee
        dexId,       // Pass DexScreener dexId for pool detection
        labels,      // Pass DexScreener labels (e.g., ['CPMM'])
      });

      if (!swapResult.success) {
        return res.status(400).json({
          success: false,
          message: swapResult.error || 'Failed to build Solana transaction'
        });
      }

      // For Solana, fee transfer is handled differently (separate transaction)
      let feeTransaction = null;
      if (!feeInfo.isExempt && feeInfo.feeAmount > 0) {
        // Fee will be sent as separate SOL transfer after main swap
        feeTransaction = {
          type: 'fee',
          amount: feeInfo.feeAmount.toString(),
          to: feeConfig.treasurySolana,
        };
      }

      res.status(200).json({
        success: true,
        message: 'Transaction built successfully',
        transaction: swapResult.transaction,
        feeTransaction,
        quote: swapResult.quote,
        fee: {
          percent: feeInfo.feePercent,
          percentDisplay: feeInfo.feePercentDisplay,
          amount: feeInfo.feeAmount,
          isExempt: feeInfo.isExempt,
          treasuryAddress: feeConfig.treasurySolana,
        },
        balance: {
          available: balanceCheck.balance,
          required: balanceCheck.totalNeeded,
        },
        wallet: {
          address: wallet.address,
          type: wallet.type
        },
        meta: {
          chain,
          tokenAddress,
          dex: swapResult.quote?.dex || 'PumpPortal',
          action: 'buy'
        }
      });
    }

  } catch (error) {
    logger.error('Build buy transaction failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to build buy transaction',
      error: error.message
    });
  }
};

// ============ BUILD SELL TRANSACTION ============
// Builds unsigned transaction to swap token for native token (ETH/SOL/etc)
const buildSellTransaction = async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      walletId,
      chain,
      tokenAddress,       // Token to sell
      pairAddress,        // DEX pair address
      amountIn,           // Amount of tokens to sell (e.g., "1000" tokens)
      slippage,           // Slippage tolerance in %
      // Optional additional data
      tokenSymbol,
      tokenDecimals,
      priceNative,
      tokenBalance,       // User's token balance
      // NEW: DexScreener data for precise routing
      dexId,              // e.g., "uniswap", "pancakeswap"
      dexVersion,         // e.g., "v2", "v3", "v4"
      labels,             // DexScreener labels (e.g., ['CPMM'] for Raydium CPMM)
      quoteToken,         // { address, symbol } - the other token in pair
    } = req.body;

    // ===== VALIDATION =====
    if (!walletId || !chain || !tokenAddress || !amountIn) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: walletId, chain, tokenAddress, amountIn'
      });
    }

    // Check if chain is enabled
    if (!isChainEnabled(chain)) {
      return res.status(400).json({
        success: false,
        message: `Chain ${chain} is not enabled`
      });
    }

    // Verify wallet belongs to user
    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    // Verify wallet type matches chain
    const evmChain = isEvmChain(chain);
    const solanaChain = isSolanaChain(chain);
    
    if (evmChain && wallet.type !== 'EVM') {
      return res.status(400).json({
        success: false,
        message: 'EVM chain requires EVM wallet'
      });
    }
    
    if (solanaChain && wallet.type !== 'SOLANA') {
      return res.status(400).json({
        success: false,
        message: 'Solana chain requires Solana wallet'
      });
    }

    // ===== GET CHAIN CONFIG =====
    const chainConfig = getChainConfig(chain);

    // ===== CHECK TOKEN BALANCE =====
    let actualTokenBalance = null;
    if (evmChain) {
      actualTokenBalance = await getTokenBalance(tokenAddress, wallet.address, chain);
      if (actualTokenBalance && parseFloat(amountIn) > actualTokenBalance.balance) {
        return res.status(400).json({
          success: false,
          message: 'Insufficient token balance',
          details: {
            balance: actualTokenBalance.balance,
            requested: parseFloat(amountIn),
            symbol: actualTokenBalance.symbol
          }
        });
      }
    }

    // ===== CHECK GAS BALANCE =====
    // For sell, user needs gas to execute the transaction
    const gasCheck = await validateSufficientBalance(wallet.address, chain, 0, true);
    if (!gasCheck.hasSufficient) {
      return res.status(400).json({
        success: false,
        message: `Insufficient ${chainConfig.symbol} for gas`,
        details: {
          balance: gasCheck.balance,
          gasEstimate: gasCheck.gasCostEstimate
        }
      });
    }

    // ===== CALCULATE EXPECTED OUTPUT & FEE =====
    // For sell, fee is taken from the output (native token received)
    // This is estimated based on priceNative if provided
    const estimatedOutput = priceNative ? parseFloat(amountIn) * parseFloat(priceNative) : 0;
    const feeInfo = await calculateTradeFee(userId, chain, estimatedOutput.toString());

    logger.tx('build-sell', { chain, tokenAddress, amount: amountIn });

    // ===== GET FEE CONFIG =====
    const feeConfig = getFeeConfig();

    // ===== BUILD TRANSACTIONS =====
    if (evmChain) {
      // Build sell transactions (approve if needed + swap)
      // Pass quoteToken for multi-hop sells (e.g., Token -> USDT -> WETH when paired with USDT)
      let sellResult;
      try {
        sellResult = await evmTrading.buildSellTransaction({
          chain,
          walletAddress: wallet.address,
          tokenAddress,
          amountIn: amountIn.toString(),
          slippage: slippage || 1,
          tokenDecimals: parseInt(tokenDecimals) || 18,
          quoteToken,
          dexName: dexId || null,
          pairAddress: pairAddress || null,
        });
      } catch (buildErr) {
        return res.status(400).json({
          success: false,
          message: buildErr.message.includes('No liquidity') || buildErr.message.includes('Sell failed')
            ? 'No liquidity found for this token. The pool may be too thin or not yet available.'
            : `Failed to build sell: ${buildErr.message}`,
        });
      }

      if (!sellResult || !sellResult.transactions) {
        return res.status(400).json({
          success: false,
          message: 'Could not build sell transaction. No pool found or quote failed.',
        });
      }

      // Calculate fee from expected output (scripts return expectedOutFormatted or expectedOut)
      const expectedOutEth = sellResult.quote?.expectedOutFormatted
        ? parseFloat(sellResult.quote.expectedOutFormatted)
        : sellResult.quote?.expectedOut
          ? parseFloat(ethers.formatEther(BigInt(sellResult.quote.expectedOut.toString())))
          : 0;
      const feeInfo = await calculateTradeFee(userId, chain, expectedOutEth.toString());
      
      // Add fee transfer transaction (if user is not exempt and there's expected output)
      if (!feeInfo.isExempt && feeInfo.feeAmount > 0) {
        const feeTx = evmTrading.buildFeeTransfer({
          chain,
          treasuryAddress: feeConfig.treasuryEvm,
          feeAmount: feeInfo.feeAmount.toString(),
        });
        sellResult.transactions.push(feeTx);
      }
      
      res.status(200).json({
        success: true,
        message: 'Transactions built successfully',
        transactions: sellResult.transactions,
        needsApproval: sellResult.needsApproval,
        quote: sellResult.quote,
        fee: {
          percent: feeInfo.feePercent,
          percentDisplay: feeInfo.feePercentDisplay,
          amount: feeInfo.feeAmount,
          isExempt: feeInfo.isExempt,
          treasuryAddress: feeConfig.treasuryEvm,
        },
        tokenBalance: {
          balance: actualTokenBalance?.balance || parseFloat(tokenBalance) || 0,
          symbol: actualTokenBalance?.symbol || tokenSymbol || '???',
        },
        gasBalance: {
          available: gasCheck.balance,
          gasEstimate: gasCheck.gasCostEstimate,
        },
        wallet: {
          address: wallet.address,
          type: wallet.type
        },
        meta: {
          chain,
          chainId: chainConfig.chainId,
          tokenAddress,
          router: sellResult.quote.router,
          action: 'sell'
        }
      });
      
    } else if (solanaChain) {
      // Get token decimals for Solana
      const tokenInfo = await solanaTrading.getTokenInfo(tokenAddress);
      const decimals = tokenInfo?.decimals || parseInt(tokenDecimals) || 9;

      // Build Solana sell transaction via PumpPortal
      const sellResult = await solanaTrading.buildSellTx({
        walletAddress: wallet.address,
        tokenAddress,
        amountIn: amountIn.toString(),
        slippage: slippage || 10,
        decimals,
        priorityFee: null,
        dexId,       // Pass DexScreener dexId for pool detection
        labels,      // Pass DexScreener labels (e.g., ['CPMM'])
      });

      if (!sellResult.success) {
        return res.status(400).json({
          success: false,
          message: sellResult.error || 'Failed to build Solana sell transaction'
        });
      }

      // Calculate fee from expected SOL output
      const expectedOutSol = sellResult.quote?.expectedOutFormatted
        ? parseFloat(sellResult.quote.expectedOutFormatted)
        : 0;
      const feeInfo = await calculateTradeFee(userId, chain, expectedOutSol.toString());

      // Fee transaction (separate SOL transfer)
      let feeTransaction = null;
      if (!feeInfo.isExempt && feeInfo.feeAmount > 0) {
        feeTransaction = {
          type: 'fee',
          amount: feeInfo.feeAmount.toString(),
          to: feeConfig.treasurySolana,
        };
      }

      res.status(200).json({
        success: true,
        message: 'Transaction built successfully',
        transaction: sellResult.transaction,
        feeTransaction,
        needsApproval: false, // Solana doesn't need separate approval
        quote: sellResult.quote,
        fee: {
          percent: feeInfo.feePercent,
          percentDisplay: feeInfo.feePercentDisplay,
          amount: feeInfo.feeAmount,
          isExempt: feeInfo.isExempt,
          treasuryAddress: feeConfig.treasurySolana,
        },
        tokenBalance: {
          balance: parseFloat(tokenBalance) || 0,
          symbol: tokenSymbol || '???',
        },
        wallet: {
          address: wallet.address,
          type: wallet.type
        },
        meta: {
          chain,
          tokenAddress,
          dex: sellResult.quote?.dex || 'Jupiter',
          action: 'sell'
        }
      });
    }

  } catch (error) {
    logger.error('Build sell transaction failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to build sell transaction',
      error: error.message
    });
  }
};

// ============ BROADCAST TRANSACTION ============
// Broadcasts a signed transaction to the network
const broadcastTransaction = async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      walletId,
      chain,
      signedTransaction,   // Signed transaction hex/base64
      // Metadata for recording
      tokenAddress,
      tokenSymbol,
      amountIn,
      amountOut,
      txType,              // 'buy' or 'sell'
      dexId,               // DEX identifier
      dexVersion,          // DEX version
    } = req.body;

    // ===== VALIDATION =====
    if (!chain || !signedTransaction) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: chain, signedTransaction'
      });
    }

    if (!SUPPORTED_CHAINS.includes(chain)) {
      return res.status(400).json({
        success: false,
        message: `Unsupported chain: ${chain}`
      });
    }

    logger.tx('broadcast', { chain, type: txType });

    // ===== BROADCAST TRANSACTION =====
    let txHash;
    let explorerUrl;

    const isEvmChain = EVM_CHAINS.includes(chain);
    const isSolanaChain = SOLANA_CHAINS.includes(chain);

    if (isEvmChain) {
      // Broadcast via RPC using evmTrading module
      const broadcastResult = await evmTrading.broadcastTransaction(chain, signedTransaction);
      txHash = broadcastResult.hash;
      explorerUrl = getExplorerUrl(chain, txHash);
      logger.tx('broadcast-success', { chain, txHash });

    } else if (isSolanaChain) {
      // Broadcast Solana transaction
      const broadcastResult = await solanaTrading.broadcastTx(signedTransaction, {
        skipPreflight: false,
        maxRetries: 3,
        waitForConfirmation: true,
      });

      if (!broadcastResult.success) {
        return res.status(400).json({
          success: false,
          message: broadcastResult.error || 'Solana broadcast failed'
        });
      }

      txHash = broadcastResult.signature;
      explorerUrl = broadcastResult.explorerUrl || getExplorerUrl(chain, txHash);
      logger.tx('broadcast-success', { chain, txHash });
    }

    // Record transaction in database
    const wallet = walletId ? await Wallet.findOne({ _id: walletId, userId }) : null;

    if (wallet) {
      // Get current price for USD calculations
      const priceData = getPriceForChain(chain);
      const nativePriceUsd = priceData?.usd || 0;
      const amountInFloat = amountIn ? parseFloat(amountIn) : 0;
      const amountOutFloat = amountOut ? parseFloat(amountOut) : 0;

      await Transaction.create({
        userId,
        walletId,
        txHash,
        chain,
        type: txType || 'swap',
        status: 'pending',
        tokenAddress,
        tokenSymbol,
        dexId: dexId || null,
        dexVersion: dexVersion || null,
        amountIn: amountIn?.toString(),
        amountOut: amountOut?.toString(),
        amountInUsd: amountInFloat * nativePriceUsd,
        amountOutUsd: amountOutFloat * nativePriceUsd,
        nativePriceUsd,
        from: wallet.address,
        to: tokenAddress || '',
      });
    }

    res.status(200).json({
      success: true,
      message: 'Transaction broadcast successfully',
      txHash,
      explorerUrl,
      status: 'pending'
    });

  } catch (error) {
    logger.error('Broadcast transaction failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to broadcast transaction',
      error: error.message
    });
  }
};

// ============ GET TRANSACTION STATUS ============
const getTransactionStatus = async (req, res) => {
  try {
    const userId = req.user.id;
    const { txHash } = req.params;
    const { chain } = req.query;

    // Check database first
    const dbTx = await Transaction.findOne({ txHash });
    
    if (dbTx) {
      return res.status(200).json({
        success: true,
        transaction: dbTx.getDetails(),
        source: 'database'
      });
    }

    // TODO: Query blockchain if not in database
    // const status = await (isEvmChain ? evmTrading.getTxStatus(chain, txHash) : solanaTrading.getTxStatus(txHash));

    res.status(200).json({
      success: true,
      transaction: {
        hash: txHash,
        status: 'unknown',
        message: 'Transaction not found in database - blockchain query not implemented yet'
      },
      source: 'placeholder'
    });

  } catch (error) {
    logger.error('Get transaction status failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get transaction status',
      error: error.message
    });
  }
};

// ============ CHECK APPROVAL (EVM ONLY) ============
const checkApproval = async (req, res) => {
  try {
    const userId = req.user.id;
    const { tokenAddress, walletAddress, chain, spenderAddress } = req.query;

    if (!tokenAddress || !walletAddress || !chain) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: tokenAddress, walletAddress, chain'
      });
    }

    if (!EVM_CHAINS.includes(chain)) {
      return res.status(400).json({
        success: false,
        message: 'Approval check only needed for EVM chains'
      });
    }

    // TODO: Check allowance on-chain
    // const allowance = await evmTrading.checkAllowance(chain, tokenAddress, walletAddress, spenderAddress);

    res.status(200).json({
      success: true,
      approved: false,
      allowance: '0',
      spenderAddress: spenderAddress || 'router_address_here',
      message: 'Approval check - PLACEHOLDER (on-chain query not implemented yet)'
    });

  } catch (error) {
    logger.error('Check approval failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to check approval',
      error: error.message
    });
  }
};

// ============ BUILD APPROVAL TRANSACTION (EVM ONLY) ============
const buildApprovalTransaction = async (req, res) => {
  try {
    const userId = req.user.id;
    const { walletId, chain, tokenAddress, spenderAddress, amount } = req.body;

    if (!walletId || !chain || !tokenAddress) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: walletId, chain, tokenAddress'
      });
    }

    if (!EVM_CHAINS.includes(chain)) {
      return res.status(400).json({
        success: false,
        message: 'Approval only needed for EVM chains'
      });
    }

    // Verify wallet
    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    logger.tx('build-approval', { chain, tokenAddress });

    // TODO: Build approval transaction
    // const approveTx = await evmTrading.buildApprovalTx(chain, tokenAddress, spenderAddress, amount);

    const chainConfig = getChainConfig(chain);
    const unsignedTx = {
      to: tokenAddress,
      data: '0x095ea7b3' + '0'.repeat(64), // approve(address,uint256) placeholder
      value: '0',
      chainId: chainConfig.chainId,
      gasLimit: '60000',
    };

    res.status(200).json({
      success: true,
      message: 'Approval transaction built - PLACEHOLDER',
      transaction: unsignedTx,
      wallet: {
        address: wallet.address
      }
    });

  } catch (error) {
    logger.error('Build approval transaction failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to build approval transaction',
      error: error.message
    });
  }
};

// ============ GET TRANSACTION HISTORY ============
const getTransactionHistory = async (req, res) => {
  try {
    const userId = req.user.id;
    const { walletId, chain, type, includeApprovals, limit = 50, offset = 0 } = req.query;

    const query = { userId };
    // Whitelist filter values to prevent NoSQL injection
    if (walletId && typeof walletId === 'string' && /^[a-fA-F0-9]{24}$/.test(walletId)) query.walletId = walletId;
    if (chain && typeof chain === 'string' && isChainEnabled(chain)) query.chain = chain;
    const VALID_TX_TYPES = ['buy', 'sell', 'swap', 'transfer', 'stake', 'unstake', 'approval'];
    if (type && typeof type === 'string' && VALID_TX_TYPES.includes(type)) {
      query.type = type;
    } else if (includeApprovals !== 'true') {
      // By default, exclude approval transactions from history
      query.type = { $in: ['buy', 'sell', 'swap', 'transfer', 'stake', 'unstake'] };
    }

    const transactions = await Transaction.find(query)
      .sort({ createdAt: -1 })
      .skip(parseInt(offset))
      .limit(parseInt(limit))
      .lean();

    const total = await Transaction.countDocuments(query);

    // Format transactions with explorer URLs
    const formattedTxs = transactions.map(tx => {
      const explorerUrl = getExplorerUrl(tx.chain, tx.txHash);
      const tokenDecimals = tx.tokenDecimals || (isSolanaChain(tx.chain) ? 9 : 18);
      // Native token decimals: Solana = 9 (lamports), EVM = 18 (wei)
      const nativeDecimals = isSolanaChain(tx.chain) ? 9 : 18;

      // Format amounts based on transaction type
      // BUY: amountIn = native (nativeDecimals), amountOut = token (tokenDecimals)
      // SELL: amountIn = token (tokenDecimals), amountOut = native (nativeDecimals)
      let amountInFormatted = tx.amountIn || '0';
      let amountOutFormatted = tx.amountOut || '0';

      // Helper to check if value needs formatting (is a raw wei/lamports value)
      // Values are raw if they're numeric strings without decimals
      const needsFormatting = (val) => {
        if (!val || val === '0') return false;
        const num = parseFloat(val);
        // If it's already a small decimal (like 0.1), don't divide again
        // Raw values are typically large integers (wei/lamports)
        return num > 1 && !val.includes('.');
      };

      try {
        if (tx.type === 'buy') {
          // Buy: spent native token, got tokens
          if (needsFormatting(tx.amountIn)) {
            amountInFormatted = (parseFloat(tx.amountIn) / Math.pow(10, nativeDecimals)).toFixed(6);
          }
          if (needsFormatting(tx.amountOut)) {
            amountOutFormatted = (parseFloat(tx.amountOut) / Math.pow(10, tokenDecimals)).toFixed(4);
          }
        } else if (tx.type === 'sell') {
          // Sell: sold tokens, got native token
          if (needsFormatting(tx.amountIn)) {
            amountInFormatted = (parseFloat(tx.amountIn) / Math.pow(10, tokenDecimals)).toFixed(4);
          }
          if (needsFormatting(tx.amountOut)) {
            amountOutFormatted = (parseFloat(tx.amountOut) / Math.pow(10, nativeDecimals)).toFixed(6);
          }
        } else {
          // Generic: use tokenDecimals for both
          if (needsFormatting(tx.amountIn)) {
            amountInFormatted = (parseFloat(tx.amountIn) / Math.pow(10, tokenDecimals)).toFixed(6);
          }
          if (needsFormatting(tx.amountOut)) {
            amountOutFormatted = (parseFloat(tx.amountOut) / Math.pow(10, tokenDecimals)).toFixed(6);
          }
        }
      } catch (e) { /* keep raw values */ }

      // Get native symbol for the chain
      const nativeSymbols = {
        ethereum: 'ETH', base: 'ETH', arbitrum: 'ETH', polygon: 'MATIC',
        optimism: 'ETH', avalanche: 'AVAX', bsc: 'BNB', solana: 'SOL'
      };
      const nativeSymbol = nativeSymbols[tx.chain] || 'ETH';

      return {
        _id: tx._id,
        txHash: tx.txHash,
        type: tx.type,
        status: tx.status,
        chain: tx.chain,
        tokenAddress: tx.tokenAddress,
        tokenSymbol: tx.tokenSymbol || 'Unknown',
        nativeSymbol,
        amountIn: tx.amountIn,
        amountOut: tx.amountOut,
        amountInFormatted,
        amountOutFormatted,
        explorerUrl,
        timestamp: tx.blockTimestamp || tx.createdAt,
        createdAt: tx.createdAt
      };
    });

    res.status(200).json({
      success: true,
      transactions: formattedTxs,
      pagination: {
        total,
        limit: parseInt(limit),
        offset: parseInt(offset),
        hasMore: total > parseInt(offset) + transactions.length
      }
    });

  } catch (error) {
    logger.error('Get transaction history failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get transaction history',
      error: error.message
    });
  }
};

// ============ CLEAR TRANSACTION HISTORY (ADMIN ONLY) ============
const clearTransactionHistory = async (req, res) => {
  try {
    const userId = req.user.id;

    // Check if user is admin (role is on the Mongoose document)
    const role = req.user.role;
    if (role !== 'admin' && role !== 'superadmin') {
      return res.status(403).json({
        success: false,
        message: 'Only admins can clear transaction history'
      });
    }

    // Delete all transactions for this user
    const result = await Transaction.deleteMany({ userId });

    logger.info('Cleared transaction history', { count: result.deletedCount });

    res.status(200).json({
      success: true,
      message: `Cleared ${result.deletedCount} transactions`,
      deletedCount: result.deletedCount
    });

  } catch (error) {
    logger.error('Clear transaction history failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to clear transaction history',
      error: error.message
    });
  }
};

// ============ HELPER FUNCTIONS ============

// Map DexScreener dexId + labels to our config DEX name
function mapDexScreenerToDexName(chain, dexId, version) {
  if (!dexId) return null; // Will use default
  
  const dexLower = dexId.toLowerCase();
  const ver = (version || 'v2').toLowerCase();
  
  // Chain-specific mappings - MUST match config exactly (case-sensitive)
  // Config uses "UniSwapV2/V3" (capital S) for most chains
  const chainMappings = {
    ethereum: {
      'uniswap': ver === 'v4' ? 'UniSwapV4' : ver === 'v3' ? 'UniSwapV3' : 'UniSwapV2',
      'sushiswap': 'SushiSwap',
      'sushi': 'SushiSwap',
      'trench': null, // Intercepted before standard DEX flow
    },
    base: {
      'aerodrome': 'Aerodrome',
      'aero': 'Aerodrome',
      'baseswap': 'BaseSwap',
      'base-swap': 'BaseSwap',
      'alienbase': 'AlienBase',
      'alien-base': 'AlienBase',
      'uniswap': ver === 'v4' ? 'UniSwapV4' : ver === 'v3' ? 'UniSwapV3' : 'UniSwapV2',
      'clanker': 'UniSwapV4',
      'sushiswap': 'SushiSwap',
      'sushi': 'SushiSwap',
    },
    bsc: {
      'pancakeswap': ver === 'v3' ? 'PancakeSwapV3' : 'PancakeSwapV2',
      'uniswap': ver === 'v3' ? 'UniSwapV3' : 'UniSwapV2',
      'biswap': 'BiSwap',
      'apeswap': 'ApeSwap',
    },
    arbitrum: {
      'uniswap': ver === 'v4' ? 'UniSwapV4' : ver === 'v3' ? 'UniSwapV3' : 'UniSwapV2',
      'camelot': 'Camelot',
      'sushiswap': 'SushiSwap',
    },
    polygon: {
      'uniswap': ver === 'v3' ? 'UniSwapV3' : 'UniSwapV2',
      'quickswap': ver === 'v3' ? 'QuickSwapV3' : 'QuickSwap',
      'sushiswap': 'SushiSwap',
    },
    avalanche: {
      'traderjoe': ver.includes('2') ? 'TraderJoeV2' : 'TraderJoe',
      'joe': ver.includes('2') ? 'TraderJoeV2' : 'TraderJoe',
      'pangolin': 'Pangolin',
      'sushiswap': 'SushiSwap',
    },
  };
  
  const chainMap = chainMappings[chain] || {};
  return chainMap[dexLower] || null;
}

// Get native wrapped token address for chain
function getNativeWrappedAddress(chain) {
  const addresses = {
    ethereum: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', // WETH
    base: '0x4200000000000000000000000000000000000006',     // WETH
    arbitrum: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', // WETH
    polygon: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',  // WMATIC
    avalanche: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7', // WAVAX
    bsc: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',      // WBNB
  };
  return addresses[chain] || addresses.ethereum;
}

// ============ EXECUTE BUY (SERVER-SIDE SIGNING) ============
// Complete buy flow: build → sign → broadcast (all server-side)
// OPTIMIZED: Returns immediately after broadcast by default (async confirmation)
const executeBuy = async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      walletId,
      chain,
      tokenAddress,
      pairAddress,
      amountIn,
      slippage,
      password,          // User's password for decrypting private key
      tokenSymbol,
      tokenDecimals,
      priceNative,
      dexId,
      dexVersion,
      labels,            // DexScreener labels (e.g., ['CPMM'] for Raydium CPMM)
      quoteToken,
      waitForConfirmation = false, // If false, returns immediately after broadcast (faster)
      approveAfterBuy = false,     // If true, auto-approve token for selling after buy
      gasSettings = null,          // User's gas settings { mode, multiplier, maxFeeGwei, priorityFeeGwei, gasPriceGwei }
    } = req.body;

    // Debug logging - trace exactly what extension is sending
    logger.info('EXECUTE-BUY REQUEST', {
      chain,
      tokenAddress,
      pairAddress,
      tokenSymbol,
      dexId,
      dexVersion,
      labels,
      amountIn,
      // Check if address format matches chain
      addressLooksLikeEVM: tokenAddress?.startsWith('0x'),
      addressLooksLikeSolana: tokenAddress && !tokenAddress.startsWith('0x') && tokenAddress.length >= 32,
    });

    // ===== VALIDATION =====
    if (!walletId || !chain || !tokenAddress || !amountIn || !password) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: walletId, chain, tokenAddress, amountIn, password'
      });
    }

    if (!isChainEnabled(chain)) {
      return res.status(400).json({
        success: false,
        message: `Chain ${chain} is not enabled`
      });
    }

    // Validate token address format matches chain type
    if (isSolanaChain(chain) && tokenAddress.startsWith('0x')) {
      logger.error('CHAIN_ADDRESS_MISMATCH', { chain, tokenAddress, tokenSymbol });
      return res.status(400).json({
        success: false,
        message: 'Invalid token address for Solana chain. EVM address detected. Please refresh the page.',
        code: 'CHAIN_ADDRESS_MISMATCH'
      });
    }

    // Get wallet WITH encrypted private key
    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    // Check if wallet has encrypted key
    if (!wallet.encryptedPrivateKey || !wallet.encryptedPrivateKey.encrypted) {
      return res.status(400).json({
        success: false,
        message: 'Wallet has no stored private key. Please re-import the wallet.'
      });
    }

    // Verify wallet type matches chain
    const evmChain = isEvmChain(chain);
    if (evmChain && wallet.type !== 'EVM') {
      return res.status(400).json({
        success: false,
        message: 'EVM chain requires EVM wallet'
      });
    }

    // ===== DECRYPT PRIVATE KEY =====
    let privateKey;
    try {
      privateKey = decryptPrivateKey(wallet.encryptedPrivateKey, password);
    } catch (decryptError) {
      logger.error('Decryption failed', decryptError);
      return res.status(401).json({
        success: false,
        error: 'Wrong password. Try re-importing wallet if password changed.'
      });
    }

    // ===== CALCULATE FEES =====
    const feeInfo = await calculateTradeFee(userId, chain, amountIn);

    // ===== VALIDATE BALANCE =====
    const balanceCheck = await validateSufficientBalance(
      wallet.address,
      chain,
      amountIn,
      true
    );

    if (!balanceCheck.hasSufficient) {
      return res.status(400).json({
        success: false,
        message: 'Insufficient balance',
        details: {
          balance: balanceCheck.balance,
          required: balanceCheck.totalNeeded,
          shortfall: balanceCheck.shortfall
        }
      });
    }

    logger.tx('execute-buy', { chain, tokenAddress, amount: amountIn });

    const chainConfig = getChainConfig(chain);
    const feeConfig = getFeeConfig();

    // ===== SOLANA CHAIN HANDLING =====
    if (isSolanaChain(chain)) {
      // Verify wallet type
      if (wallet.type !== 'SOLANA') {
        return res.status(400).json({
          success: false,
          message: 'Solana chain requires Solana wallet'
        });
      }

      // Extract Solana priority fee from gasSettings
      const solanaPriorityFee = gasSettings?.priorityFee || null;

      // Build Solana swap transaction via PumpPortal
      const swapResult = await solanaTrading.buildBuyTx({
        walletAddress: wallet.address,
        tokenAddress,
        amountIn: feeInfo.amountAfterFee.toString(),
        slippage: slippage || 10,
        priorityFee: solanaPriorityFee,
        dexId,       // Pass DexScreener dexId for pool detection
        labels,      // Pass DexScreener labels (e.g., ['CPMM'])
      });

      if (!swapResult.success) {
        return res.status(400).json({
          success: false,
          message: swapResult.error || 'Failed to build Solana transaction'
        });
      }

      // Sign the transaction with Solana keypair
      const { Keypair, VersionedTransaction } = require('@solana/web3.js');
      const bs58 = require('bs58');

      let keypair;
      try {
        // Solana private keys can be base58 or raw bytes
        if (privateKey.length === 88 || privateKey.length === 87) {
          // Base58 encoded (64 bytes = ~88 chars)
          keypair = Keypair.fromSecretKey(bs58.decode(privateKey));
        } else if (privateKey.startsWith('[') || Array.isArray(privateKey)) {
          // JSON array format
          const secretKey = typeof privateKey === 'string' ? JSON.parse(privateKey) : privateKey;
          keypair = Keypair.fromSecretKey(Uint8Array.from(secretKey));
        } else {
          // Try base58 decode anyway
          keypair = Keypair.fromSecretKey(bs58.decode(privateKey));
        }
      } catch (keyError) {
        logger.error('Solana keypair creation failed', keyError);
        return res.status(400).json({
          success: false,
          message: 'Invalid Solana private key format'
        });
      }

      // Deserialize and sign the transaction
      const txBuffer = Buffer.from(swapResult.transaction.serializedTransaction, 'base64');
      const transaction = VersionedTransaction.deserialize(txBuffer);
      transaction.sign([keypair]);

      // Serialize the signed transaction
      const signedTx = Buffer.from(transaction.serialize()).toString('base64');

      // Broadcast the signed transaction
      const broadcastResult = await solanaTrading.broadcastTx(signedTx, {
        lastValidBlockHeight: swapResult.transaction.lastValidBlockHeight,
        skipPreflight: false,
      });

      if (!broadcastResult.success) {
        return res.status(500).json({
          success: false,
          message: 'Failed to broadcast Solana transaction',
          error: broadcastResult.error
        });
      }

      // Get USD price for calculations
      const priceData = getPriceForChain(chain);
      const nativePriceUsd = priceData?.usd || 0;
      const amountInFloat = parseFloat(amountIn);

      // Try to get actual swap amounts from transaction
      let actualAmountIn = swapResult.quote?.amountInLamports || (amountInFloat * 1e9).toString();
      let actualAmountOut = null;

      try {
        const swapAmounts = await solanaTrading.getSwapAmounts(
          broadcastResult.signature,
          wallet.address,
          tokenAddress
        );
        if (swapAmounts) {
          // For buy: SOL goes out (negative), tokens come in (positive)
          if (swapAmounts.solChangeAbs > 0) {
            actualAmountIn = swapAmounts.solChangeAbs.toString();
          }
          if (swapAmounts.tokenChange && BigInt(swapAmounts.tokenChange) > 0) {
            actualAmountOut = swapAmounts.tokenChange;
          }
        }
      } catch (parseError) {
        logger.warn('[SOLANA] Could not parse swap amounts, using estimates', { error: parseError.message });
      }

      // Record transaction in database
      await Transaction.create({
        userId,
        walletId,
        txHash: broadcastResult.signature,
        chain,
        type: 'buy',
        status: 'confirmed',
        tokenAddress,
        tokenSymbol: tokenSymbol || swapResult.quote?.outputMint || 'Unknown',
        tokenDecimals: tokenDecimals || 9,
        dexId: dexId || swapResult.quote?.pool || 'pumpportal',
        dexVersion: dexVersion || null,
        amountIn: actualAmountIn,
        amountOut: actualAmountOut,
        amountInUsd: amountInFloat * nativePriceUsd,
        nativePriceUsd,
        feeAmount: feeInfo.isExempt ? 0 : feeInfo.feeAmount,
        feeAmountUsd: feeInfo.isExempt ? 0 : feeInfo.feeAmount * nativePriceUsd,
        from: wallet.address,
        to: tokenAddress,
        blockTimestamp: new Date(),
      });

      // ===== SAVE TO PORTFOLIO =====
      try {
        await UserHolding.findOrCreate({
          userId,
          walletId,
          chain,
          tokenAddress,
          tokenSymbol: tokenSymbol || 'Unknown',
          tokenName: tokenSymbol || 'Unknown',
          tokenDecimals: tokenDecimals || 9,
          pairAddress: pairAddress || null,
          dexId: dexId || swapResult.quote?.pool || 'pumpportal',
          dexVersion: dexVersion || null,
          quoteToken: { address: solanaTrading.getConfig().NATIVE_SOL, symbol: 'SOL' },
          priceNative: null
        });
      } catch (holdingError) {
        logger.error('Failed to save Solana holding', holdingError);
      }

      // ===== ACCUMULATE FEE =====
      let feeCollectionResult = null;
      if (!feeInfo.isExempt && feeInfo.feeAmount > 0) {
        const accumulateResult = await accumulateFee(userId, chain, feeInfo.feeAmount, nativePriceUsd);
        logger.info('Solana fee accumulated', { amount: feeInfo.feeAmount, amountUsd: feeInfo.feeAmount * nativePriceUsd, chain, totalPendingUsd: accumulateResult.totalPendingUsd });

        // Check if TOTAL pending fees across all chains reached threshold
        const collectionCheck = await shouldCollectFees(userId);
        if (collectionCheck.shouldCollect) {
          // Auto-collect fees using Solana transfer
          feeCollectionResult = await autoCollectFeesSolana(
            userId, walletId, wallet.address, keypair, chain, collectionCheck, nativePriceUsd, feeConfig
          );
        }
      }

      // Clear private key from memory
      privateKey = null;

      return res.status(200).json({
        success: true,
        message: 'Solana buy transaction confirmed',
        txHash: broadcastResult.signature,
        explorerUrl: broadcastResult.explorerUrl,
        status: 'confirmed',
        transactions: [{ type: 'swap', hash: broadcastResult.signature, status: 'confirmed' }],
        quote: {
          amountIn: amountIn,
          amountOut: swapResult.quote?.expectedOutFormatted,
          router: 'Jupiter',
        },
        fee: {
          amount: feeInfo.feeAmount,
          percent: feeInfo.feePercentDisplay,
          isExempt: feeInfo.isExempt,
          accumulated: !feeInfo.isExempt && feeInfo.feeAmount > 0,
          collected: feeCollectionResult,
        },
      });
    }

    // ===== EVM CHAIN HANDLING =====
    const provider = evmTrading.getProvider(chain);
    const broadcastProvider = evmTrading.getBroadcastProvider(chain);
    const signer = new ethers.Wallet(privateKey, broadcastProvider);

    // ===== CHECK FOR FOUR.MEME TOKEN (BSC ONLY) =====
    // IMPORTANT: Only use four.meme flow if:
    // 1. dexId is explicitly 'fourmeme', OR
    // 2. No valid DEX ID is provided (null/undefined) AND token looks like four.meme
    // If DexScreener says it's on a real DEX (pancakeswap, uniswap, etc.), use that DEX instead
    const hasValidDexIdBuy = dexId && dexId !== 'fourmeme' && dexId !== 'unknown';
    const shouldUseFourMemeBuy = chain === 'bsc' && (
      dexId === 'fourmeme' ||
      (!hasValidDexIdBuy && fourMemeService.isFourMemeToken(tokenAddress))
    );
    if (shouldUseFourMemeBuy) {
      // Extract clean token address (remove :4meme suffix if present)
      const cleanTokenAddress = fourMemeService.extractFourMemeTokenAddress(tokenAddress) || tokenAddress;
      logger.tx('four-meme-buy', { chain, tokenAddress: cleanTokenAddress });

      // Get gas settings - apply user's gas settings (BSC is legacy chain)
      const feeData = await provider.getFeeData();
      const userGasParams = applyGasSettings(feeData, gasSettings, true);
      const fourMemeGasSettings = {
        gasPrice: userGasParams.gasPrice,
        gasLimit: 350000n,
      };

      // Convert slippage from percent to basis points (e.g., 5% -> 500 bps)
      const slippageBps = Math.floor((slippage || 5) * 100);

      // Execute buy using four.meme service (auto-detects bonding curve vs PCS V2)
      const result = await fourMemeService.executeFourMemeBuy(
        signer,
        provider,
        cleanTokenAddress,
        amountIn,
        slippageBps,
        fourMemeGasSettings
      );

      if (!result.success) {
        return res.status(500).json({
          success: false,
          message: 'Four.meme buy failed',
          error: result.error
        });
      }

      // Convert amountIn to wei for storage
      const amountInWei = ethers.parseEther(amountIn.toString()).toString();

      // Get USD price for calculations
      const priceData = getPriceForChain(chain);
      const nativePriceUsd = priceData?.usd || 0;
      const amountInFloat = parseFloat(amountIn);

      // Calculate gas cost (use actual gas used from receipt if available, otherwise estimate)
      const actualGasUsed = result.receipt?.gasUsed ? BigInt(result.receipt.gasUsed) : fourMemeGasSettings.gasLimit;
      const buyGasCostUsd = calculateGasCostUsd(actualGasUsed, fourMemeGasSettings.gasPrice, nativePriceUsd);

      // Record transaction in database
      await Transaction.create({
        userId,
        walletId,
        txHash: result.txHash,
        chain,
        type: 'buy',
        status: 'confirmed',
        tokenAddress: cleanTokenAddress,
        tokenSymbol: tokenSymbol || 'Unknown',
        tokenDecimals: tokenDecimals || 18,
        dexId: 'fourmeme',
        dexVersion: null,
        amountIn: amountInWei,
        amountOut: result.tokensReceived,
        amountInUsd: amountInFloat * nativePriceUsd,
        nativePriceUsd,
        feeAmount: feeInfo.isExempt ? 0 : feeInfo.feeAmount,
        feeAmountUsd: feeInfo.isExempt ? 0 : feeInfo.feeAmount * nativePriceUsd,
        gasCostUsd: buyGasCostUsd,
        from: wallet.address,
        to: cleanTokenAddress,
        blockNumber: result.receipt?.blockNumber,
        blockTimestamp: new Date(),
      });

      // ===== ACCUMULATE FEE =====
      let feeCollectionResult = null;
      if (!feeInfo.isExempt && feeInfo.feeAmount > 0) {
        // Accumulate fee with both native and USD values
        const accumulateResult = await accumulateFee(userId, chain, feeInfo.feeAmount, nativePriceUsd);
        logger.info('Fee accumulated', { amount: feeInfo.feeAmount, amountUsd: feeInfo.feeAmount * nativePriceUsd, chain, totalPendingUsd: accumulateResult.totalPendingUsd });

        // Check if TOTAL pending fees across all chains reached threshold
        const collectionCheck = await shouldCollectFees(userId);
        if (collectionCheck.shouldCollect) {
          // Calculate amount to collect in current chain's native token
          const amountToCollectNative = nativePriceUsd > 0 ? collectionCheck.totalPendingUsd / nativePriceUsd : 0;

          if (amountToCollectNative > 0) {
            const feeNonce = await provider.getTransactionCount(wallet.address, 'pending');
            const feeAmountWei = ethers.parseEther(amountToCollectNative.toFixed(18));

            const feeTx = {
              to: feeConfig.treasuryEvm,
              value: feeAmountWei,
              data: '0x',
              chainId: chainConfig.chainId,
              nonce: feeNonce,
              gasLimit: 21000n,
              gasPrice: feeData.gasPrice,
            };

            try {
              const signedFee = await signer.signTransaction(feeTx);
              const feeTxResponse = await broadcastProvider.broadcastTransaction(signedFee);
              logger.tx('fee-collection', { chain, txHash: feeTxResponse.hash, amountNative: amountToCollectNative, amountUsd: collectionCheck.totalPendingUsd });

              // Clear ALL pending fees after successful collection
              await collectPendingFees(userId, collectionCheck.totalPendingUsd);

              feeCollectionResult = {
                collected: true,
                amountNative: amountToCollectNative,
                amountUsd: collectionCheck.totalPendingUsd,
                txHash: feeTxResponse.hash,
              };
            } catch (feeError) {
              logger.error('Fee collection failed', feeError);
              // Fees remain pending, will be collected on next trade
            }
          }
        }
      }

      // ===== SAVE TO PORTFOLIO =====
      try {
        await UserHolding.findOrCreate({
          userId,
          walletId,
          chain,
          tokenAddress: cleanTokenAddress,
          tokenSymbol: tokenSymbol || 'Unknown',
          tokenName: tokenSymbol,
          tokenDecimals: tokenDecimals || 18,
          pairAddress,
          dexId: 'fourmeme',
          dexVersion: null,
          quoteToken: { address: fourMemeService.WBNB, symbol: 'WBNB' },
          priceNative
        });
      } catch (holdingError) {
        logger.error('Failed to save holding', holdingError);
      }

      // ===== RECORD TRADE STATS =====
      try {
        const priceData = getPriceForChain(chain);
        const priceUsd = priceData?.usd || 0;
        await recordTrade(userId, chain, parseFloat(amountIn), feeInfo.feeAmount, priceUsd);
      } catch (recordError) {
        logger.error('Failed to record trade stats', recordError);
      }

      // ===== APPROVE AFTER BUY (approve correct router based on token status) =====
      let approvalResult = null;
      if (approveAfterBuy) {
        try {
          // Check token status to determine which router to approve
          // If still on bonding curve: approve four.meme router
          // If migrated to PCS V2: approve PCS V2 router
          const tokenInfo = await fourMemeService.getFourMemeTokenInfo(provider, cleanTokenAddress);
          const routerToApprove = tokenInfo.liquidityAdded
            ? fourMemeService.PCS_V2_ROUTER
            : fourMemeService.FOUR_MEME_ROUTER;
          const routerName = tokenInfo.liquidityAdded ? 'PCS_V2' : 'FOUR_MEME';

          logger.tx('approve-after-buy-fourmeme', {
            chain,
            tokenAddress: cleanTokenAddress,
            router: routerToApprove,
            routerName,
            liquidityAdded: tokenInfo.liquidityAdded
          });

          // Check on-chain allowance first to avoid duplicate approvals
          const ERC20_ABI = [
            'function approve(address spender, uint256 amount) returns (bool)',
            'function allowance(address owner, address spender) view returns (uint256)'
          ];
          const tokenContract = new ethers.Contract(cleanTokenAddress, ERC20_ABI, provider);

          const currentAllowance = await tokenContract.allowance(wallet.address, routerToApprove);
          const APPROVAL_THRESHOLD = ethers.MaxUint256 / 2n; // If allowance is at least half of max, skip

          if (currentAllowance >= APPROVAL_THRESHOLD) {
            logger.tx('approve-after-buy-skip-fourmeme', {
              chain,
              tokenAddress: cleanTokenAddress,
              router: routerToApprove,
              routerName,
              reason: 'already-approved',
              currentAllowance: currentAllowance.toString()
            });
            approvalResult = {
              success: true,
              skipped: true,
              reason: 'Token already approved',
              router: routerToApprove,
              routerName,
            };
          } else {
            const approveNonce = await provider.getTransactionCount(wallet.address, 'pending');

            const approveData = tokenContract.interface.encodeFunctionData('approve', [
              routerToApprove,
              ethers.MaxUint256
            ]);

            const approveTx = {
              to: cleanTokenAddress,
              data: approveData,
              value: 0n,
              chainId: chainConfig.chainId,
              nonce: approveNonce,
              gasLimit: 100000n,
              gasPrice: feeData.gasPrice,
            };

            const signedApprove = await signer.signTransaction(approveTx);
            const approveTxResponse = await broadcastProvider.broadcastTransaction(signedApprove);

            logger.tx('approve-after-buy-broadcast', { chain, txHash: approveTxResponse.hash, routerName });

            // Calculate approval gas cost
            const approvalGasCost = calculateGasCostUsd(approveTx.gasLimit, approveTx.gasPrice, nativePriceUsd);

            // Save approval transaction to database
            await Transaction.create({
              userId,
              walletId,
              txHash: approveTxResponse.hash,
              chain,
              type: 'approve',
              status: 'pending',
              tokenAddress: cleanTokenAddress,
              tokenSymbol: tokenSymbol || 'Unknown',
              dexId: 'fourmeme',
              amountIn: '0',
              gasCostUsd: approvalGasCost,
              nativePriceUsd,
              from: wallet.address,
              to: cleanTokenAddress,
            });

            approvalResult = {
              success: true,
              txHash: approveTxResponse.hash,
              router: routerToApprove,
              routerName,
            };
          }
        } catch (approveError) {
          logger.error('Approve after buy failed (four.meme)', approveError);
          approvalResult = {
            success: false,
            error: approveError.message,
          };
        }
      }

      // Clear private key from memory
      privateKey = null;

      // ===== SUCCESS RESPONSE =====
      return res.status(200).json({
        success: true,
        message: 'Four.meme buy executed successfully',
        txHash: result.txHash,
        explorerUrl: getExplorerUrl(chain, result.txHash),
        transactions: [{ type: 'swap', hash: result.txHash, status: 'confirmed' }],
        quote: {
          amountIn: amountIn,
          amountOut: result.tokensReceived,
          router: 'four.meme',
        },
        fee: {
          amount: feeInfo.feeAmount,
          percent: feeInfo.feePercentDisplay,
          isExempt: feeInfo.isExempt,
          accumulated: !feeInfo.isExempt && feeInfo.feeAmount > 0,
          collected: feeCollectionResult,
          threshold: feeConfig.collectThreshold,
        },
        approval: approvalResult,
      });
    }

    // ===== CHECK FOR TRENCH TOKEN (ETHEREUM ONLY) =====
    const hasValidDexIdBuyEth = dexId && dexId !== 'trench' && dexId !== 'unknown';
    const shouldUseTrenchBuy = chain === 'ethereum' && (
      dexId === 'trench' ||
      (!hasValidDexIdBuyEth && trenchService.isTrenchToken(tokenAddress))
    );
    if (shouldUseTrenchBuy) {
      const cleanTokenAddress = trenchService.extractTrenchTokenAddress(tokenAddress) || tokenAddress;
      logger.tx('trench-buy', { chain, tokenAddress: cleanTokenAddress });

      // Get gas settings - EIP-1559 for Ethereum
      const feeData = await provider.getFeeData();
      const userGasParams = applyGasSettings(feeData, gasSettings, false);
      const trenchGasSettings = {
        maxFeePerGas: userGasParams.maxFeePerGas,
        maxPriorityFeePerGas: userGasParams.maxPriorityFeePerGas,
        gasLimit: 400000n,
      };

      // Execute buy using trench service
      const result = await trenchService.executeTrenchBuy(
        signer,
        provider,
        cleanTokenAddress,
        amountIn,
        trenchGasSettings
      );

      if (!result.success) {
        return res.status(500).json({
          success: false,
          message: 'Trench buy failed',
          error: result.error
        });
      }

      // Convert amountIn to wei for storage
      const amountInWei = ethers.parseEther(amountIn.toString()).toString();

      // Get USD price for calculations
      const priceData = getPriceForChain(chain);
      const nativePriceUsd = priceData?.usd || 0;
      const amountInFloat = parseFloat(amountIn);

      // Calculate gas cost
      const actualGasUsed = result.receipt?.gasUsed ? BigInt(result.receipt.gasUsed) : trenchGasSettings.gasLimit;
      const buyGasCostUsd = calculateGasCostUsd(actualGasUsed, trenchGasSettings.maxFeePerGas, nativePriceUsd);

      // Record transaction in database
      await Transaction.create({
        userId,
        walletId,
        txHash: result.txHash,
        chain,
        type: 'buy',
        status: 'confirmed',
        tokenAddress: cleanTokenAddress,
        tokenSymbol: tokenSymbol || 'Unknown',
        tokenDecimals: tokenDecimals || 18,
        dexId: 'trench',
        dexVersion: null,
        amountIn: amountInWei,
        amountOut: result.tokensReceived,
        amountInUsd: amountInFloat * nativePriceUsd,
        nativePriceUsd,
        feeAmount: feeInfo.isExempt ? 0 : feeInfo.feeAmount,
        feeAmountUsd: feeInfo.isExempt ? 0 : feeInfo.feeAmount * nativePriceUsd,
        gasCostUsd: buyGasCostUsd,
        from: wallet.address,
        to: cleanTokenAddress,
        blockNumber: result.receipt?.blockNumber,
        blockTimestamp: new Date(),
      });

      // ===== ACCUMULATE FEE =====
      let feeCollectionResult = null;
      if (!feeInfo.isExempt && feeInfo.feeAmount > 0) {
        const accumulateResult = await accumulateFee(userId, chain, feeInfo.feeAmount, nativePriceUsd);
        logger.info('Fee accumulated', { amount: feeInfo.feeAmount, amountUsd: feeInfo.feeAmount * nativePriceUsd, chain, totalPendingUsd: accumulateResult.totalPendingUsd });

        const collectionCheck = await shouldCollectFees(userId);
        if (collectionCheck.shouldCollect) {
          const amountToCollectNative = nativePriceUsd > 0 ? collectionCheck.totalPendingUsd / nativePriceUsd : 0;

          if (amountToCollectNative > 0) {
            const feeNonce = await provider.getTransactionCount(wallet.address, 'pending');
            const feeAmountWei = ethers.parseEther(amountToCollectNative.toFixed(18));

            const feeTx = {
              to: feeConfig.treasuryEvm,
              value: feeAmountWei,
              data: '0x',
              chainId: chainConfig.chainId,
              nonce: feeNonce,
              gasLimit: 21000n,
              maxFeePerGas: feeData.maxFeePerGas,
              maxPriorityFeePerGas: feeData.maxPriorityFeePerGas,
            };

            try {
              const signedFee = await signer.signTransaction(feeTx);
              const feeTxResponse = await broadcastProvider.broadcastTransaction(signedFee);
              logger.tx('fee-collection', { chain, txHash: feeTxResponse.hash, amountNative: amountToCollectNative, amountUsd: collectionCheck.totalPendingUsd });

              await collectPendingFees(userId, collectionCheck.totalPendingUsd);

              feeCollectionResult = {
                collected: true,
                amountNative: amountToCollectNative,
                amountUsd: collectionCheck.totalPendingUsd,
                txHash: feeTxResponse.hash,
              };
            } catch (feeError) {
              logger.error('Fee collection failed', feeError);
            }
          }
        }
      }

      // ===== SAVE TO PORTFOLIO =====
      try {
        await UserHolding.findOrCreate({
          userId,
          walletId,
          chain,
          tokenAddress: cleanTokenAddress,
          tokenSymbol: tokenSymbol || 'Unknown',
          tokenName: tokenSymbol,
          tokenDecimals: tokenDecimals || 18,
          pairAddress,
          dexId: 'trench',
          dexVersion: null,
          quoteToken: { address: trenchService.WETH, symbol: 'WETH' },
          priceNative
        });
      } catch (holdingError) {
        logger.error('Failed to save holding', holdingError);
      }

      // ===== RECORD TRADE STATS =====
      try {
        const priceData = getPriceForChain(chain);
        const priceUsd = priceData?.usd || 0;
        await recordTrade(userId, chain, parseFloat(amountIn), feeInfo.feeAmount, priceUsd);
      } catch (recordError) {
        logger.error('Failed to record trade stats', recordError);
      }

      // ===== APPROVE AFTER BUY (always approve TrenchManager) =====
      let approvalResult = null;
      if (approveAfterBuy) {
        try {
          const routerToApprove = trenchService.TRENCH_MANAGER;

          logger.tx('approve-after-buy-trench', {
            chain,
            tokenAddress: cleanTokenAddress,
            router: routerToApprove,
          });

          const ERC20_ABI_APPROVE = [
            'function approve(address spender, uint256 amount) returns (bool)',
            'function allowance(address owner, address spender) view returns (uint256)'
          ];
          const tokenContract = new ethers.Contract(cleanTokenAddress, ERC20_ABI_APPROVE, provider);

          const currentAllowance = await tokenContract.allowance(wallet.address, routerToApprove);
          const APPROVAL_THRESHOLD = ethers.MaxUint256 / 2n;

          if (currentAllowance >= APPROVAL_THRESHOLD) {
            approvalResult = {
              success: true,
              skipped: true,
              reason: 'Token already approved',
              router: routerToApprove,
              routerName: 'TRENCH_MANAGER',
            };
          } else {
            const approveNonce = await provider.getTransactionCount(wallet.address, 'pending');

            const approveData = tokenContract.interface.encodeFunctionData('approve', [
              routerToApprove,
              ethers.MaxUint256
            ]);

            const approveTx = {
              to: cleanTokenAddress,
              data: approveData,
              value: 0n,
              chainId: chainConfig.chainId,
              nonce: approveNonce,
              gasLimit: 100000n,
              maxFeePerGas: feeData.maxFeePerGas,
              maxPriorityFeePerGas: feeData.maxPriorityFeePerGas,
            };

            const signedApprove = await signer.signTransaction(approveTx);
            const approveTxResponse = await broadcastProvider.broadcastTransaction(signedApprove);

            logger.tx('approve-after-buy-broadcast', { chain, txHash: approveTxResponse.hash, routerName: 'TRENCH_MANAGER' });

            const approvalGasCost = calculateGasCostUsd(approveTx.gasLimit, approveTx.maxFeePerGas, nativePriceUsd);

            await Transaction.create({
              userId,
              walletId,
              txHash: approveTxResponse.hash,
              chain,
              type: 'approve',
              status: 'pending',
              tokenAddress: cleanTokenAddress,
              tokenSymbol: tokenSymbol || 'Unknown',
              dexId: 'trench',
              amountIn: '0',
              gasCostUsd: approvalGasCost,
              nativePriceUsd,
              from: wallet.address,
              to: cleanTokenAddress,
            });

            approvalResult = {
              success: true,
              txHash: approveTxResponse.hash,
              router: routerToApprove,
              routerName: 'TRENCH_MANAGER',
            };
          }
        } catch (approveError) {
          logger.error('Approve after buy failed (trench)', approveError);
          approvalResult = {
            success: false,
            error: approveError.message,
          };
        }
      }

      // Clear private key from memory
      privateKey = null;

      // ===== SUCCESS RESPONSE =====
      return res.status(200).json({
        success: true,
        message: 'Trench buy executed successfully',
        txHash: result.txHash,
        explorerUrl: getExplorerUrl(chain, result.txHash),
        transactions: [{ type: 'swap', hash: result.txHash, status: 'confirmed' }],
        quote: {
          amountIn: amountIn,
          amountOut: result.tokensReceived,
          router: 'trench.today',
        },
        fee: {
          amount: feeInfo.feeAmount,
          percent: feeInfo.feePercentDisplay,
          isExempt: feeInfo.isExempt,
          accumulated: !feeInfo.isExempt && feeInfo.feeAmount > 0,
          collected: feeCollectionResult,
          threshold: feeConfig.collectThreshold,
        },
        approval: approvalResult,
      });
    }

    // ===== STANDARD DEX BUY (NOT FOUR.MEME / TRENCH) =====
    // ===== BUILD TRANSACTION =====
    const dexName = mapDexScreenerToDexName(chain, dexId, dexVersion);
    const nativeWrapped = getNativeWrappedAddress(chain);
    const needsMultiHop = quoteToken &&
      quoteToken.address &&
      quoteToken.address.toLowerCase() !== nativeWrapped.toLowerCase();

    // Build swap transaction - use FULL amountIn (fees are accumulated separately)
    let swapResult;
    try {
      swapResult = await evmTrading.buildBuyTransaction({
        chain,
        walletAddress: wallet.address,
        tokenAddress,
        amountIn: amountIn.toString(), // Use full amount, not reduced by fee
        slippage: slippage || 5,
        dexName,
        quoteToken: needsMultiHop ? quoteToken : null,
        pairAddress,
      });
    } catch (buildErr) {
      return res.status(400).json({
        success: false,
        message: buildErr.message.includes('No liquidity') || buildErr.message.includes('No V4 pool')
          ? 'No liquidity found for this token. The pool may be too thin or not yet available.'
          : `Failed to build swap: ${buildErr.message}`,
      });
    }

    if (!swapResult || !swapResult.transaction) {
      return res.status(400).json({
        success: false,
        message: 'Could not build swap transaction. No pool found or quote failed.',
      });
    }

    // ===== GET NONCE AND GAS =====
    const nonce = await provider.getTransactionCount(wallet.address, 'pending');
    const feeData = await provider.getFeeData();

    // Build transaction with appropriate gas fields (EIP-1559 vs legacy)
    const supportsEIP1559 = feeData.maxFeePerGas !== null;
    const isLegacyChain = chain === 'bsc';

    // Apply user's gas settings (with safety check against chain gas)
    const userGasParams = applyGasSettings(feeData, gasSettings, isLegacyChain);

    const swapTx = {
      to: swapResult.transaction.to,
      data: swapResult.transaction.data,
      value: ethers.toBigInt(swapResult.transaction.value || '0'),
      chainId: chainConfig.chainId,
      nonce: nonce,
      gasLimit: swapResult.transaction.gasLimit ? ethers.toBigInt(swapResult.transaction.gasLimit) : 300000n,
      ...userGasParams,
    };

    const signedSwap = await signer.signTransaction(swapTx);

    // ===== BROADCAST SWAP TRANSACTION =====
    let swapTxHash;
    let swapReceipt;
    try {
      const txResponse = await broadcastProvider.broadcastTransaction(signedSwap);
      swapTxHash = txResponse.hash;
      logger.tx('buy-broadcast', { chain, txHash: swapTxHash });

      // Convert amountIn to wei for storage (it's in ETH format like "0.0001")
      const amountInWei = ethers.parseEther(amountIn.toString()).toString();

      // Get USD price for calculations
      const priceData = getPriceForChain(chain);
      const nativePriceUsd = priceData?.usd || 0;
      const amountInFloat = parseFloat(amountIn);

      // Calculate estimated gas cost
      const gasPrice = userGasParams.gasPrice || userGasParams.maxFeePerGas || feeData.gasPrice;
      const buyGasCostUsd = calculateGasCostUsd(swapTx.gasLimit, gasPrice, nativePriceUsd);

      // Record swap transaction in database
      await Transaction.create({
        userId,
        walletId,
        txHash: swapTxHash,
        chain,
        type: 'buy',
        status: 'pending',
        tokenAddress,
        tokenSymbol: tokenSymbol || 'Unknown',
        tokenDecimals: tokenDecimals || 18,
        dexId: dexId || swapResult.quote?.dexName || null,
        dexVersion: dexVersion || null,
        amountIn: amountInWei,
        amountOut: swapResult.quote?.amountOut?.toString() || swapResult.quote?.expectedOut?.toString(),
        amountInUsd: amountInFloat * nativePriceUsd,
        nativePriceUsd,
        feeAmount: feeInfo.isExempt ? 0 : feeInfo.feeAmount,
        feeAmountUsd: feeInfo.isExempt ? 0 : feeInfo.feeAmount * nativePriceUsd,
        gasCostUsd: buyGasCostUsd,
        from: wallet.address,
        to: tokenAddress,
      });

      // ===== FAST PATH: Return immediately without waiting for confirmation =====
      if (!waitForConfirmation) {
        // Queue background monitoring for confirmation, fees, and DB updates
        asyncTxService.queueConfirmationMonitor({
          txHash: swapTxHash,
          chain,
          provider,
          userId,
          walletId,
          tokenAddress,
          tokenSymbol,
          tokenDecimals,
          amountIn,
          amountOut: swapResult.quote?.amountOut,
          type: 'buy',
          feeInfo,
          signer,
          pairAddress,
          dexId,
          dexVersion,
          quoteToken,
          priceNative,
          approveAfterBuy,
          routerAddress: swapResult.quote?.router,
          dexType: swapResult.quote?.dexType || null,
        });

        // Clear private key from memory
        privateKey = null;

        // Return immediately - confirmation will happen in background
        return res.status(200).json({
          success: true,
          message: 'Buy transaction broadcast successfully (confirming in background)',
          txHash: swapTxHash,
          explorerUrl: getExplorerUrl(chain, swapTxHash),
          status: 'pending',
          transactions: [{ type: 'swap', hash: swapTxHash, status: 'pending' }],
          quote: {
            amountIn: amountIn,
            amountOut: swapResult.quote?.amountOut,
            router: swapResult.quote?.router,
          },
          fee: {
            amount: feeInfo.feeAmount,
            percent: feeInfo.feePercentDisplay,
            isExempt: feeInfo.isExempt,
          },
          async: true, // Indicates confirmation is happening in background
        });
      }

      // ===== BLOCKING PATH: Wait for confirmation (traditional behavior) =====
      swapReceipt = await txResponse.wait(1);

      if (swapReceipt.status === 1) {
        logger.tx('buy-confirmed', { chain, txHash: swapTxHash, block: swapReceipt.blockNumber });
        const buyUpdate = {
          status: 'confirmed',
          blockNumber: swapReceipt.blockNumber,
          blockTimestamp: new Date(),
        };
        // Extract actual token amount received from receipt logs
        const actualAmounts = asyncTxService.extractActualAmounts(
          swapReceipt, 'buy', tokenAddress, tokenDecimals, chain
        );
        if (actualAmounts) {
          buyUpdate.amountOut = actualAmounts.amountOut;
        }
        await Transaction.updateOne({ txHash: swapTxHash }, buyUpdate);
      } else {
        await Transaction.updateOne({ txHash: swapTxHash }, { status: 'failed' });
        return res.status(500).json({
          success: false,
          message: 'Buy transaction failed',
          txHash: swapTxHash,
          explorerUrl: getExplorerUrl(chain, swapTxHash)
        });
      }
    } catch (broadcastError) {
      logger.error('Swap broadcast failed', broadcastError);
      return res.status(500).json({
        success: false,
        message: 'Failed to broadcast swap transaction',
        error: broadcastError.message
      });
    }

    // ===== APPROVE AFTER BUY (if enabled) =====
    const results = [{ type: 'swap', hash: swapTxHash, status: 'confirmed' }];
    let approvalResult = null;

    if (approveAfterBuy && swapResult.quote?.router) {
      try {
        const routerAddress = swapResult.quote.router;
        const isV4Buy = swapResult.quote?.dexType === 'v4';
        const PERMIT2_ADDRESS = '0x000000000022D473030F116dDEE9F6B43aC78BA3';

        // V4 needs approval to Permit2, not the router
        const approveTarget = isV4Buy ? PERMIT2_ADDRESS : routerAddress;
        logger.tx('approve-after-buy', { chain, tokenAddress, target: approveTarget, isV4: isV4Buy });

        const ERC20_ABI = [
          'function approve(address spender, uint256 amount) returns (bool)',
          'function allowance(address owner, address spender) view returns (uint256)'
        ];
        const tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, provider);
        const APPROVAL_THRESHOLD = ethers.MaxUint256 / 2n;

        if (isV4Buy) {
          // V4: Check both allowances + nonce in parallel for speed
          const PERMIT2_ABI = [
            'function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
            'function approve(address token, address spender, uint160 amount, uint48 expiration) external'
          ];
          const permit2Contract = new ethers.Contract(PERMIT2_ADDRESS, PERMIT2_ABI, provider);

          const [erc20Allowance, p2AllowanceResult, baseNonce] = await Promise.all([
            tokenContract.allowance(wallet.address, PERMIT2_ADDRESS),
            permit2Contract.allowance(wallet.address, tokenAddress, routerAddress),
            provider.getTransactionCount(wallet.address, 'pending'),
          ]);

          const needsErc20 = erc20Allowance < APPROVAL_THRESHOLD;
          const [p2Amount, p2Expiration] = p2AllowanceResult;
          const now = Math.floor(Date.now() / 1000);
          const needsPermit2 = !(BigInt(p2Amount) > 0n && Number(p2Expiration) > now);

          if (!needsErc20 && !needsPermit2) {
            logger.tx('approve-after-buy-skip', { chain, tokenAddress, reason: 'both-already-approved' });
            approvalResult = { success: true, skipped: true, reason: 'Both approvals already set' };
          } else {
            const gasParams = {};
            if (supportsEIP1559) {
              gasParams.maxFeePerGas = feeData.maxFeePerGas;
              gasParams.maxPriorityFeePerGas = feeData.maxPriorityFeePerGas;
            } else {
              gasParams.gasPrice = feeData.gasPrice;
            }

            // Build and broadcast both with consecutive nonces (back-to-back, no waiting)
            let currentNonce = baseNonce;
            const approvalPriceData = getPriceForChain(chain);
            const approvalNativePriceUsd = approvalPriceData?.usd || 0;
            const approvalGasPrice = gasParams.gasPrice || gasParams.maxFeePerGas || feeData.gasPrice;

            if (needsErc20) {
              const approveData = tokenContract.interface.encodeFunctionData('approve', [PERMIT2_ADDRESS, ethers.MaxUint256]);
              const signedApprove = await signer.signTransaction({
                to: tokenAddress, data: approveData, value: 0n,
                chainId: chainConfig.chainId, nonce: currentNonce, gasLimit: 100000n, ...gasParams,
              });
              const resp = await broadcastProvider.broadcastTransaction(signedApprove);
              logger.tx('approve-after-buy-broadcast', { chain, txHash: resp.hash, target: PERMIT2_ADDRESS });
              results.push({ type: 'approve', hash: resp.hash, status: 'pending' });

              await Transaction.create({
                userId, walletId, txHash: resp.hash, chain, type: 'approve', status: 'pending',
                tokenAddress, tokenSymbol: tokenSymbol || 'Unknown',
                dexId: dexId || swapResult.quote?.dexName || null, amountIn: '0',
                gasCostUsd: calculateGasCostUsd(100000n, approvalGasPrice, approvalNativePriceUsd),
                nativePriceUsd: approvalNativePriceUsd, from: wallet.address, to: tokenAddress,
              });

              approvalResult = { success: true, txHash: resp.hash, router: PERMIT2_ADDRESS };
              currentNonce++;
            }

            if (needsPermit2) {
              const MAX_UINT48 = 281474976710655;
              const MAX_UINT160 = (1n << 160n) - 1n;
              const p2Data = permit2Contract.interface.encodeFunctionData('approve', [
                tokenAddress, routerAddress, MAX_UINT160, MAX_UINT48,
              ]);
              const signedP2 = await signer.signTransaction({
                to: PERMIT2_ADDRESS, data: p2Data, value: 0n,
                chainId: chainConfig.chainId, nonce: currentNonce, gasLimit: 80000n, ...gasParams,
              });
              const resp = await broadcastProvider.broadcastTransaction(signedP2);
              logger.tx('approve-after-buy-permit2-broadcast', { chain, txHash: resp.hash });
              results.push({ type: 'permit2-approve', hash: resp.hash, status: 'pending' });
            }
          }
        } else {
          // Non-V4: single ERC20 approve to router
          const currentAllowance = await tokenContract.allowance(wallet.address, routerAddress);

          if (currentAllowance >= APPROVAL_THRESHOLD) {
            logger.tx('approve-after-buy-skip', { chain, tokenAddress, router: routerAddress, reason: 'already-approved' });
            approvalResult = { success: true, skipped: true, reason: 'Token already approved', router: routerAddress };
          } else {
            const approveNonce = await provider.getTransactionCount(wallet.address, 'pending');
            const approveData = tokenContract.interface.encodeFunctionData('approve', [routerAddress, ethers.MaxUint256]);
            const approveTx = {
              to: tokenAddress, data: approveData, value: 0n,
              chainId: chainConfig.chainId, nonce: approveNonce, gasLimit: 100000n,
            };
            if (supportsEIP1559) {
              approveTx.maxFeePerGas = feeData.maxFeePerGas;
              approveTx.maxPriorityFeePerGas = feeData.maxPriorityFeePerGas;
            } else {
              approveTx.gasPrice = feeData.gasPrice;
            }

            const signedApprove = await signer.signTransaction(approveTx);
            const approveTxResponse = await broadcastProvider.broadcastTransaction(signedApprove);
            logger.tx('approve-after-buy-broadcast', { chain, txHash: approveTxResponse.hash });
            results.push({ type: 'approve', hash: approveTxResponse.hash, status: 'pending' });

            const approvalPriceData = getPriceForChain(chain);
            const approvalNativePriceUsd = approvalPriceData?.usd || 0;
            const approvalGasPrice = approveTx.gasPrice || approveTx.maxFeePerGas || feeData.gasPrice;

            await Transaction.create({
              userId, walletId, txHash: approveTxResponse.hash, chain, type: 'approve', status: 'pending',
              tokenAddress, tokenSymbol: tokenSymbol || 'Unknown',
              dexId: dexId || swapResult.quote?.dexName || null, amountIn: '0',
              gasCostUsd: calculateGasCostUsd(approveTx.gasLimit, approvalGasPrice, approvalNativePriceUsd),
              nativePriceUsd: approvalNativePriceUsd, from: wallet.address, to: tokenAddress,
            });

            approvalResult = { success: true, txHash: approveTxResponse.hash, router: routerAddress };
          }
        }

        // Don't wait for approval confirmation - let it confirm in background
      } catch (approveError) {
        logger.error('Approve after buy failed', approveError);
        // Don't fail the buy if approval fails - just log it
        approvalResult = {
          success: false,
          error: approveError.message,
        };
      }
    }

    // ===== ACCUMULATE FEE (only after successful swap broadcast) =====
    let feeCollectionResult = null;

    if (!feeInfo.isExempt && feeInfo.feeAmount > 0) {
      // Accumulate fee with both native and USD values
      const accumulateResult = await accumulateFee(userId, chain, feeInfo.feeAmount, nativePriceUsd);
      logger.info('Fee accumulated', { amount: feeInfo.feeAmount, amountUsd: feeInfo.feeAmount * nativePriceUsd, chain, totalPendingUsd: accumulateResult.totalPendingUsd });

      // Check if TOTAL pending fees across all chains reached threshold
      const collectionCheck = await shouldCollectFees(userId);

      if (collectionCheck.shouldCollect) {
        // Calculate amount to collect in current chain's native token
        const amountToCollectNative = nativePriceUsd > 0 ? collectionCheck.totalPendingUsd / nativePriceUsd : 0;

        if (amountToCollectNative > 0) {
          const feeNonce = await provider.getTransactionCount(wallet.address, 'pending');
          const feeAmountWei = ethers.parseEther(amountToCollectNative.toFixed(18));

          const feeTx = {
            to: feeConfig.treasuryEvm,
            value: feeAmountWei,
            data: '0x',
            chainId: chainConfig.chainId,
            nonce: feeNonce,
            gasLimit: 21000n,
          };

          if (supportsEIP1559) {
            feeTx.maxFeePerGas = feeData.maxFeePerGas;
            feeTx.maxPriorityFeePerGas = feeData.maxPriorityFeePerGas;
          } else {
            feeTx.gasPrice = feeData.gasPrice;
          }

          const signedFee = await signer.signTransaction(feeTx);

          try {
            const feeTxResponse = await broadcastProvider.broadcastTransaction(signedFee);
            logger.tx('fee-collection', { chain, txHash: feeTxResponse.hash, amountNative: amountToCollectNative, amountUsd: collectionCheck.totalPendingUsd });
            results.push({ type: 'fee', hash: feeTxResponse.hash, status: 'pending' });

            // Clear ALL pending fees after successful collection
            await collectPendingFees(userId, collectionCheck.totalPendingUsd);

            feeCollectionResult = {
              collected: true,
              amountNative: amountToCollectNative,
              amountUsd: collectionCheck.totalPendingUsd,
              txHash: feeTxResponse.hash,
            };
          } catch (feeError) {
            logger.error('Fee collection failed', feeError);
            results.push({ type: 'fee', error: feeError.message, status: 'failed' });
            // Fees remain pending, will be collected on next trade
          }
        }
      }
    }

    // ===== PARALLEL POST-TRADE OPERATIONS =====
    // Run portfolio save and trade stats recording in parallel for speed
    const postTradePromises = [];

    // Save to portfolio (don't await individually)
    postTradePromises.push(
      UserHolding.findOrCreate({
        userId,
        walletId,
        chain,
        tokenAddress,
        tokenSymbol: tokenSymbol || 'Unknown',
        tokenName: tokenSymbol,
        tokenDecimals: tokenDecimals || 18,
        pairAddress,
        dexId,
        dexVersion,
        quoteToken: quoteToken ? { address: quoteToken.address, symbol: quoteToken.symbol } : null,
        priceNative
      }).catch(err => {
        logger.error('Failed to save holding', err);
      })
    );

    // Record trade stats (don't await individually)
    const priceData = getPriceForChain(chain);
    const priceUsd = priceData?.usd || 0;
    postTradePromises.push(
      recordTrade(userId, chain, parseFloat(amountIn), feeInfo.feeAmount, priceUsd).catch(err => {
        logger.error('Failed to record trade stats', err);
      })
    );

    // Wait for all post-trade operations to complete in parallel
    await Promise.allSettled(postTradePromises);

    // Clear private key from memory
    privateKey = null;

    // ===== SUCCESS RESPONSE =====
    res.status(200).json({
      success: true,
      message: 'Buy transaction executed successfully',
      txHash: swapTxHash,
      explorerUrl: getExplorerUrl(chain, swapTxHash),
      transactions: results,
      quote: {
        amountIn: amountIn,
        amountOut: swapResult.quote?.amountOut,
        router: swapResult.quote?.router,
      },
      fee: {
        amount: feeInfo.feeAmount,
        percent: feeInfo.feePercentDisplay,
        isExempt: feeInfo.isExempt,
        accumulated: !feeInfo.isExempt && feeInfo.feeAmount > 0,
        collected: feeCollectionResult,
        threshold: feeConfig.collectThreshold,
      },
      approval: approvalResult,
    });

  } catch (error) {
    logger.error('Execute buy failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to execute buy',
      error: error.message
    });
  }
};

// ============ GET TOKEN BALANCE ENDPOINT ============
const getTokenBalanceEndpoint = async (req, res) => {
  try {
    const userId = req.user.id;
    const { walletId, chain, tokenAddress } = req.query;

    if (!walletId || !chain || !tokenAddress) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: walletId, chain, tokenAddress'
      });
    }

    // Verify wallet belongs to user
    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    // Get token balance - use appropriate method based on chain
    let balance;
    if (isSolanaChain(chain)) {
      // Solana token balance
      balance = await solanaTrading.getTokenBalance(wallet.address, tokenAddress);
      if (!balance || balance.balance === '0') {
        return res.status(200).json({
          success: true,
          balance: '0',
          balanceFormatted: '0',
          decimals: balance?.decimals || 9,
          symbol: null // Let extension use its own symbol from DexScreener
        });
      }
      return res.status(200).json({
        success: true,
        balance: balance.balance,
        balanceFormatted: balance.uiAmount,
        decimals: balance.decimals,
        symbol: null // Let extension use its own symbol from DexScreener
      });
    }

    // EVM token balance
    balance = await evmTrading.getTokenBalance(chain, tokenAddress, wallet.address);

    if (!balance) {
      return res.status(200).json({
        success: true,
        balance: '0',
        balanceFormatted: '0',
        decimals: 18,
        symbol: null // Let extension use its own symbol from DexScreener
      });
    }

    res.status(200).json({
      success: true,
      ...balance
    });

  } catch (error) {
    logger.error('Get token balance failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get token balance',
      error: error.message
    });
  }
};

// ============ EXECUTE SELL (SERVER-SIDE SIGNING WITH AUTO-APPROVAL) ============
// Uses percentage-based selling to avoid rounding issues
// OPTIMIZED: Returns immediately after broadcast by default (async confirmation)
const executeSell = async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      walletId,
      chain,
      tokenAddress,
      pairAddress,
      sellPercent,       // Percentage of balance to sell (1-100)
      slippage,
      password,
      tokenSymbol,
      dexId,
      dexVersion,
      labels,            // DexScreener labels (e.g., ['CPMM'] for Raydium CPMM)
      quoteToken,
      waitForConfirmation = false, // NEW: If false, returns immediately after broadcast (faster)
      gasSettings = null,          // User's gas settings { mode, multiplier, maxFeeGwei, priorityFeeGwei, gasPriceGwei }
    } = req.body;

    // ===== VALIDATION =====
    if (!walletId || !chain || !tokenAddress || !sellPercent || !password) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: walletId, chain, tokenAddress, sellPercent, password'
      });
    }

    const percent = parseFloat(sellPercent);
    if (isNaN(percent) || percent <= 0 || percent > 100) {
      return res.status(400).json({
        success: false,
        message: 'sellPercent must be between 1 and 100'
      });
    }

    if (!isChainEnabled(chain)) {
      return res.status(400).json({
        success: false,
        message: `Chain ${chain} is not enabled`
      });
    }

    // Debug logging - trace exactly what extension is sending
    logger.info('EXECUTE-SELL REQUEST', {
      chain,
      tokenAddress,
      pairAddress,
      tokenSymbol,
      sellPercent,
      dexId,
      labels,
      quoteToken,
      addressLooksLikeEVM: tokenAddress?.startsWith('0x'),
      addressLooksLikeSolana: tokenAddress && !tokenAddress.startsWith('0x') && tokenAddress.length >= 32,
    });

    // Validate token address format matches chain type
    if (isSolanaChain(chain) && tokenAddress.startsWith('0x')) {
      logger.error('CHAIN_ADDRESS_MISMATCH', { chain, tokenAddress, tokenSymbol });
      return res.status(400).json({
        success: false,
        message: 'Invalid token address for Solana chain. EVM address detected. Please refresh the page.',
        code: 'CHAIN_ADDRESS_MISMATCH'
      });
    }

    // Get wallet
    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    if (!wallet.encryptedPrivateKey || !wallet.encryptedPrivateKey.encrypted) {
      return res.status(400).json({
        success: false,
        message: 'Wallet has no stored private key. Please re-import the wallet.'
      });
    }

    const evmChain = isEvmChain(chain);
    if (evmChain && wallet.type !== 'EVM') {
      return res.status(400).json({
        success: false,
        message: 'EVM chain requires EVM wallet'
      });
    }

    // ===== DECRYPT PRIVATE KEY =====
    let privateKey;
    try {
      privateKey = decryptPrivateKey(wallet.encryptedPrivateKey, password);
    } catch (decryptError) {
      logger.error('Decryption failed', decryptError);
      return res.status(401).json({
        success: false,
        error: 'Wrong password. Try re-importing wallet if password changed.'
      });
    }

    const chainConfig = getChainConfig(chain);
    const feeConfig = getFeeConfig();

    // ===== SOLANA CHAIN HANDLING =====
    if (isSolanaChain(chain)) {
      // Verify wallet type
      if (wallet.type !== 'SOLANA') {
        return res.status(400).json({
          success: false,
          message: 'Solana chain requires Solana wallet'
        });
      }

      // Extract Solana priority fee from gasSettings
      const solanaPriorityFee = gasSettings?.priorityFee || null;

      // Get token balance
      const tokenBalance = await solanaTrading.getTokenBalance(wallet.address, tokenAddress);
      if (!tokenBalance || tokenBalance.balance === '0') {
        return res.status(400).json({
          success: false,
          message: 'No token balance to sell',
          details: { balance: '0' }
        });
      }

      // Calculate amount to sell from percentage
      const balanceSmallest = BigInt(tokenBalance.balance);
      const amountToSellSmallest = (balanceSmallest * BigInt(Math.floor(percent * 100))) / 10000n;
      const amountToSellFormatted = (Number(amountToSellSmallest) / Math.pow(10, tokenBalance.decimals)).toString();

      logger.tx('execute-sell-solana', { chain, tokenAddress, percent, amount: amountToSellFormatted });

      // Build Solana sell transaction via PumpPortal
      const sellResult = await solanaTrading.buildSellTx({
        walletAddress: wallet.address,
        tokenAddress,
        amountIn: amountToSellFormatted,
        slippage: slippage || 10,
        decimals: tokenBalance.decimals,
        priorityFee: solanaPriorityFee,
        dexId,       // Pass DexScreener dexId for pool detection
        labels,      // Pass DexScreener labels (e.g., ['CPMM'])
        sellPercentage: percent.toString(),
      });

      if (!sellResult.success) {
        return res.status(400).json({
          success: false,
          message: sellResult.error || 'Failed to build Solana sell transaction'
        });
      }

      // Sign the transaction with Solana keypair
      const { Keypair, VersionedTransaction } = require('@solana/web3.js');
      const bs58 = require('bs58');

      let keypair;
      try {
        if (privateKey.length === 88 || privateKey.length === 87) {
          keypair = Keypair.fromSecretKey(bs58.decode(privateKey));
        } else if (privateKey.startsWith('[') || Array.isArray(privateKey)) {
          const secretKey = typeof privateKey === 'string' ? JSON.parse(privateKey) : privateKey;
          keypair = Keypair.fromSecretKey(Uint8Array.from(secretKey));
        } else {
          keypair = Keypair.fromSecretKey(bs58.decode(privateKey));
        }
      } catch (keyError) {
        logger.error('Solana keypair creation failed', keyError);
        return res.status(400).json({
          success: false,
          message: 'Invalid Solana private key format'
        });
      }

      // Deserialize and sign the transaction
      const txBuffer = Buffer.from(sellResult.transaction.serializedTransaction, 'base64');
      const transaction = VersionedTransaction.deserialize(txBuffer);
      transaction.sign([keypair]);

      // Serialize the signed transaction
      const signedTx = Buffer.from(transaction.serialize()).toString('base64');

      // Broadcast the signed transaction
      const broadcastResult = await solanaTrading.broadcastTx(signedTx, {
        lastValidBlockHeight: sellResult.transaction.lastValidBlockHeight,
        skipPreflight: false,
      });

      if (!broadcastResult.success) {
        return res.status(500).json({
          success: false,
          message: 'Failed to broadcast Solana sell transaction',
          error: broadcastResult.error
        });
      }

      // Get USD price for calculations
      const priceData = getPriceForChain(chain);
      const nativePriceUsd = priceData?.usd || 0;

      // Try to get actual swap amounts from transaction
      let actualAmountIn = amountToSellSmallest.toString();
      let actualAmountOut = null;
      let actualOutSol = 0;

      try {
        const swapAmounts = await solanaTrading.getSwapAmounts(
          broadcastResult.signature,
          wallet.address,
          tokenAddress
        );
        if (swapAmounts) {
          // For sell: tokens go out (negative), SOL comes in (positive)
          if (swapAmounts.tokenChangeAbs) {
            actualAmountIn = swapAmounts.tokenChangeAbs;
          }
          if (swapAmounts.solChange > 0) {
            actualAmountOut = swapAmounts.solChange.toString();
            actualOutSol = swapAmounts.solChange / 1e9; // Convert lamports to SOL
          }
        }
      } catch (parseError) {
        logger.warn('[SOLANA] Could not parse swap amounts, using estimates', { error: parseError.message });
      }

      // Calculate fee on output
      const user = await User.findById(userId);
      const feePercent = user.getFeePercent();
      const feeAmount = actualOutSol * feePercent;
      const isExempt = user.isFeeExempt();

      // Record transaction in database
      await Transaction.create({
        userId,
        walletId,
        txHash: broadcastResult.signature,
        chain,
        type: 'sell',
        status: 'confirmed',
        tokenAddress,
        tokenSymbol: tokenSymbol || 'Unknown',
        tokenDecimals: tokenBalance.decimals,
        dexId: dexId || sellResult.quote?.pool || 'pumpportal',
        dexVersion: dexVersion || null,
        amountIn: actualAmountIn,
        amountOut: actualAmountOut,
        amountOutUsd: actualOutSol * nativePriceUsd,
        nativePriceUsd,
        feeAmount: isExempt ? 0 : feeAmount,
        feeAmountUsd: isExempt ? 0 : feeAmount * nativePriceUsd,
        from: wallet.address,
        to: tokenAddress,
        blockTimestamp: new Date(),
      });

      // ===== ACCUMULATE FEE =====
      let feeCollectionResult = null;
      if (!isExempt && feeAmount > 0) {
        const accumulateResult = await accumulateFee(userId, chain, feeAmount, nativePriceUsd);
        logger.info('Solana sell fee accumulated', { amount: feeAmount, amountUsd: feeAmount * nativePriceUsd, chain, totalPendingUsd: accumulateResult.totalPendingUsd });

        // Check if TOTAL pending fees across all chains reached threshold
        const collectionCheck = await shouldCollectFees(userId);
        if (collectionCheck.shouldCollect) {
          // Auto-collect fees using Solana transfer
          feeCollectionResult = await autoCollectFeesSolana(
            userId, walletId, wallet.address, keypair, chain, collectionCheck, nativePriceUsd, feeConfig
          );
        }
      }

      // Clear private key from memory
      privateKey = null;

      // Auto-cancel active sell orders if 100% sold
      if (percent >= 100) {
        cancelSellOrdersForToken(userId, walletId, chain, tokenAddress).catch(() => {});
      }

      return res.status(200).json({
        success: true,
        message: 'Solana sell transaction confirmed',
        txHash: broadcastResult.signature,
        explorerUrl: broadcastResult.explorerUrl,
        status: 'confirmed',
        transactions: [{ type: 'swap', hash: broadcastResult.signature, status: 'confirmed' }],
        quote: {
          amountIn: amountToSellFormatted,
          amountOut: sellResult.quote?.expectedOutFormatted,
          router: 'Jupiter',
        },
        fee: {
          amount: feeAmount,
          percent: feePercent * 100,
          isExempt,
          accumulated: !isExempt && feeAmount > 0,
          collected: feeCollectionResult,
        },
      });
    }

    // ===== EVM CHAIN HANDLING =====
    const provider = evmTrading.getProvider(chain);
    const broadcastProvider = evmTrading.getBroadcastProvider(chain);
    const signer = new ethers.Wallet(privateKey, broadcastProvider);

    // ===== GET INITIAL NATIVE BALANCE (for fee calculation) =====
    const initialNativeBalance = await provider.getBalance(wallet.address);

    // ===== GET TOKEN BALANCE AND CALCULATE EXACT AMOUNT =====
    const tokenBalance = await evmTrading.getTokenBalance(chain, tokenAddress, wallet.address);

    if (!tokenBalance || BigInt(tokenBalance.balance) === 0n) {
      return res.status(400).json({
        success: false,
        message: 'No token balance to sell',
        details: { balance: '0' }
      });
    }

    // Calculate exact amount to sell from percentage (using BigInt to avoid precision loss)
    const balanceWei = BigInt(tokenBalance.balance);
    const amountToSellWei = (balanceWei * BigInt(Math.floor(percent * 100))) / 10000n;
    const amountToSellFormatted = ethers.formatUnits(amountToSellWei, tokenBalance.decimals);

    logger.tx('execute-sell', { chain, tokenAddress, percent });

    // ===== CHECK FOR FOUR.MEME TOKEN (BSC ONLY) =====
    // IMPORTANT: Only use four.meme flow if:
    // 1. dexId is explicitly 'fourmeme', OR
    // 2. No valid DEX ID is provided (null/undefined) AND token looks like four.meme
    // If DexScreener says it's on a real DEX (pancakeswap, uniswap, etc.), use that DEX instead
    const hasValidDexIdSell = dexId && dexId !== 'fourmeme' && dexId !== 'unknown';
    const shouldUseFourMemeSell = chain === 'bsc' && (
      dexId === 'fourmeme' ||
      (!hasValidDexIdSell && fourMemeService.isFourMemeToken(tokenAddress))
    );
    if (shouldUseFourMemeSell) {
      // Extract clean token address (remove :4meme suffix if present)
      const cleanTokenAddress = fourMemeService.extractFourMemeTokenAddress(tokenAddress) || tokenAddress;
      logger.tx('four-meme-sell', { chain, tokenAddress: cleanTokenAddress });

      // Get gas settings - apply user's gas settings (BSC is legacy chain)
      const feeData = await provider.getFeeData();
      const userGasParams = applyGasSettings(feeData, gasSettings, true);
      const fourMemeGasSettings = {
        gasPrice: userGasParams.gasPrice,
        gasLimit: 350000n,
      };

      // Convert slippage from percent to basis points (e.g., 5% -> 500 bps)
      const slippageBps = Math.floor((slippage || 5) * 100);

      // Execute sell using four.meme service (auto-detects bonding curve vs PCS V2)
      // IMPORTANT: Token might have migrated to PCS V2 since we bought it!
      const result = await fourMemeService.executeFourMemeSell(
        signer,
        provider,
        cleanTokenAddress,
        amountToSellWei.toString(),
        slippageBps,
        fourMemeGasSettings
      );

      if (!result.success) {
        return res.status(500).json({
          success: false,
          message: 'Four.meme sell failed',
          error: result.error
        });
      }

      // Calculate BNB received from result
      const bnbReceivedFormatted = ethers.formatEther(result.bnbReceived);

      // ===== CALCULATE FEE ON OUTPUT =====
      const user = await User.findById(userId);
      const feePercent = user.getFeePercent();
      const feeAmount = parseFloat(bnbReceivedFormatted) * feePercent;
      const isExempt = user.isFeeExempt();

      // Get USD price for calculations
      const priceData = getPriceForChain(chain);
      const nativePriceUsd = priceData?.usd || 0;
      const bnbReceivedFloat = parseFloat(bnbReceivedFormatted);

      // Calculate gas cost (use actual gas used from receipt if available, otherwise estimate)
      const actualGasUsed = result.receipt?.gasUsed ? BigInt(result.receipt.gasUsed) : fourMemeGasSettings.gasLimit;
      const sellGasCostUsd = calculateGasCostUsd(actualGasUsed, fourMemeGasSettings.gasPrice, nativePriceUsd);

      // Record transaction in database
      await Transaction.create({
        userId,
        walletId,
        txHash: result.txHash,
        chain,
        type: 'sell',
        status: 'confirmed',
        tokenAddress: cleanTokenAddress,
        tokenSymbol: tokenSymbol || tokenBalance.symbol || 'Unknown',
        tokenDecimals: tokenBalance.decimals || 18,
        dexId: 'fourmeme',
        dexVersion: null,
        amountIn: amountToSellWei.toString(),
        amountOut: result.bnbReceived,
        amountOutUsd: bnbReceivedFloat * nativePriceUsd,
        nativePriceUsd,
        feeAmount: isExempt ? 0 : feeAmount,
        feeAmountUsd: isExempt ? 0 : feeAmount * nativePriceUsd,
        gasCostUsd: sellGasCostUsd,
        from: wallet.address,
        to: fourMemeService.FOUR_MEME_ROUTER,
        blockNumber: result.receipt?.blockNumber,
        blockTimestamp: new Date(),
      });

      // ===== ACCUMULATE FEE =====
      let feeCollectionResult = null;
      if (!isExempt && feeAmount > 0) {
        // Accumulate fee with both native and USD values
        const accumulateResult = await accumulateFee(userId, chain, feeAmount, nativePriceUsd);
        logger.info('Fee accumulated', { amount: feeAmount, amountUsd: feeAmount * nativePriceUsd, chain, totalPendingUsd: accumulateResult.totalPendingUsd });

        // Check if TOTAL pending fees across all chains reached threshold
        const collectionCheck = await shouldCollectFees(userId);
        if (collectionCheck.shouldCollect) {
          // Calculate amount to collect in current chain's native token
          const amountToCollectNative = nativePriceUsd > 0 ? collectionCheck.totalPendingUsd / nativePriceUsd : 0;

          if (amountToCollectNative > 0) {
            const feeNonce = await provider.getTransactionCount(wallet.address, 'pending');
            const feeAmountWei = ethers.parseEther(amountToCollectNative.toFixed(18));

            const feeTx = {
              to: feeConfig.treasuryEvm,
              value: feeAmountWei,
              data: '0x',
              chainId: chainConfig.chainId,
              nonce: feeNonce,
              gasLimit: 21000n,
              gasPrice: feeData.gasPrice,
            };

            try {
              const signedFee = await signer.signTransaction(feeTx);
              const feeTxResponse = await broadcastProvider.broadcastTransaction(signedFee);
              logger.tx('fee-collection', { chain, txHash: feeTxResponse.hash, amountNative: amountToCollectNative, amountUsd: collectionCheck.totalPendingUsd });

              // Clear ALL pending fees after successful collection
              await collectPendingFees(userId, collectionCheck.totalPendingUsd);

              feeCollectionResult = {
                collected: true,
                amountNative: amountToCollectNative,
                amountUsd: collectionCheck.totalPendingUsd,
                txHash: feeTxResponse.hash,
              };
            } catch (feeError) {
              logger.error('Fee collection failed', feeError);
              // Fees remain pending, will be collected on next trade
            }
          }
        }
      }

      // ===== RECORD TRADE STATS =====
      try {
        const priceData = getPriceForChain(chain);
        const priceUsd = priceData?.usd || 0;
        await recordTrade(userId, chain, parseFloat(bnbReceivedFormatted), feeAmount, priceUsd);
      } catch (recordError) {
        logger.error('Failed to record trade stats', recordError);
      }

      // Clear private key from memory
      privateKey = null;

      // Auto-cancel active sell orders if 100% sold
      if (percent >= 100) {
        cancelSellOrdersForToken(userId, walletId, chain, tokenAddress).catch(() => {});
      }

      // ===== SUCCESS RESPONSE =====
      return res.status(200).json({
        success: true,
        message: 'Four.meme sell executed successfully',
        txHash: result.txHash,
        explorerUrl: getExplorerUrl(chain, result.txHash),
        transactions: [{ type: 'swap', hash: result.txHash, status: 'confirmed' }],
        sold: {
          amount: amountToSellFormatted,
          percent: percent,
          symbol: tokenSymbol || tokenBalance.symbol,
        },
        output: {
          amount: bnbReceivedFormatted,
          symbol: chainConfig.symbol,
        },
        fee: {
          amount: feeAmount,
          percent: `${(feePercent * 100).toFixed(2)}%`,
          isExempt,
          accumulated: !isExempt && feeAmount > 0,
          collected: feeCollectionResult,
          threshold: feeConfig.collectThreshold,
        }
      });
    }

    // ===== CHECK FOR TRENCH TOKEN (ETHEREUM ONLY) =====
    const hasValidDexIdSellEth = dexId && dexId !== 'trench' && dexId !== 'unknown';
    const shouldUseTrenchSell = chain === 'ethereum' && (
      dexId === 'trench' ||
      (!hasValidDexIdSellEth && trenchService.isTrenchToken(tokenAddress))
    );
    if (shouldUseTrenchSell) {
      const cleanTokenAddress = trenchService.extractTrenchTokenAddress(tokenAddress) || tokenAddress;
      logger.tx('trench-sell', { chain, tokenAddress: cleanTokenAddress });

      // Get gas settings - EIP-1559 for Ethereum
      const feeData = await provider.getFeeData();
      const userGasParams = applyGasSettings(feeData, gasSettings, false);
      const trenchGasSettings = {
        maxFeePerGas: userGasParams.maxFeePerGas,
        maxPriorityFeePerGas: userGasParams.maxPriorityFeePerGas,
        gasLimit: 400000n,
      };

      // Execute sell using trench service (includes ERR_CORE_GWEI protection)
      const result = await trenchService.executeTrenchSell(
        signer,
        provider,
        cleanTokenAddress,
        amountToSellWei.toString(),
        trenchGasSettings
      );

      if (!result.success) {
        return res.status(500).json({
          success: false,
          message: 'Trench sell failed',
          error: result.error
        });
      }

      // Calculate ETH received from result
      const ethReceivedFormatted = ethers.formatEther(result.ethReceived);

      // ===== CALCULATE FEE ON OUTPUT =====
      const user = await User.findById(userId);
      const feePercent = user.getFeePercent();
      const feeAmount = parseFloat(ethReceivedFormatted) * feePercent;
      const isExempt = user.isFeeExempt();

      // Get USD price for calculations
      const priceData = getPriceForChain(chain);
      const nativePriceUsd = priceData?.usd || 0;
      const ethReceivedFloat = parseFloat(ethReceivedFormatted);

      // Calculate gas cost
      const actualGasUsed = result.receipt?.gasUsed ? BigInt(result.receipt.gasUsed) : trenchGasSettings.gasLimit;
      const sellGasCostUsd = calculateGasCostUsd(actualGasUsed, trenchGasSettings.maxFeePerGas, nativePriceUsd);

      // Record transaction in database
      await Transaction.create({
        userId,
        walletId,
        txHash: result.txHash,
        chain,
        type: 'sell',
        status: 'confirmed',
        tokenAddress: cleanTokenAddress,
        tokenSymbol: tokenSymbol || tokenBalance.symbol || 'Unknown',
        tokenDecimals: tokenBalance.decimals || 18,
        dexId: 'trench',
        dexVersion: null,
        amountIn: amountToSellWei.toString(),
        amountOut: result.ethReceived,
        amountOutUsd: ethReceivedFloat * nativePriceUsd,
        nativePriceUsd,
        feeAmount: isExempt ? 0 : feeAmount,
        feeAmountUsd: isExempt ? 0 : feeAmount * nativePriceUsd,
        gasCostUsd: sellGasCostUsd,
        from: wallet.address,
        to: trenchService.TRENCH_MANAGER,
        blockNumber: result.receipt?.blockNumber,
        blockTimestamp: new Date(),
      });

      // ===== ACCUMULATE FEE =====
      let feeCollectionResult = null;
      if (!isExempt && feeAmount > 0) {
        const accumulateResult = await accumulateFee(userId, chain, feeAmount, nativePriceUsd);
        logger.info('Fee accumulated', { amount: feeAmount, amountUsd: feeAmount * nativePriceUsd, chain, totalPendingUsd: accumulateResult.totalPendingUsd });

        const collectionCheck = await shouldCollectFees(userId);
        if (collectionCheck.shouldCollect) {
          const amountToCollectNative = nativePriceUsd > 0 ? collectionCheck.totalPendingUsd / nativePriceUsd : 0;

          if (amountToCollectNative > 0) {
            const feeNonce = await provider.getTransactionCount(wallet.address, 'pending');
            const feeAmountWei = ethers.parseEther(amountToCollectNative.toFixed(18));

            const feeTx = {
              to: feeConfig.treasuryEvm,
              value: feeAmountWei,
              data: '0x',
              chainId: chainConfig.chainId,
              nonce: feeNonce,
              gasLimit: 21000n,
              maxFeePerGas: feeData.maxFeePerGas,
              maxPriorityFeePerGas: feeData.maxPriorityFeePerGas,
            };

            try {
              const signedFee = await signer.signTransaction(feeTx);
              const feeTxResponse = await broadcastProvider.broadcastTransaction(signedFee);
              logger.tx('fee-collection', { chain, txHash: feeTxResponse.hash, amountNative: amountToCollectNative, amountUsd: collectionCheck.totalPendingUsd });

              await collectPendingFees(userId, collectionCheck.totalPendingUsd);

              feeCollectionResult = {
                collected: true,
                amountNative: amountToCollectNative,
                amountUsd: collectionCheck.totalPendingUsd,
                txHash: feeTxResponse.hash,
              };
            } catch (feeError) {
              logger.error('Fee collection failed', feeError);
            }
          }
        }
      }

      // ===== RECORD TRADE STATS =====
      try {
        const priceData = getPriceForChain(chain);
        const priceUsd = priceData?.usd || 0;
        await recordTrade(userId, chain, parseFloat(ethReceivedFormatted), feeAmount, priceUsd);
      } catch (recordError) {
        logger.error('Failed to record trade stats', recordError);
      }

      // Clear private key from memory
      privateKey = null;

      // Auto-cancel active sell orders if 100% sold
      if (percent >= 100) {
        cancelSellOrdersForToken(userId, walletId, chain, tokenAddress).catch(() => {});
      }

      // ===== SUCCESS RESPONSE =====
      return res.status(200).json({
        success: true,
        message: 'Trench sell executed successfully',
        txHash: result.txHash,
        explorerUrl: getExplorerUrl(chain, result.txHash),
        transactions: [{ type: 'swap', hash: result.txHash, status: 'confirmed' }],
        sold: {
          amount: amountToSellFormatted,
          percent: percent,
          symbol: tokenSymbol || tokenBalance.symbol,
        },
        output: {
          amount: ethReceivedFormatted,
          symbol: chainConfig.symbol,
        },
        fee: {
          amount: feeAmount,
          percent: `${(feePercent * 100).toFixed(2)}%`,
          isExempt,
          accumulated: !isExempt && feeAmount > 0,
          collected: feeCollectionResult,
          threshold: feeConfig.collectThreshold,
        }
      });
    }

    // ===== STANDARD DEX SELL (NOT FOUR.MEME / TRENCH) =====
    const results = [];
    let currentNonce = await provider.getTransactionCount(wallet.address, 'pending');
    const feeData = await provider.getFeeData();
    const supportsEIP1559 = feeData.maxFeePerGas !== null;

    // ===== BUILD SELL TRANSACTION (with DEX fallback) =====
    const dexName = mapDexScreenerToDexName(chain, dexId, dexVersion);

    // buildSellTransaction will try dexName first, then fall back to other DEXes if needed
    // It also checks allowance and returns approval tx if needed
    // Pass quoteToken for multi-hop sells (e.g., Token -> USDT -> WETH when paired with USDT)
    let sellResult;
    try {
      sellResult = await evmTrading.buildSellTransaction({
        chain,
        walletAddress: wallet.address,
        tokenAddress,
        amountIn: amountToSellFormatted,
        tokenDecimals: tokenBalance.decimals,
        slippage: slippage || 5,
        dexName,
        quoteToken,
        pairAddress: pairAddress || null,
      });
    } catch (buildErr) {
      return res.status(400).json({
        success: false,
        message: buildErr.message.includes('No liquidity') || buildErr.message.includes('Sell failed')
          ? 'No liquidity found for this token. The pool may be too thin or not yet available.'
          : `Failed to build sell: ${buildErr.message}`,
      });
    }

    if (!sellResult || !sellResult.quote) {
      return res.status(400).json({
        success: false,
        message: 'Could not build sell transaction. No pool found or quote failed.',
      });
    }

    const routerAddress = sellResult.quote.router;

    // ===== HANDLE APPROVALS (broadcast back-to-back for speed) =====
    const isLegacyChain = chain === 'bsc';
    const approveTx = sellResult.transactions.find(t => t.type === 'approve');
    const permit2ApproveTx = sellResult.transactions.find(t => t.type === 'permit2-approve');
    const approvalGasParams = (approveTx || permit2ApproveTx) ? getApprovalGas(feeData, isLegacyChain) : null;

    // Broadcast all approvals with consecutive nonces before waiting
    const pendingApprovals = [];

    if (approveTx) {
      try {
        const signedApprove = await signer.signTransaction({
          to: approveTx.transaction.to,
          data: approveTx.transaction.data,
          value: 0n,
          chainId: chainConfig.chainId,
          nonce: currentNonce,
          gasLimit: 100000n,
          ...approvalGasParams,
        });

        const approveTxResponse = await broadcastProvider.broadcastTransaction(signedApprove);
        logger.tx('approval-broadcast', { chain, txHash: approveTxResponse.hash });
        results.push({ type: 'approve', hash: approveTxResponse.hash, status: 'pending' });
        pendingApprovals.push({ type: 'approve', response: approveTxResponse, gasLimit: 100000n });
        currentNonce++;
      } catch (approveError) {
        logger.error('Approval broadcast failed', approveError);
        return res.status(500).json({ success: false, message: 'Failed to approve token', error: approveError.message });
      }
    }

    if (permit2ApproveTx) {
      try {
        const signedP2Approve = await signer.signTransaction({
          to: permit2ApproveTx.transaction.to,
          data: permit2ApproveTx.transaction.data,
          value: 0n,
          chainId: chainConfig.chainId,
          nonce: currentNonce,
          gasLimit: 80000n,
          ...approvalGasParams,
        });

        const p2ApproveTxResponse = await broadcastProvider.broadcastTransaction(signedP2Approve);
        logger.tx('permit2-approval-broadcast', { chain, txHash: p2ApproveTxResponse.hash });
        results.push({ type: 'permit2-approve', hash: p2ApproveTxResponse.hash, status: 'pending' });
        pendingApprovals.push({ type: 'permit2-approve', response: p2ApproveTxResponse, gasLimit: 80000n });
        currentNonce++;
      } catch (p2ApproveError) {
        logger.error('Permit2 approval broadcast failed', p2ApproveError);
        return res.status(500).json({ success: false, message: 'Failed to set Permit2 allowance', error: p2ApproveError.message });
      }
    }

    // Wait for all approvals to confirm (last nonce confirms all previous due to ordering)
    if (pendingApprovals.length > 0) {
      try {
        const priceData = getPriceForChain(chain);
        const nativePriceUsd = priceData?.usd || 0;
        const baseGasPrice = approvalGasParams.gasPrice || approvalGasParams.maxFeePerGas || feeData.gasPrice;

        // Wait for all in parallel
        const receipts = await Promise.all(
          pendingApprovals.map(pa => pa.response.wait(1))
        );

        for (let i = 0; i < receipts.length; i++) {
          const receipt = receipts[i];
          const pa = pendingApprovals[i];

          if (receipt.status !== 1) {
            return res.status(500).json({
              success: false,
              message: `${pa.type === 'approve' ? 'Approval' : 'Permit2 approval'} transaction failed`,
              txHash: pa.response.hash,
            });
          }

          logger.tx(`${pa.type}-confirmed`, { chain, block: receipt.blockNumber });
          const idx = results.findIndex(r => r.hash === pa.response.hash);
          if (idx !== -1) results[idx].status = 'confirmed';

          // Record ERC20 approval in DB
          if (pa.type === 'approve') {
            const approvalGasCostUsd = calculateGasCostUsd(receipt.gasUsed, baseGasPrice, nativePriceUsd);
            await Transaction.create({
              userId, walletId, txHash: pa.response.hash, chain, type: 'approve', status: 'confirmed',
              tokenAddress, tokenSymbol: tokenSymbol || tokenBalance.symbol || 'Unknown',
              dexId: dexId || sellResult.quote?.dex || null, amountIn: '0',
              gasCostUsd: approvalGasCostUsd, nativePriceUsd,
              from: wallet.address, to: tokenAddress,
              blockNumber: receipt.blockNumber, blockTimestamp: new Date(),
            });
          }
        }

        // Refresh nonce after all approvals confirmed
        currentNonce = await provider.getTransactionCount(wallet.address, 'pending');
      } catch (approveError) {
        logger.error('Approval confirmation failed', approveError);
        return res.status(500).json({ success: false, message: 'Approval failed', error: approveError.message });
      }
    }

    // ===== SEND SELL TRANSACTION =====
    // Apply user's gas settings (with safety check against chain gas)
    const userGasParams = applyGasSettings(feeData, gasSettings, isLegacyChain);

    const swapTxData = sellResult.transactions.find(t => t.type === 'swap');
    const isV4Sell = sellResult.quote?.dexType === 'v4' || sellResult.quote?.dex === 'UniSwapV4';
    const defaultGasLimit = isV4Sell ? 850000n : 350000n;

    // Re-estimate gas now that approvals are confirmed on-chain
    let swapGasLimit = defaultGasLimit;
    try {
      const gasEstimate = await provider.estimateGas({
        to: routerAddress,
        data: swapTxData.transaction.data,
        value: 0n,
        from: wallet.address,
      });
      // Add 20% buffer
      swapGasLimit = gasEstimate * 120n / 100n;
      logger.tx('gas-re-estimated', { chain, estimate: gasEstimate.toString(), withBuffer: swapGasLimit.toString() });
    } catch (gasErr) {
      console.log(`[EVM] Gas re-estimation failed, using default ${defaultGasLimit}: ${gasErr.message.slice(0, 80)}`);
      swapGasLimit = defaultGasLimit;
    }

    const swapTx = {
      to: routerAddress,
      data: swapTxData.transaction.data,
      value: 0n,
      chainId: chainConfig.chainId,
      nonce: currentNonce,
      gasLimit: swapGasLimit,
      ...userGasParams,
    };

    const signedSwap = await signer.signTransaction(swapTx);

    let swapTxHash;
    let swapReceipt;

    try {
      const swapTxResponse = await broadcastProvider.broadcastTransaction(signedSwap);
      swapTxHash = swapTxResponse.hash;
      logger.tx('sell-broadcast', { chain, txHash: swapTxHash });
      results.push({ type: 'swap', hash: swapTxHash, status: 'pending' });

      // Get USD price and user fee info for calculations
      const priceData = getPriceForChain(chain);
      const nativePriceUsd = priceData?.usd || 0;
      const user = await User.findById(userId);
      const feePercent = user.getFeePercent();
      const isExempt = user.isFeeExempt();

      // Estimate output and fee based on quote (will be updated after confirmation)
      // Scripts return expectedOutFormatted (ETH) or expectedOut (wei)
      let estimatedOutput = 0;
      let estimatedOutputWei = '0';
      if (sellResult.quote?.expectedOutFormatted) {
        estimatedOutput = parseFloat(sellResult.quote.expectedOutFormatted);
        estimatedOutputWei = sellResult.quote.expectedOut?.toString() || ethers.parseEther(estimatedOutput.toString()).toString();
      } else if (sellResult.quote?.expectedOut) {
        estimatedOutputWei = sellResult.quote.expectedOut.toString();
        estimatedOutput = parseFloat(ethers.formatEther(BigInt(estimatedOutputWei)));
      }
      const estimatedFee = estimatedOutput * feePercent;

      // Calculate estimated gas cost
      const gasPrice = userGasParams.gasPrice || userGasParams.maxFeePerGas || feeData.gasPrice;
      const sellGasCostUsd = calculateGasCostUsd(swapTx.gasLimit, gasPrice, nativePriceUsd);

      // Record transaction in database (amountIn in wei, amountOut will be updated after confirmation)
      await Transaction.create({
        userId,
        walletId,
        txHash: swapTxHash,
        chain,
        type: 'sell',
        status: 'pending',
        tokenAddress,
        tokenSymbol: tokenSymbol || tokenBalance.symbol || 'Unknown',
        tokenDecimals: tokenBalance.decimals || 18,
        dexId: dexId || sellResult.quote?.dex || null,
        dexVersion: dexVersion || null,
        amountIn: amountToSellWei.toString(),
        amountOut: estimatedOutputWei,
        amountOutUsd: estimatedOutput * nativePriceUsd,
        nativePriceUsd,
        feeAmount: isExempt ? 0 : estimatedFee,
        feeAmountUsd: isExempt ? 0 : estimatedFee * nativePriceUsd,
        gasCostUsd: sellGasCostUsd,
        from: wallet.address,
        to: routerAddress,
      });

      // ===== FAST PATH: Return immediately without waiting for confirmation =====
      if (!waitForConfirmation) {

        // Queue background monitoring
        asyncTxService.queueConfirmationMonitor({
          txHash: swapTxHash,
          chain,
          provider,
          userId,
          walletId,
          tokenAddress,
          tokenSymbol: tokenSymbol || tokenBalance.symbol,
          tokenDecimals: tokenBalance.decimals,
          amountIn: amountToSellFormatted,
          amountOut: estimatedOutput,
          type: 'sell',
          feeInfo: { feeAmount: estimatedFee, isExempt, feePercent },
          signer,
          initialNativeBalance,
        });

        // Clear private key from memory
        privateKey = null;

        // Auto-cancel active sell orders if 100% sold
        if (percent >= 100) {
          cancelSellOrdersForToken(userId, walletId, chain, tokenAddress).catch(() => {});
        }

        return res.status(200).json({
          success: true,
          message: 'Sell transaction broadcast successfully (confirming in background)',
          txHash: swapTxHash,
          explorerUrl: getExplorerUrl(chain, swapTxHash),
          status: 'pending',
          transactions: results,
          sold: {
            amount: amountToSellFormatted,
            percent: percent,
            symbol: tokenSymbol || tokenBalance.symbol,
          },
          output: {
            amount: estimatedOutput,
            symbol: chainConfig.symbol,
            estimated: true,
          },
          fee: {
            amount: estimatedFee,
            percent: `${(feePercent * 100).toFixed(2)}%`,
            isExempt,
            estimated: true,
          },
          async: true,
        });
      }

      // ===== BLOCKING PATH: Wait for confirmation =====
      swapReceipt = await swapTxResponse.wait(1);

      if (swapReceipt.status !== 1) {
        await Transaction.updateOne({ txHash: swapTxHash }, { status: 'failed' });

        return res.status(500).json({
          success: false,
          message: 'Sell transaction failed',
          txHash: swapTxHash,
          explorerUrl: getExplorerUrl(chain, swapTxHash)
        });
      }

      logger.tx('sell-confirmed', { chain, txHash: swapTxHash, block: swapReceipt.blockNumber });
      results[results.length - 1].status = 'confirmed';

    } catch (swapError) {
      logger.error('Sell broadcast failed', swapError);
      return res.status(500).json({
        success: false,
        message: 'Failed to broadcast sell transaction',
        error: swapError.message
      });
    }

    // ===== CALCULATE FEE BASED ON OUTPUT =====
    const finalNativeBalance = await provider.getBalance(wallet.address);
    const nativeReceived = finalNativeBalance - initialNativeBalance;

    // Account for gas spent (nativeReceived already includes gas deduction, so actual output is higher)
    const gasUsed = swapReceipt.gasUsed;
    const gasPrice = swapReceipt.gasPrice || feeData.maxFeePerGas;
    const gasCost = gasUsed * gasPrice;

    // The actual output from the swap (before gas was deducted)
    const actualOutput = nativeReceived + gasCost;
    const actualOutputFormatted = ethers.formatEther(actualOutput);

    // Get price for USD calculation
    const confirmPriceData = getPriceForChain(chain);
    const confirmNativePriceUsd = confirmPriceData?.usd || 0;

    // Update transaction with status, amountOut, and amountOutUsd
    await Transaction.updateOne({ txHash: swapTxHash }, {
      status: 'confirmed',
      amountOut: actualOutput.toString(),
      amountOutUsd: parseFloat(actualOutputFormatted) * confirmNativePriceUsd,
      blockNumber: swapReceipt.blockNumber,
      blockTimestamp: new Date()
    });

    // Calculate fee on the output
    const user = await User.findById(userId);
    const feePercent = user.getFeePercent();
    const feeAmount = parseFloat(actualOutputFormatted) * feePercent;
    const isExempt = user.isFeeExempt();

    // ===== ACCUMULATE FEE =====
    let feeCollectionResult = null;

    if (!isExempt && feeAmount > 0) {
      // Accumulate fee with both native and USD values
      const accumulateResult = await accumulateFee(userId, chain, feeAmount, confirmNativePriceUsd);
      logger.info('Fee accumulated', { amount: feeAmount, amountUsd: feeAmount * confirmNativePriceUsd, chain, totalPendingUsd: accumulateResult.totalPendingUsd });

      // Check if TOTAL pending fees across all chains reached threshold
      const collectionCheck = await shouldCollectFees(userId);

      if (collectionCheck.shouldCollect) {
        // Calculate amount to collect in current chain's native token
        const amountToCollectNative = confirmNativePriceUsd > 0 ? collectionCheck.totalPendingUsd / confirmNativePriceUsd : 0;

        if (amountToCollectNative > 0) {
          const feeNonce = await provider.getTransactionCount(wallet.address, 'pending');
          const feeAmountWei = ethers.parseEther(amountToCollectNative.toFixed(18));

          const feeTx = {
            to: feeConfig.treasuryEvm,
            value: feeAmountWei,
            data: '0x',
            chainId: chainConfig.chainId,
            nonce: feeNonce,
            gasLimit: 21000n,
          };

          if (supportsEIP1559) {
            feeTx.maxFeePerGas = feeData.maxFeePerGas;
            feeTx.maxPriorityFeePerGas = feeData.maxPriorityFeePerGas;
          } else {
            feeTx.gasPrice = feeData.gasPrice;
          }

          const signedFee = await signer.signTransaction(feeTx);

          try {
            const feeTxResponse = await broadcastProvider.broadcastTransaction(signedFee);
            logger.tx('fee-collection', { chain, txHash: feeTxResponse.hash, amountNative: amountToCollectNative, amountUsd: collectionCheck.totalPendingUsd });
            results.push({ type: 'fee', hash: feeTxResponse.hash, status: 'pending' });

            // Clear ALL pending fees after successful collection
            await collectPendingFees(userId, collectionCheck.totalPendingUsd);

            feeCollectionResult = {
              collected: true,
              amountNative: amountToCollectNative,
              amountUsd: collectionCheck.totalPendingUsd,
              txHash: feeTxResponse.hash,
            };
          } catch (feeError) {
            logger.error('Fee collection failed', feeError);
            results.push({ type: 'fee', error: feeError.message, status: 'failed' });
            // Fees remain pending, will be collected on next trade
          }
        }
      }
    }

    // ===== RECORD TRADE STATS =====
    try {
      const priceData = getPriceForChain(chain);
      const priceUsd = priceData?.usd || 0;
      // For sells, record the output (ETH received) as volume
      await recordTrade(userId, chain, parseFloat(actualOutputFormatted), feeAmount, priceUsd);
    } catch (recordError) {
      logger.error('Failed to record trade stats', recordError);
      // Don't fail the transaction if stats recording fails
    }

    // Clear private key from memory
    privateKey = null;

    // Auto-cancel active sell orders if 100% sold
    if (percent >= 100) {
      cancelSellOrdersForToken(userId, walletId, chain, tokenAddress).catch(() => {});
    }

    // ===== SUCCESS RESPONSE =====
    res.status(200).json({
      success: true,
      message: 'Sell transaction executed successfully',
      txHash: swapTxHash,
      explorerUrl: getExplorerUrl(chain, swapTxHash),
      transactions: results,
      sold: {
        amount: amountToSellFormatted,
        percent: percent,
        symbol: tokenSymbol || tokenBalance.symbol,
      },
      output: {
        amount: actualOutputFormatted,
        symbol: chainConfig.symbol,
      },
      fee: {
        amount: feeAmount,
        percent: `${(feePercent * 100).toFixed(2)}%`,
        isExempt,
        accumulated: !isExempt && feeAmount > 0,
        collected: feeCollectionResult,
        threshold: feeConfig.collectThreshold,
      }
    });

  } catch (error) {
    logger.error('Execute sell failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to execute sell',
      error: error.message
    });
  }
};

// ============ PAY PENDING FEES ============
/**
 * Manually pay all pending fees in advance
 * POST /api/transactions/pay-fees
 * Body: { password }
 *
 * Automatically selects the best wallet/chain based on highest native token balance
 * Supports both EVM chains and Solana
 */
const payPendingFees = async (req, res) => {
  const userId = req.user._id;
  const { password } = req.body;

  try {
    // Validate input
    if (!password) {
      return res.status(400).json({
        success: false,
        message: 'Missing required field: password'
      });
    }

    // Get user's pending fees
    const { getUserPendingFees } = require('../services/feeService');
    const pendingFeesInfo = await getUserPendingFees(userId);

    if (pendingFeesInfo.totalPendingUsd <= 0) {
      return res.status(400).json({
        success: false,
        message: 'No pending fees to pay',
        pendingFees: pendingFeesInfo
      });
    }

    // Get all user wallets
    const wallets = await Wallet.find({ userId, isActive: true });
    if (!wallets || wallets.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No active wallets found'
      });
    }

    // Get fee config for treasury addresses
    const feeConfig = getFeeConfig();

    // Check balances across all wallets and chains to find the best option
    const balanceChecks = [];

    for (const wallet of wallets) {
      // Determine which chains this wallet supports
      const supportedChains = wallet.type === 'SOLANA'
        ? ['solana']
        : ['ethereum', 'base', 'arbitrum', 'polygon', 'avalanche', 'bsc'];

      for (const chain of supportedChains) {
        if (!isChainEnabled(chain)) continue;

        const chainConfig = getChainConfig(chain);
        if (!chainConfig) continue;

        const priceData = getPriceForChain(chain);
        const nativePriceUsd = priceData?.usd || 0;
        if (nativePriceUsd <= 0) continue;

        // Check treasury address exists for this chain type
        const treasuryAddress = isEvmChain(chain) ? feeConfig.treasuryEvm : feeConfig.treasurySolana;
        if (!treasuryAddress) continue;

        balanceChecks.push({
          wallet,
          chain,
          chainConfig,
          nativePriceUsd,
          treasuryAddress
        });
      }
    }

    if (balanceChecks.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No valid wallet/chain combinations available'
      });
    }

    // Fetch balances in parallel
    const balanceResults = await Promise.all(
      balanceChecks.map(async (check) => {
        try {
          let balanceNative = 0;

          if (isEvmChain(check.chain)) {
            const provider = new ethers.JsonRpcProvider(check.chainConfig.rpc);
            const balance = await provider.getBalance(check.wallet.address);
            balanceNative = parseFloat(ethers.formatEther(balance));
          } else if (isSolanaChain(check.chain)) {
            const { getSolBalance } = require('../scripts/solana');
            const solBalance = await getSolBalance(check.wallet.address);
            balanceNative = parseFloat(solBalance.balanceSol) || 0;
          }

          const balanceUsd = balanceNative * check.nativePriceUsd;

          return {
            ...check,
            balanceNative,
            balanceUsd
          };
        } catch (error) {
          logger.warn('Balance check failed', {
            wallet: check.wallet.name,
            chain: check.chain,
            error: error.message
          });
          return null;
        }
      })
    );

    // Filter out failed checks and sort by USD balance (highest first)
    const validBalances = balanceResults
      .filter(b => b !== null && b.balanceUsd > 0)
      .sort((a, b) => b.balanceUsd - a.balanceUsd);

    if (validBalances.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No wallets have sufficient balance to pay fees'
      });
    }

    // Calculate fee amount needed
    const totalFeeUsd = pendingFeesInfo.totalPendingUsd;

    // Find best wallet/chain that can cover the fee
    let selectedOption = null;
    for (const option of validBalances) {
      const feeInNative = totalFeeUsd / option.nativePriceUsd;

      // For EVM, account for gas (~21000 gas * gas price)
      // For Solana, account for rent/fees (~0.00001 SOL)
      const estimatedGasCost = isEvmChain(option.chain) ? 0.001 : 0.00001;
      const totalNeeded = feeInNative + estimatedGasCost;

      if (option.balanceNative >= totalNeeded) {
        selectedOption = {
          ...option,
          feeInNative,
          totalNeeded
        };
        break;
      }
    }

    if (!selectedOption) {
      // Return info about best available option
      const best = validBalances[0];
      const feeInNative = totalFeeUsd / best.nativePriceUsd;
      return res.status(400).json({
        success: false,
        message: `Insufficient balance. Best option: ${best.wallet.name} on ${best.chain} has ${best.balanceNative.toFixed(6)} ${best.chainConfig.symbol}, needs ${feeInNative.toFixed(6)} ${best.chainConfig.symbol}`,
        bestOption: {
          wallet: best.wallet.name,
          chain: best.chain,
          available: best.balanceNative,
          required: feeInNative,
          symbol: best.chainConfig.symbol
        }
      });
    }

    // Decrypt private key for selected wallet
    let privateKey;
    try {
      privateKey = decryptPrivateKey(selectedOption.wallet.encryptedPrivateKey, password);
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: 'Invalid password'
      });
    }

    const { chain, chainConfig, treasuryAddress, wallet, feeInNative, nativePriceUsd } = selectedOption;

    logger.info('Paying pending fees', {
      userId,
      totalPendingUsd: totalFeeUsd,
      amountToPayNative: feeInNative,
      chain,
      wallet: wallet.name,
      nativePriceUsd
    });

    let txHash, explorerUrl, receipt;

    // Execute payment based on chain type
    if (isEvmChain(chain)) {
      const provider = new ethers.JsonRpcProvider(chainConfig.rpc);
      const signer = new ethers.Wallet(privateKey, provider);

      // Convert to wei
      const amountWei = ethers.parseEther(feeInNative.toFixed(18));

      // Get current gas price
      const feeData = await provider.getFeeData();
      const gasPrice = feeData.gasPrice || feeData.maxFeePerGas;
      const gasLimit = 21000n;

      // Build transaction
      const tx = {
        to: treasuryAddress,
        value: amountWei,
        gasLimit: gasLimit,
        gasPrice: gasPrice,
      };

      // Send transaction
      const txResponse = await signer.sendTransaction(tx);
      logger.info('EVM fee payment transaction sent', { txHash: txResponse.hash });

      // Wait for confirmation
      receipt = await txResponse.wait(1);

      if (receipt.status !== 1) {
        throw new Error('Transaction failed');
      }

      txHash = receipt.hash;
      explorerUrl = getExplorerUrl(chain, txHash);

    } else if (isSolanaChain(chain)) {
      // Solana fee payment using @solana/web3.js
      const {
        Connection,
        PublicKey,
        Transaction: SolanaTransaction,
        SystemProgram,
        Keypair,
        LAMPORTS_PER_SOL,
        sendAndConfirmTransaction
      } = require('@solana/web3.js');
      const bs58 = require('bs58');

      const { executeWithFallback, getCurrentRpcUrl } = require('../scripts/solana');

      // Create keypair from private key
      let keypair;
      try {
        // Handle different private key formats
        if (privateKey.startsWith('[')) {
          // JSON array format
          const secretKey = new Uint8Array(JSON.parse(privateKey));
          keypair = Keypair.fromSecretKey(secretKey);
        } else if (privateKey.length === 88 || privateKey.length === 87) {
          // Base58 encoded
          keypair = Keypair.fromSecretKey(bs58.decode(privateKey));
        } else if (privateKey.length === 128) {
          // Hex encoded (64 bytes)
          const secretKey = Buffer.from(privateKey, 'hex');
          keypair = Keypair.fromSecretKey(new Uint8Array(secretKey));
        } else if (privateKey.length === 64) {
          // 32-byte seed (hex)
          const seed = Buffer.from(privateKey, 'hex');
          keypair = Keypair.fromSeed(seed);
        } else {
          throw new Error('Unsupported private key format');
        }
      } catch (keyError) {
        logger.error('Failed to parse Solana private key', { error: keyError.message });
        throw new Error('Invalid Solana private key format');
      }

      // Calculate lamports to send
      const lamportsToSend = Math.floor(feeInNative * LAMPORTS_PER_SOL);

      // Create transfer instruction
      const transferInstruction = SystemProgram.transfer({
        fromPubkey: keypair.publicKey,
        toPubkey: new PublicKey(treasuryAddress),
        lamports: lamportsToSend
      });

      // Build and send transaction with RPC fallback
      const signature = await executeWithFallback(async (connection) => {
        const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');

        const transaction = new SolanaTransaction({
          feePayer: keypair.publicKey,
          recentBlockhash: blockhash
        }).add(transferInstruction);

        // Sign transaction
        transaction.sign(keypair);

        // Send transaction
        const sig = await connection.sendRawTransaction(transaction.serialize(), {
          skipPreflight: false,
          preflightCommitment: 'confirmed'
        });

        logger.info('Solana fee payment transaction sent', { signature: sig });

        // Wait for confirmation
        const confirmation = await connection.confirmTransaction({
          signature: sig,
          blockhash,
          lastValidBlockHeight
        }, 'confirmed');

        if (confirmation.value.err) {
          throw new Error(`Transaction failed: ${JSON.stringify(confirmation.value.err)}`);
        }

        return sig;
      }, 'payPendingFees');

      txHash = signature;
      explorerUrl = `https://solscan.io/tx/${signature}`;
    }

    // Clear all pending fees
    await collectPendingFees(userId, totalFeeUsd);

    // Log the transaction
    const transaction = new Transaction({
      userId,
      walletId: wallet._id,
      txHash,
      chain,
      type: 'fee_payment',
      status: 'confirmed',
      tokenSymbol: chainConfig.symbol,
      amountIn: feeInNative.toString(),
      amountInUsd: totalFeeUsd,
      nativePriceUsd,
      feeAmount: feeInNative,
      feeAmountUsd: totalFeeUsd,
      from: wallet.address,
      to: treasuryAddress,
      notes: `Platform fee payment - ${totalFeeUsd.toFixed(2)} USD`
    });
    await transaction.save();

    // Clear private key from memory
    privateKey = null;

    return res.status(200).json({
      success: true,
      message: 'Pending fees paid successfully',
      txHash,
      explorerUrl,
      selectedWallet: {
        name: wallet.name,
        address: wallet.address
      },
      chain,
      paid: {
        amountNative: feeInNative,
        amountUsd: totalFeeUsd,
        symbol: chainConfig.symbol,
      },
      previousPendingFees: pendingFeesInfo.pendingFees,
    });

  } catch (error) {
    logger.error('Pay pending fees failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to pay pending fees',
      error: error.message
    });
  }
};

// ============ GET PENDING FEES ============
/**
 * Get user's pending fees
 * GET /api/transactions/pending-fees
 */
const getPendingFees = async (req, res) => {
  const userId = req.user._id;

  try {
    const { getUserPendingFees } = require('../services/feeService');
    const pendingFeesInfo = await getUserPendingFees(userId);

    res.status(200).json({
      success: true,
      ...pendingFeesInfo
    });
  } catch (error) {
    logger.error('Get pending fees failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get pending fees',
      error: error.message
    });
  }
};

// ============ GET TOKEN INFO (on-chain, instant) ============
const getTokenInfo = async (req, res) => {
  try {
    const { chain, tokenAddress } = req.query;

    if (!chain || !tokenAddress) {
      return res.status(400).json({
        success: false,
        message: 'Missing required query params: chain, tokenAddress'
      });
    }

    if (!isChainEnabled(chain)) {
      return res.status(400).json({
        success: false,
        message: `Chain ${chain} is not enabled`
      });
    }

    if (!isEvmChain(chain)) {
      return res.status(400).json({
        success: false,
        message: 'Token info is only supported for EVM chains'
      });
    }

    const provider = evmTrading.getProvider(chain);

    // Fetch basic token metadata from RPC
    const ERC20_INFO_ABI = [
      'function name() view returns (string)',
      'function symbol() view returns (string)',
      'function decimals() view returns (uint8)',
    ];
    const tokenContract = new ethers.Contract(tokenAddress, ERC20_INFO_ABI, provider);

    const [name, symbol, decimals] = await Promise.all([
      tokenContract.name().catch(() => 'Unknown'),
      tokenContract.symbol().catch(() => 'UNKNOWN'),
      tokenContract.decimals().catch(() => 18),
    ]);

    const result = {
      success: true,
      chain,
      tokenAddress,
      name,
      symbol,
      decimals: Number(decimals),
    };

    // Trench token: add curve state
    if (chain === 'ethereum' && trenchService.isTrenchToken(tokenAddress)) {
      const curveState = await trenchService.getTrenchCurveState(provider, tokenAddress);
      result.dexId = 'trench';
      result.hasCurve = curveState.hasCurve;
      result.ethReserve = ethers.formatEther(curveState.ethReserve);
      result.nearMigration = curveState.nearMigration;
    }

    // Four.meme token: add liquidity status
    if (chain === 'bsc' && fourMemeService.isFourMemeToken(tokenAddress)) {
      const tokenInfo = await fourMemeService.getFourMemeTokenInfo(provider, tokenAddress);
      result.dexId = 'fourmeme';
      result.liquidityAdded = tokenInfo.liquidityAdded;
    }

    // On-chain pair discovery & pricing (non-blocking — don't fail the whole request)
    try {
      const onChainData = await onChainTokenService.getOnChainTokenData(chain, tokenAddress);
      if (onChainData) {
        result.priceUsd = onChainData.priceUsd;
        result.priceNative = onChainData.priceNative;
        result.pairAddress = onChainData.pairAddress;
        result.dexId = result.dexId || onChainData.dexId;  // don't override trench/fourmeme
        result.dexVersion = onChainData.dexVersion;
        result.liquidity = onChainData.liquidity;
        result.totalSupply = onChainData.totalSupply;
        result.marketCap = onChainData.marketCap;
      }
    } catch (err) {
      logger.warn('On-chain token data fetch failed, returning metadata only', {
        chain, tokenAddress, error: err.message
      });
    }

    return res.status(200).json(result);
  } catch (error) {
    logger.error('getTokenInfo failed', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to get token info',
      error: error.message
    });
  }
};

// ============ EXPORTS ============
module.exports = {
  buildBuyTransaction,
  buildSellTransaction,
  broadcastTransaction,
  getTransactionStatus,
  checkApproval,
  buildApprovalTransaction,
  getTransactionHistory,
  clearTransactionHistory,
  getTokenBalance: getTokenBalanceEndpoint,
  executeBuy,
  executeSell,
  encryptPrivateKey,
  payPendingFees,
  getPendingFees,
  getTokenInfo,
};
