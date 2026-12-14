module.exports = {
  apps: [
    {
      name: 'v4-indexer',
      script: 'src/indexer.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '4G',
      env: {
        NODE_ENV: 'production',
      },
      // Logging
      error_file: './logs/v4-indexer-error.log',
      out_file: './logs/v4-indexer-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      // Restart strategy
      exp_backoff_restart_delay: 1000,
      max_restarts: 20,
      restart_delay: 5000,
      kill_timeout: 10000,
    },
    {
      name: 'v4-api',
      script: 'src/server.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '256M',
      env: {
        NODE_ENV: 'production',
      },
      // Logging
      error_file: './logs/v4-api-error.log',
      out_file: './logs/v4-api-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
      // Restart strategy
      exp_backoff_restart_delay: 1000,
      max_restarts: 20,
      restart_delay: 3000,
      kill_timeout: 5000,
    },
  ],
};
