const { validateEthereumAddress, validateSolanaAddress } = require('./errorHandler');

const SUPPORTED_CHAINS = ['ethereum', 'base', 'arbitrum', 'polygon', 'avalanche', 'bsc', 'solana'];
const EVM_CHAINS = ['ethereum', 'base', 'arbitrum', 'polygon', 'avalanche', 'bsc'];
const MAX_STRING_LENGTH = 500;
const MAX_SLIPPAGE = 50;
const MIN_SLIPPAGE = 0.1;

const sanitizeString = (str) => {
  if (typeof str !== 'string') return str;
  return str
    .replace(/[<>]/g, '')
    .replace(/javascript:/gi, '')
    .replace(/on\w+=/gi, '')
    .trim()
    .substring(0, MAX_STRING_LENGTH);
};

// Check if a key looks like a MongoDB operator (starts with $)
const isMongoOperator = (key) => {
  return typeof key === 'string' && key.startsWith('$');
};

// Keys that could lead to prototype pollution
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const sanitizeObject = (obj, depth = 0) => {
  if (depth > 5) return obj;
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === 'string') {
    return sanitizeString(obj);
  }

  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeObject(item, depth + 1));
  }

  if (typeof obj === 'object') {
    const sanitized = {};
    for (const key of Object.keys(obj)) {
      // Skip prototype pollution keys
      if (DANGEROUS_KEYS.has(key)) {
        continue;
      }
      // Skip MongoDB operators to prevent NoSQL injection
      if (isMongoOperator(key)) {
        continue;
      }
      const sanitizedKey = sanitizeString(key);
      // Also skip if sanitized key becomes a MongoDB operator or dangerous key
      if (isMongoOperator(sanitizedKey) || DANGEROUS_KEYS.has(sanitizedKey)) {
        continue;
      }
      sanitized[sanitizedKey] = sanitizeObject(obj[key], depth + 1);
    }
    return sanitized;
  }

  return obj;
};

const validateChain = (chain) => {
  if (!chain || typeof chain !== 'string') return false;
  return SUPPORTED_CHAINS.includes(chain.toLowerCase());
};

const validateAmount = (amount) => {
  if (amount === undefined || amount === null) return false;
  const num = parseFloat(amount);
  return !isNaN(num) && num > 0 && num < 1e18;
};

const validateSlippage = (slippage) => {
  if (slippage === undefined || slippage === null) return true;
  const num = parseFloat(slippage);
  return !isNaN(num) && num >= MIN_SLIPPAGE && num <= MAX_SLIPPAGE;
};

const validateHexString = (hex) => {
  if (!hex || typeof hex !== 'string') return false;
  return /^0x[a-fA-F0-9]+$/.test(hex);
};

const validateMongoId = (id) => {
  if (!id || typeof id !== 'string') return false;
  return /^[a-fA-F0-9]{24}$/.test(id);
};

const validatePercent = (percent) => {
  if (percent === undefined || percent === null) return false;
  const num = parseFloat(percent);
  return !isNaN(num) && num > 0 && num <= 100;
};

const sanitizeRequest = (req, res, next) => {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeObject(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    req.query = sanitizeObject(req.query);
  }
  if (req.params && typeof req.params === 'object') {
    req.params = sanitizeObject(req.params);
  }
  next();
};

const validateTransactionInput = (req, res, next) => {
  const { walletId, chain, tokenAddress, amountIn, slippage, password } = req.body;

  if (walletId && !validateMongoId(walletId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid wallet ID format',
      code: 'INVALID_WALLET_ID'
    });
  }

  if (chain && !validateChain(chain)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid or unsupported chain',
      code: 'INVALID_CHAIN'
    });
  }

  if (tokenAddress && !validateEthereumAddress(tokenAddress) && !validateSolanaAddress(tokenAddress)) {
    const cleanToken = tokenAddress.replace(/:4meme$/, '');
    if (!validateEthereumAddress(cleanToken)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid token address format',
        code: 'INVALID_TOKEN_ADDRESS'
      });
    }
  }

  if (amountIn !== undefined && !validateAmount(amountIn)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid amount: must be a positive number',
      code: 'INVALID_AMOUNT'
    });
  }

  if (slippage !== undefined && !validateSlippage(slippage)) {
    return res.status(400).json({
      success: false,
      message: `Invalid slippage: must be between ${MIN_SLIPPAGE} and ${MAX_SLIPPAGE}`,
      code: 'INVALID_SLIPPAGE'
    });
  }

  if (password !== undefined) {
    if (typeof password !== 'string' || password.length < 1 || password.length > 200) {
      return res.status(400).json({
        success: false,
        message: 'Invalid password format',
        code: 'INVALID_PASSWORD'
      });
    }
  }

  next();
};

const validateSellInput = (req, res, next) => {
  const { sellPercent } = req.body;

  if (sellPercent !== undefined && !validatePercent(sellPercent)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid sell percent: must be between 1 and 100',
      code: 'INVALID_SELL_PERCENT'
    });
  }

  next();
};

const validateBroadcastInput = (req, res, next) => {
  const { signedTransaction, chain } = req.body;

  if (!signedTransaction || !validateHexString(signedTransaction)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid signed transaction format',
      code: 'INVALID_SIGNED_TX'
    });
  }

  if (chain && !validateChain(chain)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid chain',
      code: 'INVALID_CHAIN'
    });
  }

  next();
};

const validateWalletInput = (req, res, next) => {
  const { address, privateKey, name, type } = req.body;

  if (address) {
    if (type === 'SOLANA' || type === 'solana') {
      if (!validateSolanaAddress(address)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid Solana address format',
          code: 'INVALID_ADDRESS'
        });
      }
    } else {
      if (!validateEthereumAddress(address)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid Ethereum address format',
          code: 'INVALID_ADDRESS'
        });
      }
    }
  }

  if (privateKey !== undefined) {
    if (typeof privateKey !== 'string' || privateKey.length < 32 || privateKey.length > 128) {
      return res.status(400).json({
        success: false,
        message: 'Invalid private key format',
        code: 'INVALID_PRIVATE_KEY'
      });
    }
  }

  if (name !== undefined) {
    if (typeof name !== 'string' || name.length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Invalid wallet name: max 100 characters',
        code: 'INVALID_NAME'
      });
    }
  }

  next();
};

const validateAuthInput = (req, res, next) => {
  const { email, password, username } = req.body;

  if (email !== undefined) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (typeof email !== 'string' || !emailRegex.test(email) || email.length > 254) {
      return res.status(400).json({
        success: false,
        message: 'Invalid email format',
        code: 'INVALID_EMAIL'
      });
    }
  }

  if (password !== undefined) {
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters',
        code: 'INVALID_PASSWORD'
      });
    }
  }

  if (username !== undefined) {
    const usernameRegex = /^[a-zA-Z0-9_]{3,30}$/;
    if (typeof username !== 'string' || !usernameRegex.test(username)) {
      return res.status(400).json({
        success: false,
        message: 'Username must be 3-30 alphanumeric characters',
        code: 'INVALID_USERNAME'
      });
    }
  }

  next();
};

const validateQueryParams = (req, res, next) => {
  const { limit, offset, chain, walletId, tokenAddress } = req.query;

  if (limit !== undefined) {
    const num = parseInt(limit, 10);
    if (isNaN(num) || num < 1 || num > 100) {
      return res.status(400).json({
        success: false,
        message: 'Limit must be between 1 and 100',
        code: 'INVALID_LIMIT'
      });
    }
  }

  if (offset !== undefined) {
    const num = parseInt(offset, 10);
    if (isNaN(num) || num < 0) {
      return res.status(400).json({
        success: false,
        message: 'Offset must be a non-negative number',
        code: 'INVALID_OFFSET'
      });
    }
  }

  if (chain !== undefined && !validateChain(chain)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid chain parameter',
      code: 'INVALID_CHAIN'
    });
  }

  if (walletId !== undefined && !validateMongoId(walletId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid wallet ID parameter',
      code: 'INVALID_WALLET_ID'
    });
  }

  if (tokenAddress !== undefined && !validateEthereumAddress(tokenAddress) && !validateSolanaAddress(tokenAddress)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid token address parameter',
      code: 'INVALID_TOKEN_ADDRESS'
    });
  }

  next();
};

const noCache = (req, res, next) => {
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0',
    'Surrogate-Control': 'no-store'
  });
  next();
};

module.exports = {
  sanitizeRequest,
  sanitizeString,
  sanitizeObject,
  validateTransactionInput,
  validateSellInput,
  validateBroadcastInput,
  validateWalletInput,
  validateAuthInput,
  validateQueryParams,
  validateChain,
  validateAmount,
  validateSlippage,
  validateHexString,
  validateMongoId,
  validatePercent,
  noCache,
  SUPPORTED_CHAINS,
  EVM_CHAINS,
};
