/**
 * Transaction Worker
 *
 * BullMQ worker that processes:
 * - Transaction confirmations
 * - Fee collections
 * - Balance refreshes
 *
 * Run with: node src/workers/transactionWorker.js
 * Or via PM2: pm2 start ecosystem.config.js
 */

require('dotenv').config();
const { Worker } = require('bullmq');
const mongoose = require('mongoose');
const redisService = require('../services/redisService');
const { QUEUE_NAMES } = require('../services/jobQueueService');
const logger = require('../utils/logger');

// Import services and models
const Transaction = require('../models/Transaction');
const Wallet = require('../models/Wallet');
const User = require('../models/User');
const UserHolding = require('../models/UserHolding');
const { getChainConfig, isEvmChain, isSolanaChain, getExplorerUrl, getFeeConfig } = require('../services/chainConfigService');
const { getPriceForChain } = require('../services/priceCacheService');
const { accumulateFee, shouldCollectFees, collectPendingFees, recordTrade } = require('../services/feeService');
const { refreshWalletBalances } = require('../services/balanceService');
const evmTrading = require('../scripts/evm');
const solanaTrading = require('../scripts/solana');
const ethers = require('ethers');

// Worker instances
const workers = [];

/**
 * Connect to MongoDB
 */
async function connectDB() {
  try {
    await mongoose.connect(process.env.MONGO_URI, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
    });
    logger.info('Worker connected to MongoDB');
  } catch (error) {
    logger.error('Worker MongoDB connection failed', { error: error.message });
    process.exit(1);
  }
}

/**
 * Process transaction confirmation job
 */
async function processTransactionConfirm(job) {
  const { txHash, chain, userId, walletId, type, tokenAddress, tokenSymbol, feeAmount, nativePriceUsd } = job.data;

  logger.info('Processing transaction confirmation', { jobId: job.id, txHash, chain });

  try {
    // Update job progress
    await job.updateProgress(10);

    let confirmed = false;
    let receipt = null;

    if (isEvmChain(chain)) {
      // EVM confirmation
      const provider = evmTrading.getProvider(chain);
      const chainConfig = getChainConfig(chain);

      // Wait for transaction with timeout
      const TIMEOUT_MS = 60000;
      const MAX_RETRIES = 3;

      for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
          receipt = await Promise.race([
            provider.waitForTransaction(txHash, 1),
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error('Timeout')), TIMEOUT_MS)
            ),
          ]);

          if (receipt) {
            confirmed = receipt.status === 1;
            break;
          }
        } catch (error) {
          if (attempt === MAX_RETRIES) {
            logger.warn('Transaction confirmation timeout', { txHash, chain, attempts: attempt });
          }
        }
      }

      await job.updateProgress(50);

    } else if (isSolanaChain(chain)) {
      // Solana confirmation
      const { executeWithFallback } = solanaTrading;

      const result = await executeWithFallback(async (connection) => {
        const status = await connection.getSignatureStatus(txHash);
        return status?.value;
      }, 'confirmTransaction');

      if (result) {
        confirmed = result.confirmationStatus === 'confirmed' || result.confirmationStatus === 'finalized';
        confirmed = confirmed && !result.err;
      }

      await job.updateProgress(50);
    }

    // Update transaction in database
    const transaction = await Transaction.findOne({ txHash });
    if (transaction) {
      transaction.status = confirmed ? 'confirmed' : 'failed';
      if (receipt?.blockNumber) {
        transaction.blockNumber = receipt.blockNumber;
      }
      await transaction.save();
    }

    await job.updateProgress(70);

    // If confirmed, process post-transaction operations
    if (confirmed && userId) {
      // Record trade stats
      if (type === 'buy' || type === 'sell') {
        try {
          const priceData = getPriceForChain(chain);
          const priceUsd = priceData?.usd || nativePriceUsd || 0;
          // Note: volumeNative would need to be passed in job data for accurate recording
        } catch (error) {
          logger.error('Failed to record trade stats', { error: error.message });
        }
      }

      // Accumulate and check fee collection
      if (feeAmount && feeAmount > 0) {
        try {
          const priceData = getPriceForChain(chain);
          const priceUsd = priceData?.usd || nativePriceUsd || 0;

          await accumulateFee(userId, chain, feeAmount, priceUsd);

          const collectionCheck = await shouldCollectFees(userId);
          if (collectionCheck.shouldCollect) {
            logger.info('Fee threshold reached, scheduling collection', {
              userId,
              totalPendingUsd: collectionCheck.totalPendingUsd
            });
            // Fee collection would be scheduled as separate job or handled inline
          }
        } catch (error) {
          logger.error('Failed to process fees', { error: error.message });
        }
      }
    }

    await job.updateProgress(100);

    logger.info('Transaction confirmation processed', {
      jobId: job.id,
      txHash,
      confirmed
    });

    return {
      success: true,
      confirmed,
      txHash,
      chain,
      blockNumber: receipt?.blockNumber,
    };

  } catch (error) {
    logger.error('Transaction confirmation job failed', {
      jobId: job.id,
      txHash,
      error: error.message
    });
    throw error;
  }
}

/**
 * Process fee collection job
 */
async function processFeeCollection(job) {
  const { userId, walletId, chain, amountUsd } = job.data;

  logger.info('Processing fee collection', { jobId: job.id, userId, chain });

  try {
    // This would implement the fee collection logic
    // For now, we'll just clear the fees
    await collectPendingFees(userId, amountUsd);

    logger.info('Fee collection processed', { jobId: job.id, userId, amountUsd });

    return { success: true, amountUsd };

  } catch (error) {
    logger.error('Fee collection job failed', { jobId: job.id, error: error.message });
    throw error;
  }
}

/**
 * Process balance refresh job
 */
async function processBalanceRefresh(job) {
  const { userId, walletId, chains } = job.data;

  logger.info('Processing balance refresh', { jobId: job.id, walletId });

  try {
    const wallet = await Wallet.findById(walletId);
    if (!wallet) {
      throw new Error('Wallet not found');
    }

    await refreshWalletBalances(wallet, chains, true);

    logger.info('Balance refresh processed', { jobId: job.id, walletId });

    return { success: true, walletId };

  } catch (error) {
    logger.error('Balance refresh job failed', { jobId: job.id, error: error.message });
    throw error;
  }
}

/**
 * Create workers for each queue
 */
async function createWorkers() {
  const connection = redisService.createConnection();

  if (!connection) {
    logger.error('Cannot create workers - Redis not available');
    return;
  }

  // Transaction confirmation worker
  const txConfirmWorker = new Worker(
    QUEUE_NAMES.TRANSACTION_CONFIRM,
    processTransactionConfirm,
    {
      connection: redisService.createConnection(),
      concurrency: 5, // Process 5 jobs in parallel
      limiter: {
        max: 20,
        duration: 1000, // Max 20 jobs per second
      },
    }
  );

  txConfirmWorker.on('completed', (job, result) => {
    logger.debug('Transaction confirm job completed', { jobId: job.id });
  });

  txConfirmWorker.on('failed', (job, error) => {
    logger.error('Transaction confirm job failed', { jobId: job?.id, error: error.message });
  });

  workers.push(txConfirmWorker);

  // Fee collection worker
  const feeCollectWorker = new Worker(
    QUEUE_NAMES.FEE_COLLECT,
    processFeeCollection,
    {
      connection: redisService.createConnection(),
      concurrency: 2,
    }
  );

  feeCollectWorker.on('completed', (job, result) => {
    logger.debug('Fee collect job completed', { jobId: job.id });
  });

  feeCollectWorker.on('failed', (job, error) => {
    logger.error('Fee collect job failed', { jobId: job?.id, error: error.message });
  });

  workers.push(feeCollectWorker);

  // Balance refresh worker
  const balanceRefreshWorker = new Worker(
    QUEUE_NAMES.BALANCE_REFRESH,
    processBalanceRefresh,
    {
      connection: redisService.createConnection(),
      concurrency: 10, // Balance checks can run in parallel
      limiter: {
        max: 50,
        duration: 1000,
      },
    }
  );

  balanceRefreshWorker.on('completed', (job, result) => {
    logger.debug('Balance refresh job completed', { jobId: job.id });
  });

  balanceRefreshWorker.on('failed', (job, error) => {
    logger.error('Balance refresh job failed', { jobId: job?.id, error: error.message });
  });

  workers.push(balanceRefreshWorker);

  logger.info('Workers created', { count: workers.length });
}

/**
 * Graceful shutdown
 */
async function shutdown() {
  logger.info('Worker shutting down...');

  // Close all workers
  for (const worker of workers) {
    await worker.close();
  }

  // Disconnect from Redis
  await redisService.disconnect();

  // Disconnect from MongoDB
  await mongoose.disconnect();

  logger.info('Worker shutdown complete');
  process.exit(0);
}

/**
 * Main entry point
 */
async function main() {
  logger.info('Transaction worker starting...');

  // Handle graceful shutdown
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  // Connect to MongoDB
  await connectDB();

  // Connect to Redis
  const redisConnected = await redisService.connect();
  if (!redisConnected) {
    logger.error('Worker cannot start without Redis');
    process.exit(1);
  }

  // Create workers
  await createWorkers();

  // Signal ready (for PM2)
  if (process.send) {
    process.send('ready');
  }

  logger.info('Transaction worker running');
}

// Start the worker
main().catch((error) => {
  logger.error('Worker startup failed', { error: error.message });
  process.exit(1);
});
