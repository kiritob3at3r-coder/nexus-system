const mongoose = require('mongoose');
const { Transaction, Wallet } = require('../models');
const logger = require('../utils/logger');

// ============ GENERATE TRADING REPORT HTML ============
const generateTradingReport = async (req, res) => {
  try {
    const userId = req.user.id;
    const { walletId, chain, timeframe, type } = req.body;

    // Get wallet(s) for the report
    let wallet = null;
    let wallets = [];
    let isAllWallets = false;

    if (walletId && mongoose.Types.ObjectId.isValid(walletId)) {
      // Single wallet mode
      wallet = await Wallet.findOne({ _id: walletId, userId });
      if (!wallet) {
        return res.status(404).json({
          success: false,
          message: 'Wallet not found'
        });
      }
      wallets = [wallet];
    } else {
      // All wallets mode
      isAllWallets = true;
      wallets = await Wallet.find({ userId }).lean();
      if (wallets.length === 0) {
        return res.status(404).json({
          success: false,
          message: 'No wallets found'
        });
      }
    }

    // Create wallet lookup map for multi-wallet reports
    const walletMap = {};
    wallets.forEach(w => {
      walletMap[w._id.toString()] = w;
    });

    // Calculate date range based on timeframe
    let startDate = null;
    if (timeframe && timeframe !== 'all') {
      const days = parseInt(timeframe);
      startDate = new Date();
      startDate.setDate(startDate.getDate() - days);
    }

    // Build query for transactions
    const query = { userId };
    if (!isAllWallets && walletId) {
      query.walletId = walletId;
    }
    if (chain) query.chain = chain;
    if (type) query.type = type;
    if (startDate) query.createdAt = { $gte: startDate };

    // Fetch all transactions for the report
    const transactions = await Transaction.find(query)
      .sort({ createdAt: -1 })
      .lean();

    // Calculate statistics
    const stats = calculateStats(transactions);
    const insights = calculateInsights(transactions);

    // Generate HTML
    const html = generateHTML({
      wallet: isAllWallets ? null : wallet,
      wallets,
      walletMap,
      isAllWallets,
      transactions,
      stats,
      insights,
      filters: { chain, timeframe, type, startDate }
    });

    res.status(200).json({
      success: true,
      html,
      stats: {
        totalTransactions: transactions.length,
        ...stats
      }
    });

  } catch (error) {
    logger.error('Generate trading report error', { message: error.message, stack: error.stack });
    res.status(500).json({
      success: false,
      message: 'Failed to generate report',
      error: error.message,
      details: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
};

// Convert wei to human-readable amount
function fromWei(value, decimals = 18) {
  if (!value || value === '0') return 0;
  try {
    const str = value.toString();
    const divisor = Math.pow(10, decimals);
    return parseFloat(str) / divisor;
  } catch (e) {
    return 0;
  }
}

// Format number for display
function formatAmount(value, maxDecimals = 6) {
  if (value === 0 || !value) return '0';
  if (value < 0.000001) return value.toExponential(2);
  if (value < 1) return value.toFixed(maxDecimals);
  if (value < 1000) return value.toFixed(4);
  if (value < 1000000) return (value / 1000).toFixed(2) + 'K';
  return (value / 1000000).toFixed(2) + 'M';
}

// Get native token symbol for chain
function getNativeSymbol(chain) {
  const symbols = {
    ethereum: 'ETH',
    base: 'ETH',
    arbitrum: 'ETH',
    polygon: 'MATIC',
    avalanche: 'AVAX',
    bsc: 'BNB',
    solana: 'SOL',
    optimism: 'ETH'
  };
  return symbols[chain] || 'ETH';
}

// Format USD value
function formatUsd(value) {
  if (!value || value === 0) return '$0.00';
  if (value < 0.01) return '<$0.01';
  if (value < 1000) return `$${value.toFixed(2)}`;
  if (value < 1000000) return `$${(value / 1000).toFixed(2)}K`;
  return `$${(value / 1000000).toFixed(2)}M`;
}

// Calculate USD value from native amount if not stored
function getUsdValue(tx, field) {
  if (tx[field] && tx[field] > 0) return tx[field];
  const nativePrice = tx.nativePriceUsd || 0;
  if (nativePrice === 0) return 0;
  if (field === 'amountInUsd') {
    const nativeAmount = fromWei(tx.amountIn, 18);
    return nativeAmount * nativePrice;
  } else if (field === 'amountOutUsd') {
    const nativeAmount = fromWei(tx.amountOut, 18);
    return nativeAmount * nativePrice;
  }
  return 0;
}

// Calculate statistics from transactions
function calculateStats(transactions) {
  const buys = transactions.filter(t => t.type === 'buy');
  const sells = transactions.filter(t => t.type === 'sell');
  const approvals = transactions.filter(t => t.type === 'approve');

  let totalBuyVolumeUsd = 0;
  let totalSellVolumeUsd = 0;
  let totalGasFees = 0;
  let totalApprovalGas = 0;

  buys.forEach(tx => {
    totalBuyVolumeUsd += getUsdValue(tx, 'amountInUsd');
    totalGasFees += tx.gasCostUsd || 0;
  });

  sells.forEach(tx => {
    totalSellVolumeUsd += getUsdValue(tx, 'amountOutUsd');
    totalGasFees += tx.gasCostUsd || 0;
  });

  approvals.forEach(tx => {
    totalApprovalGas += tx.gasCostUsd || 0;
  });

  const realizedPnLUsd = totalSellVolumeUsd - totalBuyVolumeUsd;
  const pnlPercentUsd = totalBuyVolumeUsd > 0 ? ((realizedPnLUsd / totalBuyVolumeUsd) * 100) : 0;

  // Group by chain (only buy/sell)
  const byChain = {};
  transactions.forEach(tx => {
    if (tx.type !== 'buy' && tx.type !== 'sell') return;
    if (!byChain[tx.chain]) {
      byChain[tx.chain] = { buys: 0, sells: 0, volume: 0 };
    }
    if (tx.type === 'buy') {
      byChain[tx.chain].buys++;
      byChain[tx.chain].volume += fromWei(tx.amountIn, 18);
    } else if (tx.type === 'sell') {
      byChain[tx.chain].sells++;
      byChain[tx.chain].volume += fromWei(tx.amountOut, 18);
    }
  });

  return {
    totalBuys: buys.length,
    totalSells: sells.length,
    totalApprovals: approvals.length,
    totalBuyVolumeUsd,
    totalSellVolumeUsd,
    totalGasFees,
    totalApprovalGas,
    realizedPnLUsd,
    pnlPercentUsd,
    byChain
  };
}

// Calculate insights from transactions
function calculateInsights(transactions) {
  const trades = transactions.filter(tx => tx.type === 'buy' || tx.type === 'sell');
  if (trades.length === 0) return [];

  const insights = [];

  // Most active chain
  const chainCounts = {};
  trades.forEach(tx => {
    chainCounts[tx.chain] = (chainCounts[tx.chain] || 0) + 1;
  });
  const mostActiveChain = Object.entries(chainCounts).sort((a, b) => b[1] - a[1])[0];
  if (mostActiveChain) {
    insights.push({
      title: 'Most Active Chain',
      value: mostActiveChain[0].toUpperCase(),
      detail: `${mostActiveChain[1]} transactions`
    });
  }

  // Most traded token
  const tokenCounts = {};
  trades.forEach(tx => {
    const symbol = tx.tokenSymbol || '';
    if (symbol && symbol.length <= 20 && /^[a-zA-Z0-9$]+$/.test(symbol)) {
      tokenCounts[symbol] = (tokenCounts[symbol] || 0) + 1;
    }
  });
  const mostTradedToken = Object.entries(tokenCounts).sort((a, b) => b[1] - a[1])[0];
  if (mostTradedToken) {
    insights.push({
      title: 'Most Traded Token',
      value: mostTradedToken[0],
      detail: `${mostTradedToken[1]} trades`
    });
  }

  // Win rate
  const tokenTrades = {};
  trades.forEach(tx => {
    const key = `${tx.chain}-${tx.tokenAddress}`;
    if (!tokenTrades[key]) {
      tokenTrades[key] = { buyAmount: 0, sellAmount: 0 };
    }
    if (tx.type === 'buy') {
      tokenTrades[key].buyAmount += getUsdValue(tx, 'amountInUsd');
    } else if (tx.type === 'sell') {
      tokenTrades[key].sellAmount += getUsdValue(tx, 'amountOutUsd');
    }
  });

  const completedTrades = Object.values(tokenTrades).filter(t => t.buyAmount > 0 && t.sellAmount > 0);
  if (completedTrades.length > 0) {
    const wins = completedTrades.filter(t => t.sellAmount > t.buyAmount).length;
    const winRate = (wins / completedTrades.length) * 100;
    insights.push({
      title: 'Win Rate',
      value: `${winRate.toFixed(0)}%`,
      detail: `${wins}/${completedTrades.length} profitable`
    });
  }

  return insights;
}

// Sanitize token symbol
function sanitizeSymbol(symbol) {
  if (!symbol) return 'Unknown';
  const clean = symbol.replace(/[^\x20-\x7E]/g, '').trim();
  return clean.length > 0 ? clean.substring(0, 12) : 'Token';
}

// Generate HTML report
function generateHTML({ wallet, wallets, walletMap, isAllWallets, transactions, stats, insights, filters }) {
  const trades = transactions.filter(tx => tx.type === 'buy' || tx.type === 'sell');
  const totalGasCost = stats.totalGasFees + stats.totalApprovalGas;

  // Period text
  let periodText = 'All time';
  if (filters.timeframe && filters.timeframe !== 'all') {
    periodText = `Last ${filters.timeframe} days`;
  }

  // Helper to get wallet name for a transaction
  const getWalletName = (tx) => {
    if (!walletMap || !tx.walletId) return '-';
    const w = walletMap[tx.walletId.toString()];
    if (!w) return '-';
    return w.name || `${w.address.substring(0, 6)}...${w.address.slice(-4)}`;
  };

  const transactionRows = trades.map(tx => {
    const date = new Date(tx.createdAt);
    const dateStr = `${date.getMonth()+1}/${date.getDate()} ${date.getHours().toString().padStart(2,'0')}:${date.getMinutes().toString().padStart(2,'0')}`;
    const typeClass = tx.type === 'buy' ? 'type-buy' : 'type-sell';
    const symbol = sanitizeSymbol(tx.tokenSymbol);
    const spentRcvd = tx.type === 'buy'
      ? `Spent ${formatUsd(getUsdValue(tx, 'amountInUsd'))}`
      : `Rcvd ${formatUsd(getUsdValue(tx, 'amountOutUsd'))}`;
    const gasCost = tx.gasCostUsd > 0 ? formatUsd(tx.gasCostUsd) : '-';
    const statusClass = tx.status === 'confirmed' ? 'status-yes' : tx.status === 'failed' ? 'status-no' : 'status-pending';
    const statusText = tx.status === 'confirmed' ? 'YES' : tx.status === 'failed' ? 'NO' : '...';
    const walletCol = isAllWallets ? `<td class="wallet-col">${getWalletName(tx)}</td>` : '';

    return `
      <tr>
        <td>${dateStr}</td>
        ${walletCol}
        <td class="${typeClass}">${tx.type.toUpperCase()}</td>
        <td>${symbol}</td>
        <td class="${typeClass}">${spentRcvd}</td>
        <td class="gas">${gasCost}</td>
        <td class="chain">${(tx.chain || '-').toUpperCase()}</td>
        <td class="${statusClass}">${statusText}</td>
      </tr>
    `;
  }).join('');

  const chainRows = Object.entries(stats.byChain).map(([chainName, data]) => {
    const chainSymbol = getNativeSymbol(chainName);
    return `<div class="chain-row"><span class="chain-name">${chainName.toUpperCase()}</span>: ${data.buys} buys, ${data.sells} sells (${formatAmount(data.volume)} ${chainSymbol})</div>`;
  }).join('');

  const insightCards = insights.map(insight => `
    <div class="insight-card">
      <div class="insight-title">${insight.title}</div>
      <div class="insight-value">${insight.value}</div>
      <div class="insight-detail">${insight.detail}</div>
    </div>
  `).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>NEXUS Trading Report</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }

    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #0a0f1a;
      color: #e5e7eb;
      padding: 40px;
      min-height: 100vh;
    }

    .container {
      max-width: 900px;
      margin: 0 auto;
    }

    .header {
      margin-bottom: 30px;
      border-bottom: 2px solid #00e5ff;
      padding-bottom: 20px;
    }

    .header h1 {
      font-size: 32px;
      margin-bottom: 10px;
    }

    .header h1 .accent {
      color: #00e5ff;
    }

    .header .meta {
      color: #9ca3af;
      font-size: 14px;
    }

    .wallet-info {
      margin-top: 10px;
      font-size: 14px;
    }

    .wallet-info .wallet-name {
      color: #00e5ff;
    }

    .wallet-info .wallet-addr {
      color: #6b7280;
      font-size: 12px;
    }

    .summary-cards {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 15px;
      margin-bottom: 20px;
    }

    .summary-card {
      background: #111827;
      border: 1px solid #374151;
      border-radius: 8px;
      padding: 15px;
      text-align: center;
    }

    .summary-card .value {
      font-size: 24px;
      font-weight: bold;
      margin-bottom: 5px;
    }

    .summary-card .value.spent { color: #ff3366; }
    .summary-card .value.received { color: #00ff88; }
    .summary-card .value.pnl-pos { color: #00ff88; }
    .summary-card .value.pnl-neg { color: #ff3366; }
    .summary-card .value.trades { color: #00e5ff; }

    .summary-card .label {
      color: #9ca3af;
      font-size: 12px;
    }

    .summary-card .sub {
      color: #6b7280;
      font-size: 11px;
      margin-top: 3px;
    }

    .gas-summary {
      text-align: center;
      color: #6b7280;
      font-size: 12px;
      margin-bottom: 30px;
    }

    .section-title {
      font-size: 18px;
      margin-bottom: 15px;
      color: #e5e7eb;
    }

    .insights {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
      margin-bottom: 30px;
    }

    .insight-card {
      background: #1f2937;
      border-radius: 6px;
      padding: 12px;
    }

    .insight-title {
      color: #9ca3af;
      font-size: 11px;
      margin-bottom: 5px;
    }

    .insight-value {
      color: #00e5ff;
      font-size: 18px;
      font-weight: bold;
    }

    .insight-detail {
      color: #6b7280;
      font-size: 10px;
      margin-top: 3px;
    }

    .chain-breakdown {
      margin-bottom: 30px;
    }

    .chain-row {
      padding: 8px 0;
      font-size: 14px;
    }

    .chain-name {
      color: #00e5ff;
    }

    .transactions-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }

    .transactions-table th {
      background: #1f2937;
      padding: 10px 8px;
      text-align: left;
      color: #9ca3af;
      font-weight: normal;
      font-size: 12px;
    }

    .transactions-table td {
      padding: 10px 8px;
      border-bottom: 1px solid #1f2937;
    }

    .transactions-table tr:nth-child(even) {
      background: #111827;
    }

    .type-buy { color: #ff3366; }
    .type-sell { color: #00ff88; }
    .chain { color: #00e5ff; }
    .gas { color: #6b7280; }
    .wallet-col { color: #9ca3af; font-size: 11px; }
    .status-yes { color: #00ff88; }
    .status-no { color: #ff3366; }
    .status-pending { color: #6b7280; }

    .footer {
      margin-top: 40px;
      padding-top: 20px;
      border-top: 1px solid #374151;
      text-align: center;
      color: #6b7280;
      font-size: 12px;
    }

    @media print {
      body {
        background: #0a0f1a !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }

      .container {
        max-width: 100%;
      }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1><span class="accent">NEXUS</span> Trading Report</h1>
      <div class="meta">Generated: ${new Date().toLocaleString()}</div>
      <div class="wallet-info">
        ${isAllWallets
          ? `<span class="wallet-name">All Wallets</span> <span class="wallet-addr">(${wallets.length} wallets)</span>`
          : `Wallet: <span class="wallet-name">${wallet.name || 'Unnamed'}</span> <span class="wallet-addr">(${wallet.address.substring(0, 6)}...${wallet.address.slice(-4)})</span>`
        }
      </div>
      <div class="meta">Period: ${periodText}</div>
    </div>

    <div class="summary-cards">
      <div class="summary-card">
        <div class="value spent">${formatUsd(stats.totalBuyVolumeUsd)}</div>
        <div class="label">Total Spent</div>
        <div class="sub">${stats.totalBuys} buys</div>
      </div>
      <div class="summary-card">
        <div class="value received">${formatUsd(stats.totalSellVolumeUsd)}</div>
        <div class="label">Total Received</div>
        <div class="sub">${stats.totalSells} sells</div>
      </div>
      <div class="summary-card">
        <div class="value ${stats.realizedPnLUsd >= 0 ? 'pnl-pos' : 'pnl-neg'}">${stats.realizedPnLUsd >= 0 ? '+' : ''}${formatUsd(Math.abs(stats.realizedPnLUsd))}</div>
        <div class="label">Net PnL</div>
        <div class="sub">${stats.pnlPercentUsd >= 0 ? '+' : ''}${stats.pnlPercentUsd.toFixed(1)}%</div>
      </div>
      <div class="summary-card">
        <div class="value trades">${stats.totalBuys + stats.totalSells}</div>
        <div class="label">Total Trades</div>
        <div class="sub">${stats.totalApprovals} approvals</div>
      </div>
    </div>

    <div class="gas-summary">
      Gas Fees: ${formatUsd(stats.totalGasFees)} | Approval Gas: ${formatUsd(stats.totalApprovalGas)} | Total Gas Cost: ${formatUsd(totalGasCost)}
    </div>

    ${insights.length > 0 ? `
    <h2 class="section-title">Trading Insights</h2>
    <div class="insights">
      ${insightCards}
    </div>
    ` : ''}

    ${Object.keys(stats.byChain).length > 0 ? `
    <h2 class="section-title">Activity by Chain</h2>
    <div class="chain-breakdown">
      ${chainRows}
    </div>
    ` : ''}

    ${trades.length > 0 ? `
    <h2 class="section-title">Transaction History</h2>
    <table class="transactions-table">
      <thead>
        <tr>
          <th>Date</th>
          ${isAllWallets ? '<th>Wallet</th>' : ''}
          <th>Type</th>
          <th>Token</th>
          <th>Amount</th>
          <th>Gas</th>
          <th>Chain</th>
          <th>OK</th>
        </tr>
      </thead>
      <tbody>
        ${transactionRows}
      </tbody>
    </table>
    ` : '<p style="color: #6b7280;">No transactions found for this period.</p>'}

    <div class="footer">
      Nexus Trading Bot | ${new Date().toLocaleDateString()}
    </div>
  </div>
</body>
</html>`;
}

module.exports = {
  generateTradingReport
};
