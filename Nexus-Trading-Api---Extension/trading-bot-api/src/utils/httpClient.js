/**
 * HTTP Client Utility
 *
 * Provides axios instances with proper timeout and error handling
 */

const axios = require('axios');
const logger = require('./logger');

// Default timeout values (in milliseconds)
const DEFAULT_TIMEOUT = 30000; // 30 seconds
const SHORT_TIMEOUT = 10000;   // 10 seconds (for quick API calls)
const LONG_TIMEOUT = 60000;    // 60 seconds (for blockchain operations)

/**
 * Create an axios instance with default configuration
 * @param {object} options - Custom options
 * @returns {AxiosInstance}
 */
function createHttpClient(options = {}) {
  const instance = axios.create({
    timeout: options.timeout || DEFAULT_TIMEOUT,
    ...options,
  });

  // Request interceptor for logging
  instance.interceptors.request.use(
    (config) => {
      logger.debug('HTTP request', {
        method: config.method?.toUpperCase(),
        url: config.url,
        timeout: config.timeout
      });
      return config;
    },
    (error) => {
      logger.error('HTTP request error', error);
      return Promise.reject(error);
    }
  );

  // Response interceptor for logging and error handling
  instance.interceptors.response.use(
    (response) => {
      return response;
    },
    (error) => {
      if (error.code === 'ECONNABORTED') {
        logger.warn('HTTP request timeout', {
          url: error.config?.url,
          timeout: error.config?.timeout
        });
        error.message = `Request timeout after ${error.config?.timeout}ms`;
      } else if (error.code === 'ENOTFOUND') {
        logger.error('HTTP DNS error', { url: error.config?.url });
        error.message = 'Unable to resolve host';
      } else if (error.response) {
        logger.warn('HTTP response error', {
          url: error.config?.url,
          status: error.response.status,
          statusText: error.response.statusText
        });
      }
      return Promise.reject(error);
    }
  );

  return instance;
}

// Pre-configured clients for different use cases
const defaultClient = createHttpClient({ timeout: DEFAULT_TIMEOUT });
const shortTimeoutClient = createHttpClient({ timeout: SHORT_TIMEOUT });
const longTimeoutClient = createHttpClient({ timeout: LONG_TIMEOUT });

/**
 * Make a GET request with timeout
 * @param {string} url - Request URL
 * @param {object} options - Axios options
 * @returns {Promise<AxiosResponse>}
 */
async function get(url, options = {}) {
  const client = options.timeout ? createHttpClient(options) : defaultClient;
  return client.get(url, options);
}

/**
 * Make a POST request with timeout
 * @param {string} url - Request URL
 * @param {object} data - Request body
 * @param {object} options - Axios options
 * @returns {Promise<AxiosResponse>}
 */
async function post(url, data, options = {}) {
  const client = options.timeout ? createHttpClient(options) : defaultClient;
  return client.post(url, data, options);
}

module.exports = {
  createHttpClient,
  defaultClient,
  shortTimeoutClient,
  longTimeoutClient,
  get,
  post,
  DEFAULT_TIMEOUT,
  SHORT_TIMEOUT,
  LONG_TIMEOUT,
};
