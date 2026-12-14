const SENSITIVE_KEYS = [
  'password',
  'privateKey',
  'private_key',
  'encryptedPrivateKey',
  'secret',
  'token',
  'apiKey',
  'api_key',
  'authTag',
  'salt',
  'iv',
  'encrypted',
  'mnemonic',
  'seed',
];

const SENSITIVE_PATTERNS = [
  /0x[a-fA-F0-9]{64}/g,
  /Bearer\s+[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_.+/=]*/gi,
  /eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_.+/=]*/g,
];

const isProduction = process.env.NODE_ENV === 'production';

const sanitizeValue = (value, key = '') => {
  if (value === null || value === undefined) return value;

  const keyLower = key.toLowerCase();
  if (SENSITIVE_KEYS.some(sk => keyLower.includes(sk.toLowerCase()))) {
    return '[REDACTED]';
  }

  if (typeof value === 'string') {
    let sanitized = value;
    for (const pattern of SENSITIVE_PATTERNS) {
      sanitized = sanitized.replace(pattern, '[REDACTED]');
    }
    if (sanitized.length > 200) {
      sanitized = sanitized.substring(0, 200) + '...[truncated]';
    }
    return sanitized;
  }

  if (Array.isArray(value)) {
    return value.map((item, idx) => sanitizeValue(item, `${key}[${idx}]`));
  }

  if (typeof value === 'object') {
    const sanitized = {};
    for (const [k, v] of Object.entries(value)) {
      sanitized[k] = sanitizeValue(v, k);
    }
    return sanitized;
  }

  return value;
};

const formatMessage = (level, message, data) => {
  const timestamp = new Date().toISOString();
  const prefix = `[${timestamp}] [${level}]`;

  if (data !== undefined) {
    const sanitizedData = sanitizeValue(data);
    return `${prefix} ${message} ${JSON.stringify(sanitizedData)}`;
  }

  return `${prefix} ${message}`;
};

const logger = {
  info: (message, data) => {
    console.log(formatMessage('INFO', message, data));
  },

  warn: (message, data) => {
    console.warn(formatMessage('WARN', message, data));
  },

  error: (message, error) => {
    const errorInfo = error ? {
      message: error.message,
      code: error.code,
      ...(isProduction ? {} : { stack: error.stack })
    } : undefined;
    console.error(formatMessage('ERROR', message, errorInfo));
  },

  debug: (message, data) => {
    if (!isProduction) {
      console.log(formatMessage('DEBUG', message, data));
    }
  },

  tx: (action, details) => {
    const safeDetails = {
      chain: details.chain,
      type: details.type,
      tokenAddress: details.tokenAddress,
      amount: details.amount,
      txHash: details.txHash,
      status: details.status,
      walletAddress: details.walletAddress ?
        `${details.walletAddress.substring(0, 6)}...${details.walletAddress.slice(-4)}` : undefined,
    };
    console.log(formatMessage('TX', action, safeDetails));
  },

  auth: (action, details) => {
    const safeDetails = {
      userId: details.userId,
      email: details.email ? `${details.email.substring(0, 3)}***@***` : undefined,
      action: details.action,
      success: details.success,
    };
    console.log(formatMessage('AUTH', action, safeDetails));
  },

  admin: (action, details) => {
    const safeDetails = {
      adminId: details.adminId,
      adminEmail: details.adminEmail ? `${details.adminEmail.substring(0, 3)}***@***` : undefined,
      targetUserId: details.targetUserId,
      action: action,
      changes: details.changes,
      ip: details.ip,
      timestamp: new Date().toISOString(),
    };
    console.log(formatMessage('ADMIN_AUDIT', action, safeDetails));
  },

  security: (event, details) => {
    const safeDetails = {
      event: event,
      ip: details.ip,
      userId: details.userId,
      reason: details.reason,
      timestamp: new Date().toISOString(),
    };
    console.warn(formatMessage('SECURITY', event, safeDetails));
  },
};

module.exports = logger;
