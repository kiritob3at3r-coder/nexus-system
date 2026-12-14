const logger = require('../utils/logger');

// ── Chain ID normalization for GMGN ──────────────────────────────
const CHAIN_MAP = {
  solana: 'sol',
  ethereum: 'eth',
  base: 'base',
  bsc: 'bsc',
  avalanche: 'avax',
};

// ── VIP influencer set ───────────────────────────────────────────
const VIP_HANDLES = new Set([
  'elonmusk', 'realdonaldtrump', 'vitalikbuterin', 'caboringcz',
  'justinsuntron', 'brian_armstrong', 'rajgokal', 'blknoiz06',
  'ansem', 'zachxbt', 'muststopmurad', 'inversebrah', '0xmert_', 'hsaka_',
]);

const VIP_LABELS = {
  elonmusk: 'CEO Tesla/X',
  realdonaldtrump: 'President USA',
  vitalikbuterin: 'Ethereum Co-founder',
  caboringcz: 'Binance Founder',
  justinsuntron: 'TRON Founder',
  brian_armstrong: 'Coinbase CEO',
  rajgokal: 'Solana Co-founder',
  blknoiz06: 'KOL',
  ansem: 'KOL',
  zachxbt: 'On-chain Investigator',
  muststopmurad: 'KOL',
  inversebrah: 'KOL',
  '0xmert_': 'Helius CEO',
  hsaka_: 'KOL',
};

// ── Cached FrontRun module ───────────────────────────────────────
let _frontrunModule = undefined; // undefined = not loaded, null = failed

async function getFrontrunModule() {
  if (_frontrunModule !== undefined) return _frontrunModule;
  try {
    _frontrunModule = await import('/home/arisedev/frontrun/frontrun.js');
    logger.info('[enrichment] FrontRun module loaded');
    return _frontrunModule;
  } catch (err) {
    logger.warn('[enrichment] FrontRun module failed to load — smart followers disabled', err.message);
    _frontrunModule = null;
    return null;
  }
}

// ── GMGN fetch ───────────────────────────────────────────────────
async function fetchGmgnData(chainId, tokenAddress) {
  if (!chainId || !tokenAddress) return null;

  const chain = CHAIN_MAP[chainId.toLowerCase()];
  if (!chain) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);

  try {
    const res = await fetch(
      `http://127.0.0.1:3003/gmgn/token/${chain}/${tokenAddress}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);

    if (!res.ok) return null;

    const data = await res.json();
    if (!data || data.error) return null;

    return {
      top10Pct: data.top10Pct ?? null,
      devPct: data.devPct ?? null,
      holders: data.holders ?? null,
      sniperCount: data.sniperCount ?? 0,
      sniperPct: data.sniperPct ?? 0,
      insiderCount: data.insiderCount ?? 0,
      insiderPct: data.insiderPct ?? 0,
      smartMoneyBuys: data.smartMoneyBuys ?? 0,
      blueChipCount: data.blueChipCount ?? 0,
      ratTraderCount: data.ratTraderCount ?? 0,
      phishingPct: data.phishingPct ?? null,
      // Security / contract fields
      dexPaid: data.dexPaid ?? null,
      isHoneypot: data.isHoneypot ?? null,
      verified: data.verified ?? null,
      renounced: data.renounced ?? null,
      locked: data.locked ?? null,
    };
  } catch (err) {
    clearTimeout(timer);
    if (err.name !== 'AbortError') {
      logger.warn('[enrichment] GMGN fetch failed:', err.message);
    } else {
      logger.warn('[enrichment] GMGN fetch timed out (6s)');
    }
    return null;
  }
}

// ── FrontRun smart followers fetch ───────────────────────────────
async function fetchSmartFollowers(twitterHandle) {
  if (!twitterHandle) return null;
  if (!process.env.FRONTRUN_COOKIE) return null;

  const mod = await getFrontrunModule();
  if (!mod) return null;

  try {
    const result = await Promise.race([
      mod.smartFollowers(twitterHandle),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 8000)),
    ]);

    if (!result || !result.followers) return null;

    // Top 5 smart followers for prompt
    const topFollowers = result.followers.slice(0, 5).map(f => ({
      username: f.username,
      label: f.label || 'Notable',
      followers: f.followers || 0,
    }));

    // Check for VIP connections
    const vipConnections = result.followers
      .filter(f => VIP_HANDLES.has(f.username?.toLowerCase()))
      .map(f => ({
        username: f.username,
        label: VIP_LABELS[f.username?.toLowerCase()] || f.label || 'VIP',
      }));

    return {
      count: result.count || result.followers.length,
      topFollowers,
      vipConnections,
    };
  } catch (err) {
    logger.warn('[enrichment] FrontRun smart followers failed:', err.message);
    return null;
  }
}

// ── Main enrichment function ─────────────────────────────────────
async function enrichTokenData(tokenData) {
  const chainId = tokenData?.chainId || tokenData?.chain || null;
  const tokenAddress = tokenData?.baseToken?.address || tokenData?.address || null;

  // Extract twitter handle
  const socials = tokenData?.info?.socials || [];
  const twitterUrl = socials.find(s => s.type === 'twitter')?.url || '';
  const twitterHandle = twitterUrl
    ? twitterUrl.replace('https://twitter.com/', '').replace('https://x.com/', '').split('/')[0]
    : null;

  const [gmgn, smartFollowers] = await Promise.all([
    fetchGmgnData(chainId, tokenAddress),
    fetchSmartFollowers(twitterHandle),
  ]);

  return { gmgn, smartFollowers };
}

// ── Prompt formatting helpers ────────────────────────────────────
function formatNumber(n) {
  if (n === null || n === undefined) return '?';
  if (typeof n === 'number') return n.toLocaleString();
  return String(n);
}

function formatGmgnForPrompt(gmgn) {
  if (!gmgn) return '';
  const lines = [];

  // Holder metrics line
  const holderParts = [];
  if (gmgn.holders != null) holderParts.push(`Holders: ${formatNumber(gmgn.holders)}`);
  if (gmgn.top10Pct != null) holderParts.push(`Top10: ${gmgn.top10Pct}%`);
  if (gmgn.devPct != null) holderParts.push(`Dev: ${gmgn.devPct}%`);
  if (gmgn.sniperCount) holderParts.push(`Snipers: ${gmgn.sniperCount} (${gmgn.sniperPct}%)`);
  if (gmgn.insiderCount) holderParts.push(`Insiders: ${gmgn.insiderCount} (${gmgn.insiderPct}%)`);
  if (gmgn.phishingPct != null) holderParts.push(`Phishing: ${gmgn.phishingPct}%`);
  if (gmgn.smartMoneyBuys) holderParts.push(`Smart Money Buys: ${gmgn.smartMoneyBuys}`);
  if (gmgn.blueChipCount) holderParts.push(`Blue Chip: ${gmgn.blueChipCount}`);
  if (gmgn.ratTraderCount) holderParts.push(`Rat Traders: ${gmgn.ratTraderCount}`);
  if (holderParts.length) lines.push(`HOLDER DATA (GMGN): ${holderParts.join(' | ')}`);

  // Security / contract line
  const secParts = [];
  if (gmgn.verified != null) secParts.push(`Verified: ${gmgn.verified ? '✅' : '❌'}`);
  if (gmgn.renounced != null) secParts.push(`Renounced: ${gmgn.renounced ? '✅' : '❌'}`);
  if (gmgn.locked != null) secParts.push(`LP: ${gmgn.locked === 'burned' ? '🔥 Burned' : gmgn.locked === 'locked' ? '🔒 Locked' : '⚠️ Unlocked'}`);
  if (gmgn.isHoneypot != null) secParts.push(`Honeypot: ${gmgn.isHoneypot ? '🚨 YES' : '✅ No'}`);
  if (gmgn.dexPaid != null) secParts.push(`Dex Paid: ${gmgn.dexPaid ? '✅' : '❌ Unpaid'}`);
  if (secParts.length) lines.push(`CONTRACT SECURITY (GMGN): ${secParts.join(' | ')}`);

  return lines.join('\n');
}

function formatSmartFollowersForPrompt(sf) {
  if (!sf) return '';
  let lines = [`SMART FOLLOWERS (FrontRun): ${sf.count} smart followers detected`];

  if (sf.topFollowers?.length) {
    const top = sf.topFollowers.map(f => {
      const fCount = f.followers >= 1000 ? `${(f.followers / 1000).toFixed(0)}K` : f.followers;
      return `@${f.username} (${f.label}, ${fCount} followers)`;
    }).join(', ');
    lines.push(`Top: ${top}`);
  }

  if (sf.vipConnections?.length) {
    const vips = sf.vipConnections.map(v => `@${v.username} (${v.label})`).join(', ');
    lines.push(`🔥 VIP CONNECTIONS: ${vips}`);
  }

  return lines.join('\n');
}

module.exports = {
  enrichTokenData,
  fetchGmgnData,
  fetchSmartFollowers,
  formatGmgnForPrompt,
  formatSmartFollowersForPrompt,
};
