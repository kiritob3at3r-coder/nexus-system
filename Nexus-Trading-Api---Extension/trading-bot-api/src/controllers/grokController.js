const User = require('../models/User');
const logger = require('../utils/logger');
const crypto = require('crypto');
const { enrichTokenData, formatGmgnForPrompt, formatSmartFollowersForPrompt } = require('../services/tokenEnrichmentService');

// Encryption key for API keys (should be in env in production)
const ENCRYPTION_KEY = process.env.GROK_ENCRYPTION_KEY || process.env.JWT_SECRET.substring(0, 32).padEnd(32, '0');
const IV_LENGTH = 16;

// Encrypt API key
function encryptApiKey(text) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(ENCRYPTION_KEY), iv);
  let encrypted = cipher.update(text);
  encrypted = Buffer.concat([encrypted, cipher.final()]);
  return iv.toString('hex') + ':' + encrypted.toString('hex');
}

// Decrypt API key
function decryptApiKey(text) {
  const parts = text.split(':');
  const iv = Buffer.from(parts.shift(), 'hex');
  const encryptedText = Buffer.from(parts.join(':'), 'hex');
  const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.from(ENCRYPTION_KEY), iv);
  let decrypted = decipher.update(encryptedText);
  decrypted = Buffer.concat([decrypted, decipher.final()]);
  return decrypted.toString();
}

// Validate Grok API key by making a test request
async function validateGrokApiKey(apiKey) {
  try {
    const response = await fetch('https://api.x.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'grok-3-mini',
        messages: [{ role: 'user', content: 'test' }],
        max_tokens: 5
      })
    });

    if (response.ok) {
      return { valid: true };
    }

    const error = await response.json().catch(() => ({}));
    return {
      valid: false,
      error: error.error?.message || `API returned ${response.status}`
    };
  } catch (error) {
    return {
      valid: false,
      error: error.message || 'Failed to connect to Grok API'
    };
  }
}

// ============ GET GROK STATUS ============
const getGrokStatus = async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await User.findById(userId).select('grokApiKey');

    res.status(200).json({
      success: true,
      hasApiKey: !!user?.grokApiKey,
      configured: !!user?.grokApiKey
    });
  } catch (error) {
    logger.error('Get Grok status error', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get Grok status',
      error: error.message
    });
  }
};

// ============ SAVE GROK API KEY ============
const saveGrokApiKey = async (req, res) => {
  try {
    const userId = req.user.id;
    const { apiKey } = req.body;

    if (!apiKey || typeof apiKey !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'API key is required'
      });
    }

    // Validate the API key format (Grok keys start with xai-)
    if (!apiKey.startsWith('xai-')) {
      return res.status(400).json({
        success: false,
        message: 'Invalid API key format. Grok API keys start with "xai-"'
      });
    }

    // Test the API key
    const validation = await validateGrokApiKey(apiKey);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        message: validation.error || 'Invalid API key'
      });
    }

    // Encrypt and save
    const encryptedKey = encryptApiKey(apiKey);
    await User.findByIdAndUpdate(userId, { grokApiKey: encryptedKey });

    logger.info('Grok API key saved', { userId });

    res.status(200).json({
      success: true,
      message: 'Grok API key saved successfully'
    });
  } catch (error) {
    logger.error('Save Grok API key error', error);
    res.status(500).json({
      success: false,
      message: 'Failed to save API key',
      error: error.message
    });
  }
};

// ============ REMOVE GROK API KEY ============
const removeGrokApiKey = async (req, res) => {
  try {
    const userId = req.user.id;

    await User.findByIdAndUpdate(userId, { $unset: { grokApiKey: 1 } });

    logger.info('Grok API key removed', { userId });

    res.status(200).json({
      success: true,
      message: 'Grok API key removed'
    });
  } catch (error) {
    logger.error('Remove Grok API key error', error);
    res.status(500).json({
      success: false,
      message: 'Failed to remove API key',
      error: error.message
    });
  }
};

// ============ ANALYZE TOKEN ============
const analyzeToken = async (req, res) => {
  try {
    const userId = req.user.id;
    const { tokenData } = req.body;

    if (!tokenData) {
      return res.status(400).json({
        success: false,
        message: 'Token data is required'
      });
    }

    // Get user's API key
    const user = await User.findById(userId).select('grokApiKey');
    if (!user?.grokApiKey) {
      return res.status(400).json({
        success: false,
        message: 'Grok API key not configured'
      });
    }

    const apiKey = decryptApiKey(user.grokApiKey);

    // Fetch enrichment data (GMGN + FrontRun) in parallel
    const enrichment = await enrichTokenData(tokenData);

    // Build the analysis prompt
    const systemPrompt = buildSystemPrompt(tokenData);
    const userPrompt = buildAnalysisPrompt(tokenData, enrichment);

    // Call Grok API
    const response = await fetch('https://api.x.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'grok-3-mini',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        max_tokens: 800,
        temperature: 0.7
      })
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error?.message || `Grok API error: ${response.status}`);
    }

    const data = await response.json();
    const reply = data.choices?.[0]?.message?.content || 'No response from Grok';

    res.status(200).json({
      success: true,
      message: reply,
      usage: data.usage,
      enrichment: {
        hasGmgn: !!enrichment.gmgn,
        hasSmartFollowers: !!enrichment.smartFollowers
      }
    });
  } catch (error) {
    logger.error('Analyze token error', error);
    res.status(500).json({
      success: false,
      message: 'Failed to analyze token',
      error: error.message
    });
  }
};

// ============ CHAT WITH GROK ============
const chatWithGrok = async (req, res) => {
  try {
    const userId = req.user.id;
    const { message, tokenData, conversationHistory = [] } = req.body;

    if (!message) {
      return res.status(400).json({
        success: false,
        message: 'Message is required'
      });
    }

    // Get user's API key
    const user = await User.findById(userId).select('grokApiKey');
    if (!user?.grokApiKey) {
      return res.status(400).json({
        success: false,
        message: 'Grok API key not configured'
      });
    }

    const apiKey = decryptApiKey(user.grokApiKey);

    // Fetch enrichment data (GMGN cached, so fast on repeat calls)
    const enrichment = tokenData ? await enrichTokenData(tokenData) : { gmgn: null, smartFollowers: null };

    // Build messages array
    const systemPrompt = buildSystemPrompt(tokenData, enrichment);
    const messages = [
      { role: 'system', content: systemPrompt },
      ...conversationHistory.slice(-10), // Keep last 10 messages for context
      { role: 'user', content: message }
    ];

    // Call Grok API
    const response = await fetch('https://api.x.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'grok-3-mini',
        messages,
        max_tokens: 600,
        temperature: 0.7
      })
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error?.message || `Grok API error: ${response.status}`);
    }

    const data = await response.json();
    const reply = data.choices?.[0]?.message?.content || 'No response from Grok';

    res.status(200).json({
      success: true,
      message: reply,
      usage: data.usage
    });
  } catch (error) {
    logger.error('Chat with Grok error', error);
    res.status(500).json({
      success: false,
      message: 'Failed to chat with Grok',
      error: error.message
    });
  }
};

// Build system prompt with token context
function buildSystemPrompt(tokenData, enrichment = null) {
  const tokenName = tokenData?.baseToken?.name || tokenData?.name || 'Unknown Token';
  const tokenSymbol = tokenData?.baseToken?.symbol || tokenData?.symbol || '???';
  const contractAddress = tokenData?.baseToken?.address || tokenData?.address || '';

  let prompt = `You are Nexus, a crypto research assistant powered by Grok AI. You analyze "${tokenName}" (${tokenSymbol}).

STYLE:
- Use emojis: 🚀 bullish, 📉 bearish, ⚠️ warning, ✅ good, ❌ bad, 🔥 trending, 🐋 whales
- Be CONCISE - users want quick info to decide fast
- Short sentences, bullet points preferred
- Don't repeat contract addresses in full - just say "contract" or use first/last 4 chars
- ONLY introduce yourself as Nexus on the FIRST analysis, not on follow-up questions

RULES:
1. ONLY discuss this token - redirect off-topic questions
2. Be objective - show both risks and opportunities
3. Never say "buy" or "sell" - no financial advice
4. Keep responses SHORT - max 150 words for follow-ups
5. Search X for: "${tokenSymbol}", "${tokenName}" for social data
6. If token has official X/Twitter, check their LATEST posts for recent activity/announcements`;

  // Append enrichment context for follow-up chat
  if (enrichment) {
    const gmgnLine = formatGmgnForPrompt(enrichment.gmgn);
    const sfLine = formatSmartFollowersForPrompt(enrichment.smartFollowers);
    if (gmgnLine || sfLine) {
      prompt += `\n\nENRICHED DATA CONTEXT (use when answering follow-up questions about holders, smart money, or token quality):`;
      if (gmgnLine) prompt += `\n${gmgnLine}`;
      if (sfLine) prompt += `\n${sfLine}`;
    }
  }

  return prompt;
}

// Build initial analysis prompt
function buildAnalysisPrompt(tokenData, enrichment = null) {
  const baseToken = tokenData?.baseToken || {};
  const quoteToken = tokenData?.quoteToken || {};
  const priceUsd = tokenData?.priceUsd || 'Unknown';
  const priceNative = tokenData?.priceNative || 'N/A';

  // Price changes
  const priceChange = tokenData?.priceChange || {};
  const priceChange5m = priceChange.m5 !== undefined ? priceChange.m5 : 'N/A';
  const priceChange1h = priceChange.h1 !== undefined ? priceChange.h1 : 'N/A';
  const priceChange6h = priceChange.h6 !== undefined ? priceChange.h6 : 'N/A';
  const priceChange24h = priceChange.h24 !== undefined ? priceChange.h24 : 'N/A';

  // Volume
  const volume = tokenData?.volume || {};
  const volume5m = volume.m5 || 0;
  const volume1h = volume.h1 || 0;
  const volume6h = volume.h6 || 0;
  const volume24h = volume.h24 || 0;

  // Transactions
  const txns = tokenData?.txns || {};
  const txns24h = txns.h24 || {};
  const buys24h = txns24h.buys || 0;
  const sells24h = txns24h.sells || 0;

  // Liquidity
  const liquidity = tokenData?.liquidity || {};
  const liquidityUsd = liquidity.usd || liquidity || 'N/A';

  const marketCap = tokenData?.marketCap || 'N/A';
  const fdv = tokenData?.fdv || 'N/A';
  const chain = tokenData?.chainId || tokenData?.chain || 'Unknown';
  const pairAddress = tokenData?.pairAddress || 'N/A';
  const dexId = tokenData?.dexId || 'Unknown DEX';
  const dexLabels = tokenData?.labels || [];
  const pairCreatedAt = tokenData?.pairCreatedAt ? new Date(tokenData.pairCreatedAt).toISOString() : 'Unknown';

  // Social links
  const info = tokenData?.info || {};
  const websites = info.websites || [];
  const socials = info.socials || [];
  const twitter = socials.find(s => s.type === 'twitter')?.url || 'None';
  const telegram = socials.find(s => s.type === 'telegram')?.url || 'None';
  const websiteList = websites.map(w => `${w.label || 'Website'}: ${w.url}`).join(', ') || 'None';

  const tokenName = baseToken.name || 'Unknown';
  const tokenSymbol = baseToken.symbol || '???';
  const contractAddress = baseToken.address || 'N/A';

  // Calculate token age
  let tokenAge = 'Unknown';
  if (tokenData?.pairCreatedAt) {
    const created = new Date(tokenData.pairCreatedAt);
    const now = new Date();
    const diffMs = now - created;
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    if (diffDays > 0) tokenAge = `${diffDays}d`;
    else if (diffHours > 0) tokenAge = `${diffHours}h`;
    else tokenAge = 'New';
  }

  // Extract Twitter handle if available
  const twitterHandle = twitter !== 'None' ? twitter.replace('https://twitter.com/', '').replace('https://x.com/', '').split('/')[0] : null;

  // Build enrichment data lines
  const gmgnLine = enrichment ? formatGmgnForPrompt(enrichment.gmgn) : '';
  const sfLine = enrichment ? formatSmartFollowersForPrompt(enrichment.smartFollowers) : '';
  const hasHolderData = !!gmgnLine;
  const hasSmartMoney = !!sfLine;
  const hasSecurityData = enrichment?.gmgn && (enrichment.gmgn.verified != null || enrichment.gmgn.renounced != null || enrichment.gmgn.locked != null || enrichment.gmgn.isHoneypot != null);

  // Extra output sections when enrichment data is available
  let extraSections = '';
  if (hasSecurityData) extraSections += `\n🛡️ **Contract**: [1 line - verified/renounced/LP status/honeypot/dex paid assessment]`;
  if (hasHolderData) extraSections += `\n🐋 **Holders**: [1 line - top10%, dev%, snipers/insiders assessment]`;
  if (hasSmartMoney) extraSections += `\n🔗 **Smart Money**: [1 line - smart follower quality + VIP connections]`;

  const maxWords = (hasHolderData || hasSmartMoney || hasSecurityData) ? 280 : 200;

  return `Analyze ${tokenSymbol} on ${chain}. Search X for "${tokenSymbol}" and "${tokenName}".
${twitterHandle ? `Official X: @${twitterHandle} - CHECK THEIR LATEST POSTS for recent activity!` : 'No official X found.'}

DATA: Price $${priceUsd} | 24h: ${priceChange24h}% | Vol: $${formatNumber(volume24h)} | Liq: $${formatNumber(liquidityUsd)} | MCap: $${formatNumber(marketCap)} | Age: ${tokenAge} | Buys/Sells: ${buys24h}/${sells24h}
Socials: ${twitter !== 'None' ? '✅ Twitter' : '❌ No Twitter'} | ${telegram !== 'None' ? '✅ TG' : '❌ No TG'}
${gmgnLine ? `${gmgnLine}\n` : ''}${sfLine ? `${sfLine}\n` : ''}
Give a QUICK analysis (max ${maxWords} words total). Format:

👋 Hey! I'm Nexus (Grok AI). Quick scan on ${tokenSymbol}:

📊 **Stats**: [1 line - price action + volume summary]
📖 **Narrative**: [1-2 lines - what's the story? Any catalyst from KOLs?]
🐦 **X Buzz**: [1 line - sentiment + any notable mentions${twitterHandle ? ` + latest from @${twitterHandle}` : ''}]
⚠️ **Risk**: [🟢Low/🟡Med/🔴High] - [1 line reason]
🎲 **Verdict**: [1 line - legit or sus?]${extraSections}

Keep it SHORT. No full addresses. Users want fast info to decide.`;
}

// Format large numbers
function formatNumber(num) {
  if (!num || num === 'N/A') return 'N/A';
  const n = parseFloat(num);
  if (isNaN(n)) return num;
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(2) + 'K';
  return n.toFixed(2);
}

module.exports = {
  getGrokStatus,
  saveGrokApiKey,
  removeGrokApiKey,
  analyzeToken,
  chatWithGrok
};
