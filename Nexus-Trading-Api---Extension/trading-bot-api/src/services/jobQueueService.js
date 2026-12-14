/**
 * Job Queue Service (BullMQ)
 *
 * Provides distributed job queues for:
 * - Transaction confirmation monitoring
 * - Async trade execution
 * - Fee collection
 * - Balance refresh
 *
 * Requires Redis to be available. Falls back to direct execution if Redis unavailable.
 */

const { Queue, QueueEvents } = require('bullmq');
const redisService = require('./redisService');
const logger = require('../utils/logger');

// Queue instances
const queues = {};
const queueEvents = {};

// Queue names
const QUEUE_NAMES = {
  TRANSACTION_CONFIRM: 'tx-confirm',
  TRADE_EXECUTE: 'trade-execute',
  FEE_COLLECT: 'fee-collect',
  BALANCE_REFRESH: 'balance-refresh',
};

// Default job options
const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: 2000,
  },
  removeOnComplete: {
    age: 3600, // Keep completed jobs for 1 hour
    count: 1000, // Keep max 1000 completed jobs
  },
  removeOnFail: {
    age: 86400, // Keep failed jobs for 24 hours
  },
};

/**
 * Initialize job queues
 * @returns {Promise<boolean>}
 */
async function initialize() {
  const connection = redisService.getClient();

  if (!connection) {
    logger.warn('Job queues disabled - Redis not available');
    return false;
  }

  try {
    // Create queues
    for (const [name, queueName] of Object.entries(QUEUE_NAMES)) {
      queues[queueName] = new Queue(queueName, {
        connection: redisService.createConnection(),
        defaultJobOptions: DEFAULT_JOB_OPTIONS,
      });

      // Create queue events for monitoring (optional, uses extra connection)
      queueEvents[queueName] = new QueueEvents(queueName, {
        connection: redisService.createConnection(),
      });

      logger.debug(`Queue initialized: ${queueName}`);
    }

    logger.info('Job queues initialized', { queues: Object.keys(QUEUE_NAMES) });
    return true;

  } catch (error) {
    logger.error('Failed to initialize job queues', { error: error.message });
    return false;
  }
}

/**
 * Close all queues gracefully
 */
async function close() {
  for (const [name, queue] of Object.entries(queues)) {
    try {
      await queue.close();
      logger.debug(`Queue closed: ${name}`);
    } catch (error) {
      logger.error(`Failed to close queue: ${name}`, { error: error.message });
    }
  }

  for (const [name, events] of Object.entries(queueEvents)) {
    try {
      await events.close();
    } catch (error) {
      logger.error(`Failed to close queue events: ${name}`, { error: error.message });
    }
  }

  logger.info('All job queues closed');
}

/**
 * Check if queues are available
 * @returns {boolean}
 */
function isAvailable() {
  return Object.keys(queues).length > 0 && redisService.isAvailable();
}

/**
 * Get a queue by name
 * @param {string} queueName
 * @returns {Queue|null}
 */
function getQueue(queueName) {
  return queues[queueName] || null;
}

// ============ JOB CREATORS ============

/**
 * Add transaction confirmation job
 * @param {Object} data - { txHash, chain, userId, walletId, type, ... }
 * @param {Object} options - Job options override
 * @returns {Promise<Job|null>}
 */
async function addTransactionConfirmJob(data, options = {}) {
  const queue = queues[QUEUE_NAMES.TRANSACTION_CONFIRM];
  if (!queue) {
    logger.warn('Transaction confirm queue not available');
    return null;
  }

  try {
    const job = await queue.add('confirm', data, {
      ...DEFAULT_JOB_OPTIONS,
      ...options,
      jobId: `tx-${data.chain}-${data.txHash}`, // Prevent duplicates
      priority: data.priority || 1,
    });

    logger.debug('Transaction confirm job added', {
      jobId: job.id,
      txHash: data.txHash,
      chain: data.chain
    });

    return job;

  } catch (error) {
    // Duplicate job is not an error
    if (error.message.includes('Job already exists')) {
      logger.debug('Transaction confirm job already exists', { txHash: data.txHash });
      return null;
    }
    logger.error('Failed to add transaction confirm job', { error: error.message });
    return null;
  }
}

/**
 * Add trade execution job
 * @param {Object} data - { userId, walletId, chain, type, tokenAddress, ... }
 * @param {Object} options - Job options override
 * @returns {Promise<Job|null>}
 */
async function addTradeJob(data, options = {}) {
  const queue = queues[QUEUE_NAMES.TRADE_EXECUTE];
  if (!queue) {
    logger.warn('Trade execute queue not available');
    return null;
  }

  try {
    const jobId = `trade-${data.userId}-${Date.now()}`;
    const job = await queue.add('trade', data, {
      ...DEFAULT_JOB_OPTIONS,
      ...options,
      jobId,
      priority: data.priority || 1,
    });

    logger.debug('Trade job added', {
      jobId: job.id,
      type: data.type,
      chain: data.chain
    });

    return job;

  } catch (error) {
    logger.error('Failed to add trade job', { error: error.message });
    return null;
  }
}

/**
 * Add fee collection job
 * @param {Object} data - { userId, chain, amountUsd, ... }
 * @param {Object} options - Job options override
 * @returns {Promise<Job|null>}
 */
async function addFeeCollectionJob(data, options = {}) {
  const queue = queues[QUEUE_NAMES.FEE_COLLECT];
  if (!queue) {
    logger.warn('Fee collect queue not available');
    return null;
  }

  try {
    const job = await queue.add('collect', data, {
      ...DEFAULT_JOB_OPTIONS,
      ...options,
      jobId: `fee-${data.userId}-${Date.now()}`,
    });

    logger.debug('Fee collection job added', { jobId: job.id, userId: data.userId });
    return job;

  } catch (error) {
    logger.error('Failed to add fee collection job', { error: error.message });
    return null;
  }
}

/**
 * Add balance refresh job
 * @param {Object} data - { userId, walletId, chains }
 * @param {Object} options - Job options override
 * @returns {Promise<Job|null>}
 */
async function addBalanceRefreshJob(data, options = {}) {
  const queue = queues[QUEUE_NAMES.BALANCE_REFRESH];
  if (!queue) {
    logger.warn('Balance refresh queue not available');
    return null;
  }

  try {
    const job = await queue.add('refresh', data, {
      attempts: 2,
      backoff: { type: 'fixed', delay: 1000 },
      removeOnComplete: { age: 60 },
      ...options,
      jobId: `balance-${data.walletId}-${Date.now()}`,
    });

    logger.debug('Balance refresh job added', { jobId: job.id, walletId: data.walletId });
    return job;

  } catch (error) {
    logger.error('Failed to add balance refresh job', { error: error.message });
    return null;
  }
}

// ============ JOB STATUS ============

/**
 * Get job by ID
 * @param {string} queueName
 * @param {string} jobId
 * @returns {Promise<Job|null>}
 */
async function getJob(queueName, jobId) {
  const queue = queues[queueName];
  if (!queue) return null;

  try {
    return await queue.getJob(jobId);
  } catch (error) {
    logger.error('Failed to get job', { queueName, jobId, error: error.message });
    return null;
  }
}

/**
 * Get job status
 * @param {string} queueName
 * @param {string} jobId
 * @returns {Promise<Object|null>}
 */
async function getJobStatus(queueName, jobId) {
  const job = await getJob(queueName, jobId);
  if (!job) return null;

  const state = await job.getState();

  return {
    id: job.id,
    name: job.name,
    state,
    progress: job.progress,
    attemptsMade: job.attemptsMade,
    failedReason: job.failedReason,
    returnvalue: job.returnvalue,
    timestamp: job.timestamp,
    processedOn: job.processedOn,
    finishedOn: job.finishedOn,
  };
}

/**
 * Get queue statistics
 * @param {string} queueName
 * @returns {Promise<Object|null>}
 */
async function getQueueStats(queueName) {
  const queue = queues[queueName];
  if (!queue) return null;

  try {
    const [waiting, active, completed, failed, delayed] = await Promise.all([
      queue.getWaitingCount(),
      queue.getActiveCount(),
      queue.getCompletedCount(),
      queue.getFailedCount(),
      queue.getDelayedCount(),
    ]);

    return { waiting, active, completed, failed, delayed };

  } catch (error) {
    logger.error('Failed to get queue stats', { queueName, error: error.message });
    return null;
  }
}

/**
 * Get all queue statistics
 * @returns {Promise<Object>}
 */
async function getAllQueueStats() {
  const stats = {};
  for (const queueName of Object.values(QUEUE_NAMES)) {
    stats[queueName] = await getQueueStats(queueName);
  }
  return stats;
}

module.exports = {
  QUEUE_NAMES,
  initialize,
  close,
  isAvailable,
  getQueue,
  // Job creators
  addTransactionConfirmJob,
  addTradeJob,
  addFeeCollectionJob,
  addBalanceRefreshJob,
  // Status
  getJob,
  getJobStatus,
  getQueueStats,
  getAllQueueStats,
};
