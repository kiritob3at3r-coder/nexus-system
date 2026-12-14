const Wallet = require('../models/Wallet');
const User = require('../models/User');
const Order = require('../models/Order');
const ethers = require('ethers');
const nacl = require('tweetnacl');
const bs58 = require('bs58');
const balanceService = require('../services/balanceService');
const logger = require('../utils/logger');
const { encryptPrivateKey, decryptPrivateKey } = require('../utils/encryption');

// Simple address validation (works for both v5 and v6)
const isValidEthereumAddress = (address) => {
  return /^0x[a-fA-F0-9]{40}$/.test(address);
};

// Solana address validation (base58, 32-44 chars)
const isValidSolanaAddress = (address) => {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address);
};

const verifyWalletOwnership = (address, signature, message) => {
  try {
    // Attempt actual EVM signature verification using ethers.verifyMessage
    // This recovers the signer address from an EIP-191 signed message
    if (/^0x[a-fA-F0-9]{40}$/.test(address)) {
      try {
        const recoveredAddress = ethers.verifyMessage(message, signature);
        if (recoveredAddress.toLowerCase() === address.toLowerCase()) {
          return true;
        }
        logger.warn('Signature address mismatch', { expected: address, recovered: recoveredAddress });
        return false;
      } catch (sigError) {
        // If ethers.verifyMessage fails, signature is invalid
        logger.warn('EVM signature verification failed', { error: sigError.message });
        return false;
      }
    }

    // For non-EVM addresses, reject — server-side import should be used instead
    logger.warn('Non-EVM signature verification not supported, use server-side import');
    return false;
  } catch (error) {
    logger.error('Signature verification error', error);
    return false;
  }
};

// ============ GENERATE WALLET ============
const generateWallet = async (req, res) => {
  try {
    const { name, type, masterPassword } = req.body;
    const userId = req.user._id;

    if (!name || !type) {
      return res.status(400).json({
        success: false,
        message: 'Name and type are required'
      });
    }

    if (!['EVM', 'SOLANA'].includes(type)) {
      return res.status(400).json({
        success: false,
        message: 'Type must be EVM or SOLANA'
      });
    }

    if (!masterPassword) {
      return res.status(400).json({
        success: false,
        message: 'Master password is required for wallet generation'
      });
    }

    let address, privateKey;

    if (type === 'EVM') {
      // Generate EVM wallet using ethers
      const wallet = ethers.Wallet.createRandom();
      address = wallet.address;
      privateKey = wallet.privateKey;
      logger.info('EVM wallet generated', { addressPrefix: address.substring(0, 10) });
    } else if (type === 'SOLANA') {
      // Generate Solana wallet using ed25519 (tweetnacl)
      // This creates a proper 64-byte keypair (32-byte secret + 32-byte public)
      const keypair = nacl.sign.keyPair();
      
      // Solana private key is the full 64-byte keypair encoded in base58
      // This is what Phantom/Solflare expect
      privateKey = bs58.encode(Buffer.from(keypair.secretKey));
      
      // Solana address (public key) is 32 bytes encoded in base58
      address = bs58.encode(Buffer.from(keypair.publicKey));

      logger.info('Solana wallet generated', { addressPrefix: address.substring(0, 10) });
    }

    // Encrypt the private key
    const encryptedData = encryptPrivateKey(privateKey, masterPassword);

    // Check if this is the first wallet
    const walletCount = await Wallet.countDocuments({ userId });
    const isPrimary = walletCount === 0;

    // Create wallet in database
    const wallet = new Wallet({
      userId,
      name,
      type,
      address: type === 'EVM' ? address.toLowerCase() : address,
      encryptedPrivateKey: encryptedData,
      isActive: true,
      isPrimary,
      cachedBalances: {
        ethereum: [],
        base: [],
        arbitrum: [],
        polygon: [],
        avalanche: [],
        bsc: [],
        solana: []
      }
    });

    await wallet.save();

    // Return wallet data (without sensitive fields) but include the private key once for user to backup
    const walletData = wallet.toJSON(); // strips encryptedPrivateKey + orderAuth

    res.status(201).json({
      success: true,
      message: 'Wallet generated successfully',
      wallet: walletData,
      // IMPORTANT: Return private key ONLY on generation for user backup
      // This is the only time the unencrypted key is returned
      generatedKey: {
        privateKey: privateKey,
        warning: 'SAVE THIS KEY SECURELY! It will not be shown again.'
      }
    });

  } catch (error) {
    logger.error('Generate wallet failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to generate wallet',
    });
  }
};

// ============ ADD WALLET ============
const addWallet = async (req, res) => {
  try {
    const { name, type, address, privateKey, password, encryptedPrivateKey, masterPassword, signature } = req.body;
    const userId = req.user._id;

    if (!name || !type) {
      return res.status(400).json({
        success: false,
        message: 'Name and type are required'
      });
    }

    if (!['EVM', 'SOLANA'].includes(type)) {
      return res.status(400).json({
        success: false,
        message: 'Type must be EVM or SOLANA'
      });
    }

    // ===== NEW: Server-side import with raw private key =====
    let walletAddress = address;
    let encryptedData = null;

    if (privateKey && password) {
      // Server-side import: validate key and derive address
      if (type === 'EVM') {
        // Normalize private key - add 0x if missing
        let normalizedKey = privateKey.trim();
        if (!normalizedKey.startsWith('0x')) {
          normalizedKey = '0x' + normalizedKey;
        }

        // Validate format
        if (!/^0x[a-fA-F0-9]{64}$/.test(normalizedKey)) {
          return res.status(400).json({
            success: false,
            message: 'Invalid EVM private key format (must be 64 hex characters)'
          });
        }

        // Derive address from private key
        try {
          const wallet = new ethers.Wallet(normalizedKey);
          const derivedAddress = wallet.address.toLowerCase();

          // If address provided, verify it matches
          if (walletAddress) {
            if (walletAddress.toLowerCase() !== derivedAddress) {
              return res.status(400).json({
                success: false,
                message: `Address mismatch: key derives ${derivedAddress}`
              });
            }
          } else {
            walletAddress = derivedAddress;
          }

          // Encrypt the private key server-side
          encryptedData = encryptPrivateKey(normalizedKey, password);
          logger.info('EVM wallet imported');
        } catch (err) {
          return res.status(400).json({
            success: false,
            message: 'Invalid private key'
          });
        }
      } else if (type === 'SOLANA') {
        // For Solana, validate private key and derive address
        if (privateKey.length < 32) {
          return res.status(400).json({
            success: false,
            message: 'Invalid Solana private key format'
          });
        }

        // Derive public key from private key and verify address match
        try {
          const keyBytes = bs58.decode(privateKey);
          // Solana keypair: 64 bytes (32 secret + 32 public), or just 32 bytes (secret only)
          let publicKeyBytes;
          if (keyBytes.length === 64) {
            publicKeyBytes = keyBytes.slice(32);
          } else if (keyBytes.length === 32) {
            const keypair = nacl.sign.keyPair.fromSeed(keyBytes);
            publicKeyBytes = keypair.publicKey;
          } else {
            return res.status(400).json({ success: false, message: 'Invalid Solana private key length' });
          }
          const derivedAddress = bs58.encode(Buffer.from(publicKeyBytes));

          if (walletAddress) {
            if (walletAddress !== derivedAddress) {
              return res.status(400).json({
                success: false,
                message: `Address mismatch: key derives ${derivedAddress}`
              });
            }
          } else {
            walletAddress = derivedAddress;
          }
        } catch (err) {
          return res.status(400).json({ success: false, message: 'Invalid Solana private key' });
        }

        encryptedData = encryptPrivateKey(privateKey, password);
        logger.info('Solana wallet imported');
      }
    } else if (encryptedPrivateKey) {
      // Legacy: client-side encrypted data
      if (encryptedPrivateKey.encrypted && encryptedPrivateKey.iv && encryptedPrivateKey.salt && encryptedPrivateKey.authTag) {
        encryptedData = encryptedPrivateKey;
      } else if (masterPassword) {
        try {
          encryptedData = encryptPrivateKey(encryptedPrivateKey, masterPassword);
        } catch (error) {
          return res.status(400).json({
            success: false,
            message: 'Failed to encrypt private key'
          });
        }
      }
    }

    if (!walletAddress) {
      return res.status(400).json({
        success: false,
        message: 'Address is required'
      });
    }

    // Validate address format
    if (type === 'EVM') {
      if (!isValidEthereumAddress(walletAddress)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid Ethereum address format (must be 0x + 40 hex chars)'
        });
      }
    } else if (type === 'SOLANA') {
      if (!isValidSolanaAddress(walletAddress)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid Solana address format (must be 32-44 base58 characters)'
        });
      }
    }

    const normalizedAddress = type === 'EVM' ? walletAddress.toLowerCase() : walletAddress;
    const existingWallet = await Wallet.findOne({ userId, address: normalizedAddress });
    if (existingWallet) {
      return res.status(409).json({
        success: false,
        message: 'Wallet already exists for this address'
      });
    }

    // Skip signature verification for server-side imports
    if (!privateKey && encryptedPrivateKey && signature) {
      const message = `Verify wallet ownership for ${walletAddress}`;
      const isValid = verifyWalletOwnership(walletAddress, signature, message);
      if (!isValid) {
        return res.status(401).json({
          success: false,
          message: 'Invalid wallet signature'
        });
      }
    }

    const walletCount = await Wallet.countDocuments({ userId });
    const isPrimary = walletCount === 0;

    const wallet = new Wallet({
      userId,
      name,
      type,
      address: normalizedAddress,
      encryptedPrivateKey: encryptedData,
      isActive: true,
      isPrimary,
      cachedBalances: {
        ethereum: [],
        base: [],
        arbitrum: [],
        polygon: [],
        avalanche: [],
        bsc: [],
        solana: []
      }
    });

    await wallet.save();
    const walletData = wallet.toJSON(); // strips encryptedPrivateKey + orderAuth

    res.status(201).json({
      success: true,
      message: 'Wallet added successfully',
      wallet: walletData
    });
  } catch (error) {
    logger.error('Add wallet failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to add wallet',
    });
  }
};

// ============ LIST WALLETS ============
const listWallets = async (req, res) => {
  try {
    const userId = req.user._id;
    const wallets = await Wallet.find({ userId }).select('-encryptedPrivateKey');
    // Add orderAuthorized boolean (orderAuth is stripped by toJSON/select)
    const walletsWithAuth = wallets.map(w => {
      const obj = w.toObject();
      obj.orderAuthorized = !!(w.orderAuth && w.orderAuth.encrypted);
      delete obj.orderAuth;
      return obj;
    });
    res.status(200).json({
      success: true,
      count: walletsWithAuth.length,
      wallets: walletsWithAuth
    });
  } catch (error) {
    logger.error('List wallets failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to list wallets',
    });
  }
};

// ============ GET WALLET ============
const getWallet = async (req, res) => {
  try {
    const { walletId } = req.params;
    const userId = req.user._id;

    const wallet = await Wallet.findOne({ _id: walletId, userId }).select('-encryptedPrivateKey');
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    const walletObj = wallet.toObject();
    walletObj.orderAuthorized = !!(wallet.orderAuth && wallet.orderAuth.encrypted);
    delete walletObj.orderAuth;

    res.status(200).json({
      success: true,
      wallet: walletObj
    });
  } catch (error) {
    logger.error('Get wallet failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get wallet',
    });
  }
};

// ============ GET WALLET PRIVATE KEY ============
// SECURITY: This endpoint decrypts and returns the private key
// Only accessible with valid JWT + rate limited + audit logged
const getWalletPrivateKey = async (req, res) => {
  try {
    const { walletId } = req.params;
    const { masterPassword } = req.body; // Password in request body (not query params)
    const userId = req.user._id;

    if (!masterPassword) {
      return res.status(400).json({
        success: false,
        message: 'Master password is required'
      });
    }

    // Find wallet and verify ownership
    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) {
      // Don't reveal if wallet exists or not for security
      return res.status(404).json({
        success: false,
        message: 'Wallet not found or access denied'
      });
    }

    // Check if encrypted private key exists
    if (!wallet.encryptedPrivateKey || !wallet.encryptedPrivateKey.encrypted) {
      return res.status(404).json({
        success: false,
        message: 'No private key stored for this wallet'
      });
    }

    // Log this sensitive action for audit trail
    logger.auth('private-key-access', { walletId, userId });

    try {
      // Decrypt the private key using the master password
      const decryptedKey = decryptPrivateKey(wallet.encryptedPrivateKey, masterPassword);
      
      // Return the decrypted private key
      // SECURITY: This is transmitted over HTTPS
      res.status(200).json({
        success: true,
        privateKey: decryptedKey,
        warning: 'This key grants full access to your wallet. Never share it!'
      });
    } catch (decryptError) {
      return res.status(401).json({
        success: false,
        message: 'Incorrect password or corrupted data'
      });
    }
  } catch (error) {
    logger.error('Get wallet private key failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve private key',
    });
  }
};

// ============ UPDATE WALLET ============
const updateWallet = async (req, res) => {
  try {
    const { walletId } = req.params;
    const { name, notes } = req.body;
    const userId = req.user._id;

    const updateData = {};
    if (name) updateData.name = name;
    if (notes !== undefined) updateData.notes = notes;

    const wallet = await Wallet.findOneAndUpdate({ _id: walletId, userId }, updateData, { new: true }).select('-encryptedPrivateKey');
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Wallet updated successfully',
      wallet
    });
  } catch (error) {
    logger.error('Update wallet failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update wallet',
    });
  }
};

// ============ DELETE WALLET ============
const deleteWallet = async (req, res) => {
  try {
    const { walletId } = req.params;
    const userId = req.user._id;

    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    if (wallet.isPrimary) {
      const walletCount = await Wallet.countDocuments({ userId });
      if (walletCount === 1) {
        return res.status(400).json({
          success: false,
          message: 'Cannot delete the only wallet. Add another wallet first.'
        });
      }
      await Wallet.findOneAndUpdate({ userId, _id: { $ne: walletId } }, { isPrimary: true });
    }

    // Cancel all active orders for this wallet before deleting
    const cancelledOrders = await Order.updateMany(
      { walletId, status: { $in: ['active', 'executing'] } },
      { $set: { status: 'cancelled', executionError: 'Wallet deleted — order auto-cancelled' } }
    );
    if (cancelledOrders.modifiedCount > 0) {
      logger.info('Auto-cancelled orders on wallet delete', { walletId, cancelled: cancelledOrders.modifiedCount });
    }

    await Wallet.deleteOne({ _id: walletId });
    res.status(200).json({
      success: true,
      message: 'Wallet deleted successfully'
    });
  } catch (error) {
    logger.error('Delete wallet failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to delete wallet',
    });
  }
};

// ============ SWITCH WALLET ============
const switchWallet = async (req, res) => {
  try {
    const { walletId } = req.body;
    const userId = req.user._id;

    // Atomic switch: unset all primaries then set the target in one flow
    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    await Wallet.updateMany({ userId, _id: { $ne: walletId } }, { isPrimary: false });
    await Wallet.updateOne({ _id: walletId, userId }, { isPrimary: true });

    const walletObj = wallet.toJSON(); // toJSON strips encryptedPrivateKey + orderAuth
    walletObj.orderAuthorized = !!(wallet.orderAuth && wallet.orderAuth.encrypted);

    res.status(200).json({
      success: true,
      message: 'Primary wallet switched successfully',
      wallet: walletObj
    });
  } catch (error) {
    logger.error('Switch wallet failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to switch wallet',
    });
  }
};

// ============ GET WALLET BALANCE ============
const getWalletBalance = async (req, res) => {
  try {
    const { walletId } = req.params;
    const { forceRefresh } = req.query;
    const userId = req.user._id;

    const wallet = await Wallet.findOne({ _id: walletId, userId }).select('-encryptedPrivateKey');
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    // Get balance with caching
    const balance = await balanceService.getWalletBalanceWithCache(
      wallet,
      forceRefresh === 'true'
    );

    res.status(200).json({
      success: true,
      wallet: {
        id: wallet._id,
        name: wallet.name,
        address: wallet.address,
        type: wallet.type,
        chainBalances: balance.chainBalances,
        totalUsdValue: balance.totalUsdValue,
        cached: balance.cached,
        cacheExpiry: balance.cacheExpiry,
        lastUpdated: balance.lastUpdated,
        error: balance.error || undefined
      }
    });
  } catch (error) {
    logger.error('Get wallet balance failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch wallet balance',
    });
  }
};

// ============ VERIFY WALLET ============
const verifyWallet = async (req, res) => {
  try {
    const { address, signature, message } = req.body;

    if (!address || !signature || !message) {
      return res.status(400).json({
        success: false,
        message: 'Address, signature, and message are required'
      });
    }

    const isValid = verifyWalletOwnership(address, signature, message);
    if (!isValid) {
      return res.status(401).json({
        success: false,
        message: 'Invalid signature'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Wallet verified successfully',
      verified: true,
      address: address.toLowerCase()
    });
  } catch (error) {
    logger.error('Verify wallet failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to verify wallet',
    });
  }
};

// ============ AUTHORIZE WALLET FOR ORDERS ============
// Stores encrypted password on wallet so future orders don't require password
const authorizeWalletForOrders = async (req, res) => {
  try {
    const { walletId } = req.params;
    const { password } = req.body;
    const userId = req.user._id;

    if (!password) {
      return res.status(400).json({
        success: false,
        message: 'Password is required'
      });
    }

    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    // Verify password by attempting to decrypt the private key
    try {
      decryptPrivateKey(wallet.encryptedPrivateKey, password);
    } catch (decryptError) {
      return res.status(401).json({
        success: false,
        message: 'Wrong password'
      });
    }

    // Encrypt password with ORDER_ENCRYPTION_KEY (same as order encryptedPassword)
    const encryptedPassword = Order.encryptPassword(password);
    wallet.orderAuth = encryptedPassword;
    await wallet.save();

    logger.info('Wallet authorized for orders', { walletId, userId });

    res.status(200).json({
      success: true,
      authorized: true
    });
  } catch (error) {
    logger.error('Authorize wallet for orders failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to authorize wallet',
    });
  }
};

// ============ REVOKE WALLET ORDER AUTHORIZATION ============
const revokeWalletOrders = async (req, res) => {
  try {
    const { walletId } = req.params;
    const userId = req.user._id;

    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found'
      });
    }

    wallet.orderAuth = undefined;
    await wallet.save();

    logger.info('Wallet order authorization revoked', { walletId, userId });

    res.status(200).json({
      success: true,
      authorized: false
    });
  } catch (error) {
    logger.error('Revoke wallet orders failed', error);
    res.status(500).json({
      success: false,
      message: 'Failed to revoke authorization',
    });
  }
};

module.exports = {
  addWallet,
  generateWallet,
  listWallets,
  getWallet,
  getWalletPrivateKey,
  updateWallet,
  deleteWallet,
  switchWallet,
  getWalletBalance,
  verifyWallet,
  authorizeWalletForOrders,
  revokeWalletOrders,
  // Re-export from shared utility for backwards compatibility
  encryptPrivateKey,
  decryptPrivateKey,
  verifyWalletOwnership
};