# Bundle Executor Deployment Guide

## Overview

The `BundleExecutor.sol` contract handles all trades with automatic fee collection.

### How It Works

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              TRADE FLOW                                      │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  BUY (ETH → Token):                                                         │
│  ┌──────────┐    ┌──────────┐    ┌───────────────┐    ┌──────────┐        │
│  │ Extension │───►│  User    │───►│ BundleExecutor│───►│   DEX    │        │
│  │ builds TX │    │  signs   │    │ (takes fee)   │    │ (swap)   │        │
│  └──────────┘    └──────────┘    └───────┬───────┘    └────┬─────┘        │
│                                          │                  │              │
│                                          │    Tokens ◄──────┘              │
│                                          │    to User                      │
│                                          ▼                                 │
│                                   Fee accumulates                          │
│                                   in contract                              │
│                                                                            │
│  SELL (Token → ETH):                                                       │
│  ┌──────────┐    ┌──────────┐    ┌───────────────┐    ┌──────────┐        │
│  │ Extension │───►│  User    │───►│ BundleExecutor│───►│   DEX    │        │
│  │ builds TX │    │  signs   │    │ pulls tokens  │    │ (swap)   │        │
│  └──────────┘    └──────────┘    │ does swap     │    └────┬─────┘        │
│                                  │ takes fee     │         │              │
│                                  │ sends ETH     │◄────────┘              │
│                                  └───────────────┘   ETH returned         │
│                                                                            │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Contract Functions

| Function | Purpose | Who Calls |
|----------|---------|-----------|
| `executeBuy()` | Buy tokens with ETH | User (via extension) |
| `executeBuyWithPath()` | Buy with multi-hop | User |
| `executeSell()` | Sell tokens for ETH | User (needs prior approve) |
| `executeSellWithPath()` | Sell with multi-hop | User |
| `executeSellWithPermit()` | Approve + Sell in one TX | User (EIP-2612 tokens) |
| `setRouter()` | Whitelist a DEX router | Owner |
| `setFeeExempt()` | Exempt user from fees | Owner |
| `collectFees()` | Manual fee collection | Owner |

### Fee Flow

1. User trades through BundleExecutor
2. Fee (default 0.2%) is deducted
3. Fees accumulate in contract
4. When threshold reached (0.01 ETH), auto-transfers to treasury
5. Or owner can manually collect

---

## Deployment Steps

### 1. Compile Contract

```bash
# Using Hardhat
npx hardhat compile

# Using Foundry
forge build
```

### 2. Deploy to Each Chain

```bash
# Deploy with constructor args: (treasury_address)
# Example with Foundry:
forge create --rpc-url $RPC_URL --private-key $PRIVATE_KEY \
  src/BundleExecutor.sol:BundleExecutor \
  --constructor-args $TREASURY_ADDRESS
```

### 3. Configure After Deployment

```solidity
// Whitelist DEX routers (REQUIRED before trading works)
bundleExecutor.setRouter(PANCAKESWAP_ROUTER, true);  // BSC
bundleExecutor.setRouter(UNISWAP_V2_ROUTER, true);   // ETH
bundleExecutor.setRouter(TRADERJOE_ROUTER, true);    // AVAX
// etc...

// Optional: Set fee exempt addresses
bundleExecutor.setFeeExempt(VIP_ADDRESS, true);

// Optional: Adjust fee (default 20 = 0.2%)
bundleExecutor.setFeeBps(50); // 0.5%

// Optional: Adjust threshold
bundleExecutor.setCollectThreshold(0.05 ether);
```

### 4. Update Backend .env

```env
CONTRACT_ETHEREUM=0x... (deployed address)
CONTRACT_BASE=0x...
CONTRACT_BSC=0x...
# etc...
```

---

## Chain Configurations

### BSC (BNB Smart Chain)
```
Chain ID: 56
Treasury: YOUR_BSC_WALLET
Router to whitelist: 0x10ED43C718714eb63d5aA57B78B54704E256024E (PancakeSwap)
```

### Ethereum
```
Chain ID: 1
Treasury: YOUR_ETH_WALLET
Router to whitelist: 0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D (Uniswap V2)
```

### Base
```
Chain ID: 8453
Treasury: YOUR_BASE_WALLET
Router to whitelist: 0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24 (Uniswap V2)
```

### Arbitrum
```
Chain ID: 42161
Treasury: YOUR_ARB_WALLET
Router to whitelist: 0xc873fEcbd354f5A56E00E710B90EF4201db2448d (Camelot)
```

### Polygon
```
Chain ID: 137
Treasury: YOUR_POLYGON_WALLET
Router to whitelist: 0xa5E0829CaCEd8fFDD4De3c43696c57F7D7A678ff (QuickSwap)
```

### Avalanche
```
Chain ID: 43114
Treasury: YOUR_AVAX_WALLET
Router to whitelist: 0x60aE616a2155Ee3d9A68541Ba4544862310933d4 (TraderJoe)
```

---

## Post-Deployment Checklist

- [ ] Contract deployed and verified on block explorer
- [ ] Treasury address is correct
- [ ] DEX router(s) whitelisted
- [ ] Fee is set correctly (default 0.2%)
- [ ] Collect threshold is appropriate
- [ ] Backend .env updated with contract address
- [ ] Test buy transaction
- [ ] Test sell transaction (with prior approval)
- [ ] Test fee collection
- [ ] Verify fees accumulate and transfer at threshold

---

## Security Notes

1. Only whitelisted routers can be used (prevents malicious router attacks)
2. Fees accumulate in contract until threshold (gas efficient)
3. Owner can emergency withdraw stuck tokens
4. ReentrancyGuard protects against reentrancy attacks
5. SafeERC20 handles non-standard tokens
