/**
 * PM2 Ecosystem Configuration
 *
 * Run with: pm2 start ecosystem.config.js --env production
 * Stop with: pm2 stop ecosystem.config.js
 * Restart: pm2 restart ecosystem.config.js
 * Logs: pm2 logs trading-bot-api
 * Monitor: pm2 monit
 */

module.exports = {
  apps: [
    // ============ MAIN API SERVER ============
    {
      name: 'trading-bot-api',
      script: 'src/server.js',
      cwd: __dirname,

      // Cluster mode - uses all available CPUs
      instances: process.env.PM2_INSTANCES || 'max',
      exec_mode: 'cluster',

      // Auto-restart on crashes
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',

      // Graceful shutdown
      kill_timeout: 5000,
      wait_ready: true,
      listen_timeout: 10000,

      // Logging
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      error_file: 'logs/api-error.log',
      out_file: 'logs/api-out.log',
      merge_logs: true,
      log_type: 'json',

      // Environment variables
      env: {
        NODE_ENV: 'development',
        PORT: 7777,
      },
      env_production: {
        NODE_ENV: 'production',
        PORT: 7777,
      },

      // Restart strategy for stability
      exp_backoff_restart_delay: 100,
      max_restarts: 10,
      min_uptime: '10s',
    },

    // ============ TRANSACTION WORKER ============
    // Processes async transactions from BullMQ queue
    {
      name: 'tx-worker',
      script: 'src/workers/transactionWorker.js',
      cwd: __dirname,

      // Workers can also be clustered for throughput
      instances: process.env.WORKER_INSTANCES || 2,
      exec_mode: 'cluster',

      // Auto-restart
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',

      // Graceful shutdown (allow jobs to complete)
      kill_timeout: 30000,
      wait_ready: true,

      // Logging
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      error_file: 'logs/worker-error.log',
      out_file: 'logs/worker-out.log',
      merge_logs: true,

      // Environment
      env: {
        NODE_ENV: 'development',
      },
      env_production: {
        NODE_ENV: 'production',
      },

      // Restart strategy
      exp_backoff_restart_delay: 100,
      max_restarts: 10,
      min_uptime: '5s',
    },

    // ============ ORDER ENGINE ============
    // Polls active orders and triggers trades when price conditions are met
    {
      name: 'nexus-order-engine',
      script: 'src/workers/orderEngine.js',
      cwd: __dirname,

      // Must be single instance to prevent duplicate execution
      instances: 1,
      exec_mode: 'fork',

      // Auto-restart
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',

      // Allow orders to finish executing before kill
      kill_timeout: 30000,
      wait_ready: true,

      // Logging
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      error_file: 'logs/order-engine-error.log',
      out_file: 'logs/order-engine-out.log',
      merge_logs: true,

      // Environment
      env: {
        NODE_ENV: 'development',
      },
      env_production: {
        NODE_ENV: 'production',
      },

      // Restart strategy
      exp_backoff_restart_delay: 100,
      max_restarts: 10,
      min_uptime: '5s',
    },
  ],
};
