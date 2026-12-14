/**
 * Uniswap V4 Router Script
 *
 * Correct V4 swap encoding using inner actions inside V4_SWAP command.
 * Based on proven working implementation from settler_uniswap_v4_helper.js.
 *
 * Supports:
 * - Uniswap V4 on Base, Ethereum, Arbitrum
 * - Hook-enabled pools (Clanker, etc.) via MongoDB pool key lookup
 * - Hookless pools via Quoter-based fee tier discovery
 */

const ethers = require('ethers');
const v4PoolLookup = require('../../../services/v4PoolLookupService');

// ============ CONSTANTS ============

// Permit2 address (same on all chains)
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';

// Universal Router top-level command codes
const Commands = {
  V3_SWAP_EXACT_IN: 0x00,
  V4_SWAP: 0x10,
  WRAP_ETH: 0x0b,
  UNWRAP_WETH: 0x0c,
  SWEEP: 0x04,
};

// Sentinel values
const OPEN_DELTA = (1n << 128n) - 1n;               // type(uint128).max — V4 actions: "use full credit/debt"
const V4_CONTRACT_BALANCE = 0n;                       // V4 SETTLE: "use contract's token balance"
const UR_CONTRACT_BALANCE = ethers.MaxUint256;        // UR V3 commands: "use contract's token balance"

// V3 fee tiers to try for intermediate routing (ordered by likelihood)
const V3_FEE_TIERS = [500, 3000, 10000, 100];

// V3 Quoter addresses per chain (for fee tier discovery)
const V3_QUOTERS = {
  ethereum: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
  base: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a',
  arbitrum: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
};

// V4 inner action codes (inside V4_SWAP)
const Actions = {
  SWAP_EXACT_IN_SINGLE: 0x06,
  SWAP_EXACT_IN: 0x07,
  SWAP_EXACT_OUT_SINGLE: 0x08,
  SWAP_EXACT_OUT: 0x09,
  SETTLE: 0x0b,
  SETTLE_ALL: 0x0c,
  TAKE: 0x0e,
  TAKE_ALL: 0x0f,
  TAKE_PORTION: 0x10,
};

// Special addresses used by Universal Router
const ADDRESS_THIS = '0x0000000000000000000000000000000000000002';
const NATIVE_ETH = ethers.ZeroAddress; // V4 uses address(0) for native ETH pools

// V4 addresses per chain
const V4_ADDRESSES = {
  ethereum: {
    poolManager: '0x000000000004444c5dc75cB358380D2e3dE08A90',
    universalRouter: '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af',
    quoter: '0x52f0e24d1C21c8A0CB1e5a5Dd6198556bD86D4e7',
  },
  base: {
    poolManager: '0x498581fF718922c3f8e6A244956aF099B2652b2b',
    universalRouter: '0x6fF5693b99212Da76ad316178A184AB56D299b43',
    quoter: '0x0d5e0F971ED27FBfF6c2837bf31316121532048D',
  },
  arbitrum: {
    poolManager: '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32',
    universalRouter: '0xA51afAFe0263b40EdaEf0Df8781eA9aa03E381a3',
    quoter: '0x3972c00f7ed4885E145823EB7C655c0c411Ca0E3',
  },
};

// Common hookless fee tiers to try as fallback
const FALLBACK_FEE_TIERS = [
  { fee: 3000, tickSpacing: 60 },
  { fee: 10000, tickSpacing: 200 },
  { fee: 500, tickSpacing: 10 },
];

// ============ ABI ============

const UNIVERSAL_ROUTER_ABI = [
  'function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable',
];

const V4_QUOTER_ABI = [
  'function quoteExactInputSingle(((address,address,uint24,int24,address),bool,uint128,bytes)) external returns (bytes)',
];

const ERC20_ABI = [
  'function decimals() external view returns (uint8)',
  'function symbol() external view returns (string)',
  'function allowance(address owner, address spender) external view returns (uint256)',
  'function approve(address spender, uint256 amount) external returns (bool)',
];

const PERMIT2_ABI = [
  'function allowance(address owner, address token, address spender) external view returns (uint160 amount, uint48 expiration, uint48 nonce)',
  'function approve(address token, address spender, uint160 amount, uint48 expiration) external',
];

// V3 QuoterV2 ABI (for intermediate fee tier discovery)
const V3_QUOTER_ABI = [
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) external returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
];

const abiCoder = ethers.AbiCoder.defaultAbiCoder();

// ============ ROUTER CLASS ============

class UniswapV4Router {
  constructor(provider, chainName, wethAddress = null) {
    this.provider = provider;
    this.chainName = chainName;
    this.wethAddress = wethAddress;

    const addresses = V4_ADDRESSES[chainName];
    if (!addresses) {
      throw new Error(`Uniswap V4 not supported on chain: ${chainName}`);
    }

    this.poolManagerAddress = addresses.poolManager;
    this.universalRouterAddress = addresses.universalRouter;
    this.quoterAddress = addresses.quoter;

    this.router = new ethers.Contract(addresses.universalRouter, UNIVERSAL_ROUTER_ABI, provider);
    this.quoter = new ethers.Contract(addresses.quoter, V4_QUOTER_ABI, provider);
  }

  async init() {
    return this;
  }

  // ============ HELPERS ============

  /**
   * Check if a pool key is paired with ETH (either WETH or native address(0)).
   * Returns 'weth', 'native', or false.
   */
  _isEthPaired(poolKey) {
    const wethLower = this.wethAddress.toLowerCase();
    const c0 = poolKey.currency0.toLowerCase();
    const c1 = poolKey.currency1.toLowerCase();
    if (c0 === wethLower || c1 === wethLower) return 'weth';
    if (c0 === NATIVE_ETH || c1 === NATIVE_ETH) return 'native';
    return false;
  }

  // ============ POOL KEY RESOLUTION ============

  /**
   * Resolve pool key for a token pair.
   *
   * Strategy:
   * 1. If pairAddress is a 64-char hex pool ID → look up in MongoDB v4pools
   * 2. Else → look up by token pair in MongoDB (try WETH, then quoteToken if different)
   * 3. Fallback → try common hookless fee tiers via Quoter
   *
   * @param {string} tokenAddress - The token to trade
   * @param {string|null} pairAddress - Pool ID (64 hex chars) or pair contract address
   * @param {string|null} quoteTokenAddress - The actual quote currency (e.g. USDC) if known
   */
  async resolvePoolKey(tokenAddress, pairAddress = null, quoteTokenAddress = null) {
    const cleanPair = pairAddress ? pairAddress.replace(/^0x/, '') : '';
    const isPoolId = cleanPair.length === 64;

    // Strategy 1: Lookup by pool ID
    if (isPoolId) {
      console.log(`[V4] Looking up pool by ID: 0x${cleanPair.slice(0, 16)}...`);
      try {
        const record = await v4PoolLookup.lookupByPoolId(`0x${cleanPair}`, this.chainName);
        if (record) {
          const poolKey = v4PoolLookup.buildPoolKeyFromRecord(record);
          console.log(`[V4] Pool key from DB (poolId): fee=${poolKey.fee}, tickSpacing=${poolKey.tickSpacing}, hooks=${poolKey.hooks}`);
          return poolKey;
        }
      } catch (err) {
        console.log(`[V4] DB poolId lookup failed: ${err.message}`);
      }
    }

    // Strategy 2: Lookup by token pair — try WETH first, then native ETH (address(0))
    // Fetch ALL matching pools and pick the one with the best quote output (deepest liquidity).
    try {
      const records = await v4PoolLookup.lookupAllByTokenPair(tokenAddress, this.wethAddress, this.chainName);
      if (records.length > 0) {
        const poolKey = await this._pickBestPool(records, this.wethAddress);
        console.log(`[V4] Pool key from DB (pair vs WETH): fee=${poolKey.fee}, tickSpacing=${poolKey.tickSpacing}, hooks=${poolKey.hooks} (${records.length} candidates)`);
        return poolKey;
      }
    } catch (err) {
      console.log(`[V4] DB pair lookup (WETH) failed: ${err.message}`);
    }

    // Strategy 2a: Try native ETH (address(0)) — V4 pools can use raw ETH
    try {
      const records = await v4PoolLookup.lookupAllByTokenPair(tokenAddress, NATIVE_ETH, this.chainName);
      if (records.length > 0) {
        const poolKey = await this._pickBestPool(records, NATIVE_ETH);
        console.log(`[V4] Pool key from DB (pair vs native ETH): fee=${poolKey.fee}, tickSpacing=${poolKey.tickSpacing}, hooks=${poolKey.hooks} (${records.length} candidates)`);
        return poolKey;
      }
    } catch (err) {
      console.log(`[V4] DB pair lookup (native ETH) failed: ${err.message}`);
    }

    // Strategy 2b: If quoteToken is different from WETH, try that too
    if (quoteTokenAddress && quoteTokenAddress.toLowerCase() !== this.wethAddress.toLowerCase()) {
      try {
        console.log(`[V4] Trying DB pair lookup with quoteToken ${quoteTokenAddress.slice(0, 10)}...`);
        const records = await v4PoolLookup.lookupAllByTokenPair(tokenAddress, quoteTokenAddress, this.chainName);
        if (records.length > 0) {
          const poolKey = await this._pickBestPool(records, quoteTokenAddress);
          console.log(`[V4] Pool key from DB (pair vs quoteToken): fee=${poolKey.fee}, tickSpacing=${poolKey.tickSpacing}, hooks=${poolKey.hooks} (${records.length} candidates)`);
          return poolKey;
        }
      } catch (err) {
        console.log(`[V4] DB pair lookup (quoteToken) failed: ${err.message}`);
      }
    }

    // Strategy 3: Fallback — try hookless fee tiers via Quoter
    console.log(`[V4] Falling back to Quoter-based fee tier discovery`);
    return await this._discoverPoolViaQuoter(tokenAddress);
  }

  /**
   * Try common hookless fee tiers against the Quoter.
   * Returns pool key for the best-quoting tier, or null.
   */
  async _discoverPoolViaQuoter(tokenAddress) {
    const testAmount = ethers.parseEther('0.001');
    let bestQuote = null;
    let bestPoolKey = null;

    for (const tier of FALLBACK_FEE_TIERS) {
      const [currency0, currency1] = this._sortTokens(this.wethAddress, tokenAddress);
      const zeroForOne = this.wethAddress.toLowerCase() === currency0.toLowerCase();
      const hooks = ethers.ZeroAddress;

      try {
        const amountOut = await this._quoteSingle(currency0, currency1, tier.fee, tier.tickSpacing, hooks, zeroForOne, testAmount);
        console.log(`[V4] Quoter fee=${tier.fee}: amountOut=${amountOut.toString()}`);

        if (bestQuote === null || amountOut > bestQuote) {
          bestQuote = amountOut;
          bestPoolKey = {
            currency0: ethers.getAddress(currency0),
            currency1: ethers.getAddress(currency1),
            fee: tier.fee,
            tickSpacing: tier.tickSpacing,
            hooks,
          };
        }
      } catch {
        continue;
      }
    }

    if (bestPoolKey) {
      console.log(`[V4] Discovered hookless pool: fee=${bestPoolKey.fee}, tickSpacing=${bestPoolKey.tickSpacing}`);
    } else {
      console.log(`[V4] No hookless V4 pool found`);
    }
    return bestPoolKey;
  }

  // ============ QUOTING ============

  /**
   * Get quote via V4 Quoter. Returns amountOut (BigInt) or throws.
   */
  async _quoteSingle(currency0, currency1, fee, tickSpacing, hooks, zeroForOne, amountIn) {
    const poolKey = [currency0, currency1, fee, tickSpacing, hooks];
    const quoteParams = [poolKey, zeroForOne, amountIn, '0x'];

    const callData = this.quoter.interface.encodeFunctionData('quoteExactInputSingle', [quoteParams]);
    const rawResult = await this.provider.call({
      to: this.quoterAddress,
      data: callData,
    });

    return this._decodeQuoteResponse(rawResult, zeroForOne);
  }

  /**
   * Manually decode V4 Quoter response.
   * Returns: (int128[] deltaAmounts, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed)
   */
  _decodeQuoteResponse(rawResult, zeroForOne) {
    const hex = rawResult.startsWith('0x') ? rawResult.slice(2) : rawResult;

    const arrayOffset = parseInt(hex.slice(0, 64), 16);
    const arrayLengthStart = arrayOffset * 2;
    const arrayLength = parseInt(hex.slice(arrayLengthStart, arrayLengthStart + 64), 16);

    const deltas = [];
    const MAX_INT256 = BigInt('0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff');
    const TWO_256 = BigInt('0x10000000000000000000000000000000000000000000000000000000000000000');

    for (let i = 0; i < arrayLength; i++) {
      const start = arrayLengthStart + 64 + (i * 64);
      const deltaHex = hex.slice(start, start + 64);
      let value = BigInt('0x' + deltaHex);
      if (value > MAX_INT256) {
        value = value - TWO_256;
      }
      deltas.push(value);
    }

    // Output is the negative delta (pool gives to user)
    const outIndex = zeroForOne ? 1 : 0;
    let amountOut = deltas[outIndex];
    if (amountOut < 0n) amountOut = -amountOut;

    return amountOut;
  }

  /**
   * Try to get a quote for the resolved pool key.
   * Returns amountOut (BigInt) or null if quoting fails.
   */
  async _tryQuote(poolKey, zeroForOne, amountIn) {
    try {
      return await this._quoteSingle(
        poolKey.currency0, poolKey.currency1,
        poolKey.fee, poolKey.tickSpacing, poolKey.hooks,
        zeroForOne, amountIn
      );
    } catch (err) {
      console.log(`[V4] Quote failed (hooks may block static calls): ${err.message.slice(0, 80)}`);
      return null;
    }
  }

  // ============ POOL SELECTION ============

  /**
   * Given multiple DB pool records for the same token pair, pick the one with
   * the highest quote output (= deepest liquidity / best price).
   *
   * Falls back to the first record (newest by blockNumber) if all quotes fail
   * (e.g. hooked pools that reject static calls).
   *
   * @param {Array} records - Pool records from MongoDB
   * @param {string} quoteAddress - The quote currency address (WETH or native ETH)
   * @returns {object} Best pool key
   */
  async _pickBestPool(records, quoteAddress) {
    if (records.length === 1) {
      return v4PoolLookup.buildPoolKeyFromRecord(records[0]);
    }

    const testAmount = ethers.parseEther('0.001');
    let bestPoolKey = null;
    let bestOutput = null;

    for (const record of records) {
      const poolKey = v4PoolLookup.buildPoolKeyFromRecord(record);
      // Direction: quoteAddress → token (simulate a buy)
      const zeroForOne = poolKey.currency0.toLowerCase() === quoteAddress.toLowerCase();

      const output = await this._tryQuote(poolKey, zeroForOne, testAmount);
      if (output !== null && output > 0n) {
        console.log(`[V4] Pool candidate: fee=${poolKey.fee}, hooks=${poolKey.hooks.slice(0, 10)}..., output=${output.toString()}`);
        if (bestOutput === null || output > bestOutput) {
          bestOutput = output;
          bestPoolKey = poolKey;
        }
      }
    }

    // Fallback: prefer hooked pools (likely the original launch pool with real liquidity)
    // Hooked pools often block static calls from the Quoter but still have real on-chain liquidity
    if (!bestPoolKey) {
      const ZERO_HOOKS = '0x0000000000000000000000000000000000000000';
      const hookedRecord = records.find(r => r.hooks && r.hooks.toLowerCase() !== ZERO_HOOKS);
      const fallbackRecord = hookedRecord || records[0];
      bestPoolKey = v4PoolLookup.buildPoolKeyFromRecord(fallbackRecord);
      console.log(`[V4] All ${records.length} pool quotes failed, using ${hookedRecord ? 'hooked' : 'newest'} pool as fallback (hooks=${fallbackRecord.hooks})`);
    }

    return bestPoolKey;
  }

  // ============ PRICE IMPACT PROTECTION ============

  /**
   * Check price impact by comparing actual quote output against spot price.
   *
   * Quotes a tiny reference amount to get the spot rate, scales it up, then
   * compares with the actual output. Returns the impact percentage if it
   * exceeds the configured threshold, or null if the trade is safe.
   *
   * @param {object} poolKey - Resolved pool key
   * @param {boolean} zeroForOne - Swap direction
   * @param {bigint} amountIn - Actual trade amount
   * @param {bigint} actualOut - Quote output for the actual trade
   * @returns {number|null} Impact percentage if too high, null if OK
   */
  async _checkPriceImpact(poolKey, zeroForOne, amountIn, actualOut) {
    const MAX_PRICE_IMPACT_PCT = parseFloat(process.env.V4_MAX_PRICE_IMPACT_PCT) || 30;

    // Reference amount = 1/10000th of actual, minimum 1000 wei
    const refAmount = amountIn / 10000n;
    if (refAmount < 1000n) return null; // Amount too small to measure impact

    const refOut = await this._tryQuote(poolKey, zeroForOne, refAmount);
    if (!refOut || refOut === 0n) return null; // Can't check, allow trade

    // Expected output at spot price: scale reference output to full amount
    const expectedAtSpot = refOut * amountIn / refAmount;
    if (expectedAtSpot === 0n) return null;

    // If actual output is better than or equal to spot, no negative impact
    if (actualOut >= expectedAtSpot) return null;

    // Impact = (expected - actual) / expected * 100
    const impactBps = Number((expectedAtSpot - actualOut) * 10000n / expectedAtSpot);
    const impactPct = impactBps / 100;

    if (impactPct > MAX_PRICE_IMPACT_PCT) {
      console.log(`[V4] Price impact too high: ${impactPct.toFixed(1)}% exceeds ${MAX_PRICE_IMPACT_PCT}% limit`);
      return impactPct;
    }

    console.log(`[V4] Price impact: ${impactPct.toFixed(1)}% (within ${MAX_PRICE_IMPACT_PCT}% limit)`);
    return null;
  }

  // ============ ENCODING HELPERS ============

  _sortTokens(tokenA, tokenB) {
    return tokenA.toLowerCase() < tokenB.toLowerCase()
      ? [tokenA, tokenB]
      : [tokenB, tokenA];
  }

  /**
   * Encode SWAP_EXACT_IN_SINGLE params as a tuple.
   */
  _encodeSwapExactInSingle(poolKey, zeroForOne, amountIn, amountOutMin, hookData = '0x') {
    return abiCoder.encode(
      ['tuple(tuple(address,address,uint24,int24,address),bool,uint128,uint128,bytes)'],
      [[
        [poolKey.currency0, poolKey.currency1, poolKey.fee, poolKey.tickSpacing, poolKey.hooks],
        zeroForOne,
        amountIn,
        amountOutMin,
        hookData,
      ]]
    );
  }

  /**
   * Encode the V4_SWAP input: abi.encode(bytes actions, bytes[] params)
   */
  _encodeV4SwapInput(actions, params) {
    return abiCoder.encode(['bytes', 'bytes[]'], [actions, params]);
  }

  /**
   * Encode SWAP_EXACT_IN (multi-hop) params.
   *
   * ExactInputParams {
   *   Currency currencyIn,
   *   PathKey[] path,        // [{intermediateCurrency, fee, tickSpacing, hooks, hookData}, ...]
   *   uint128 amountIn,
   *   uint128 amountOutMinimum
   * }
   */
  _encodeSwapExactIn(currencyIn, pathKeys, amountIn, amountOutMin) {
    // PathKey tuple: (address intermediateCurrency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)
    return abiCoder.encode(
      ['tuple(address,tuple(address,uint24,int24,address,bytes)[],uint128,uint128)'],
      [[
        currencyIn,
        pathKeys.map(pk => [pk.intermediateCurrency, pk.fee, pk.tickSpacing, pk.hooks, pk.hookData || '0x']),
        amountIn,
        amountOutMin,
      ]]
    );
  }

  /**
   * Resolve the intermediate WETH/quoteToken pool key for multi-hop routing.
   * Prefers hookless pools for reliability (hooked pools may reject swaps).
   */
  async _resolveIntermediatePoolKey(quoteTokenAddress) {
    const [c0, c1] = this._sortTokens(this.wethAddress, quoteTokenAddress);
    const zeroForOne = this.wethAddress.toLowerCase() === c0.toLowerCase();
    const testAmount = ethers.parseEther('0.001');

    // Strategy 1: Try hookless fee tiers via Quoter (most reliable for standard pairs)
    for (const tier of FALLBACK_FEE_TIERS) {
      try {
        await this._quoteSingle(c0, c1, tier.fee, tier.tickSpacing, ethers.ZeroAddress, zeroForOne, testAmount);
        console.log(`[V4] Intermediate hookless pool found via Quoter: fee=${tier.fee}`);
        return {
          currency0: ethers.getAddress(c0),
          currency1: ethers.getAddress(c1),
          fee: tier.fee,
          tickSpacing: tier.tickSpacing,
          hooks: ethers.ZeroAddress,
        };
      } catch {
        continue;
      }
    }

    // Strategy 2: Fall back to DB (may return hooked pools)
    try {
      const record = await v4PoolLookup.lookupByTokenPair(this.wethAddress, quoteTokenAddress, this.chainName);
      if (record) {
        const poolKey = v4PoolLookup.buildPoolKeyFromRecord(record);
        console.log(`[V4] Intermediate pool from DB (may have hooks): fee=${poolKey.fee}, hooks=${poolKey.hooks}`);
        return poolKey;
      }
    } catch (err) {
      console.log(`[V4] Intermediate pool DB lookup failed: ${err.message}`);
    }

    console.log(`[V4] No intermediate WETH/${quoteTokenAddress.slice(0, 10)} pool found`);
    return null;
  }

  /**
   * Discover the correct V3 fee tier for a token pair using the V3 QuoterV2.
   * Tries each fee in V3_FEE_TIERS and returns the first one that produces output.
   *
   * @param {string} tokenIn - Input token address
   * @param {string} tokenOut - Output token address
   * @param {bigint} amountIn - Amount to quote (use a small test amount)
   * @returns {number} Best V3 fee tier, or 500 as fallback
   */
  async _resolveV3Fee(tokenIn, tokenOut, amountIn) {
    const quoterAddress = V3_QUOTERS[this.chainName];
    if (!quoterAddress) {
      console.log(`[V4] No V3 Quoter configured for ${this.chainName}, defaulting to fee=500`);
      return 500;
    }

    const v3QuoterIface = new ethers.Interface(V3_QUOTER_ABI);

    // Return the FIRST tier that quotes successfully (tiers are ordered by preference:
    // 500 for major pairs, 3000 for most, 10000 for exotic, 100 for stables).
    // Don't pick "best output" — exotic tiers (100) may quote well but fail on-chain.
    for (const fee of V3_FEE_TIERS) {
      try {
        const callData = v3QuoterIface.encodeFunctionData('quoteExactInputSingle', [
          [tokenIn, tokenOut, amountIn, fee, 0n],
        ]);
        const result = await this.provider.call({ to: quoterAddress, data: callData });
        const decoded = v3QuoterIface.decodeFunctionResult('quoteExactInputSingle', result);
        const amountOut = decoded[0];
        if (amountOut > 0n) {
          console.log(`[V4] V3 fee tier ${fee} works: amountOut=${amountOut.toString()}`);
          return fee;
        }
      } catch {
        continue;
      }
    }

    console.log(`[V4] No V3 fee tier found for ${tokenIn.slice(0, 10)}/${tokenOut.slice(0, 10)}, defaulting to 500`);
    return 500;
  }

  /**
   * Quote a V3 exactInputSingle swap via the V3 QuoterV2.
   * Returns the expected output amount or null if quoting fails.
   */
  async _quoteV3ExactInput(tokenIn, tokenOut, fee, amountIn) {
    const quoterAddress = V3_QUOTERS[this.chainName];
    if (!quoterAddress) return null;

    try {
      const v3QuoterIface = new ethers.Interface(V3_QUOTER_ABI);
      const callData = v3QuoterIface.encodeFunctionData('quoteExactInputSingle', [
        [tokenIn, tokenOut, amountIn, fee, 0n],
      ]);
      const result = await this.provider.call({ to: quoterAddress, data: callData });
      const decoded = v3QuoterIface.decodeFunctionResult('quoteExactInputSingle', result);
      return decoded[0];
    } catch (err) {
      console.log(`[V4] V3 quote failed: ${err.message?.slice(0, 80)}`);
      return null;
    }
  }

  // ============ BUY (ETH → Token) ============

  /**
   * Build BUY transaction (ETH -> Token)
   *
   * Top-level commands: WRAP_ETH, V4_SWAP, SWEEP
   * V4_SWAP inner actions: SWAP_EXACT_IN_SINGLE, SETTLE(WETH, amount, payerIsUser=false), TAKE_ALL(token, minOut)
   */
  async buildBuyTransaction({
    tokenOut,
    amountIn,
    slippage = 1,
    recipient,
    deadline = null,
    pairAddress = null,
    quoteTokenAddress = null,
  }) {
    console.log(`[V4] buildBuyTransaction: ${tokenOut} on ${this.chainName}`);

    const amountInWei = typeof amountIn === 'string' ? ethers.parseEther(amountIn) : amountIn;

    // Resolve pool key
    const poolKey = await this.resolvePoolKey(tokenOut, pairAddress, quoteTokenAddress);
    if (!poolKey) {
      console.log(`[V4] No V4 pool found for ETH/${tokenOut}`);
      return null;
    }

    // Check if pool is ETH-paired (either WETH or native address(0))
    const ethType = this._isEthPaired(poolKey);
    if (!ethType) {
      console.log(`[V4] Pool is not ETH-paired (${poolKey.currency0.slice(0, 10)}/${poolKey.currency1.slice(0, 10)}), need multi-hop`);
      return null;
    }

    const isNative = ethType === 'native';
    const ethCurrency = isNative ? NATIVE_ETH : this.wethAddress;

    // Determine swap direction: ETH/WETH is input, token is output
    const zeroForOne = poolKey.currency0.toLowerCase() === ethCurrency.toLowerCase();

    // Get quote for slippage calculation
    let amountOutMin = 0n;
    const amountOutQuote = await this._tryQuote(poolKey, zeroForOne, amountInWei);
    if (amountOutQuote) {
      // Price impact protection: reject trades with excessive slippage from thin pools
      const impact = await this._checkPriceImpact(poolKey, zeroForOne, amountInWei, amountOutQuote);
      if (impact !== null) {
        console.log(`[V4] Rejecting buy: price impact ${impact.toFixed(1)}% is too high`);
        return null;
      }

      const slippageBps = BigInt(Math.floor((100 - slippage) * 100));
      amountOutMin = amountOutQuote * slippageBps / 10000n;
      console.log(`[V4] Quote: expectedOut=${amountOutQuote}, amountOutMin=${amountOutMin}`);
    } else {
      console.log(`[V4] Warning: Could not get quote, using amountOutMin=0 (rely on on-chain slippage protection)`);
    }

    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;

    // --- Build V4_SWAP inner actions ---
    const v4Actions = ethers.concat([
      new Uint8Array([Actions.SWAP_EXACT_IN_SINGLE]),
      new Uint8Array([Actions.SETTLE]),
      new Uint8Array([Actions.TAKE_ALL]),
    ]);

    const swapParams = this._encodeSwapExactInSingle(poolKey, zeroForOne, amountInWei, amountOutMin);
    const settleParams = abiCoder.encode(
      ['address', 'uint256', 'bool'],
      [ethCurrency, amountInWei, false] // payerIsUser=false: router pays (from WRAP_ETH or raw ETH balance)
    );
    const takeParams = abiCoder.encode(
      ['address', 'uint256'],
      [tokenOut, amountOutMin] // TAKE_ALL: (currency, minAmount)
    );

    const v4Input = this._encodeV4SwapInput(v4Actions, [swapParams, settleParams, takeParams]);

    // --- Build top-level Universal Router commands ---
    let commands, inputs;
    if (isNative) {
      // Native ETH pool: no WRAP_ETH needed, ETH sent as msg.value is used directly
      // Commands: V4_SWAP, SWEEP(token)
      commands = ethers.concat([
        new Uint8Array([Commands.V4_SWAP]),
        new Uint8Array([Commands.SWEEP]),
      ]);
      const sweepInput = abiCoder.encode(
        ['address', 'address', 'uint256'],
        [tokenOut, recipient, amountOutMin]
      );
      inputs = [v4Input, sweepInput];
    } else {
      // WETH pool: WRAP_ETH first, then V4_SWAP, then SWEEP
      commands = ethers.concat([
        new Uint8Array([Commands.WRAP_ETH]),
        new Uint8Array([Commands.V4_SWAP]),
        new Uint8Array([Commands.SWEEP]),
      ]);
      const wrapInput = abiCoder.encode(
        ['address', 'uint256'],
        [ADDRESS_THIS, amountInWei]
      );
      const sweepInput = abiCoder.encode(
        ['address', 'address', 'uint256'],
        [tokenOut, recipient, amountOutMin]
      );
      inputs = [wrapInput, v4Input, sweepInput];
    }

    const executeData = this.router.interface.encodeFunctionData(
      'execute',
      [commands, inputs, txDeadline]
    );

    return {
      transaction: {
        to: this.universalRouterAddress,
        data: executeData,
        value: amountInWei.toString(),
      },
      quote: {
        amountIn: amountInWei.toString(),
        amountInFormatted: ethers.formatEther(amountInWei),
        expectedOut: amountOutQuote ? amountOutQuote.toString() : '0',
        amountOutMin: amountOutMin.toString(),
        fee: poolKey.fee,
        tickSpacing: poolKey.tickSpacing,
        hooks: poolKey.hooks,
        feeFormatted: `${poolKey.fee / 10000}%`,
        slippage,
        deadline: txDeadline,
        router: this.universalRouterAddress,
        dexType: 'v4',
        poolId: pairAddress || null,
      },
    };
  }

  /**
   * Multi-hop buy: ETH → WETH → intermediateToken (via V3) → tokenOut (via V4)
   *
   * Uses V3 for the WETH/intermediate leg (reliable, liquid) and V4 for the
   * intermediate/token leg. Mixed V3+V4 routing in a single Universal Router tx.
   *
   * Top-level commands: WRAP_ETH, V3_SWAP_EXACT_IN, V4_SWAP, SWEEP
   * V4_SWAP inner actions:
   *   SETTLE (intermediate, CONTRACT_BALANCE — transfers router's balance to PM)
   *   SWAP_EXACT_IN_SINGLE (intermediate → token, OPEN_DELTA — uses credit from SETTLE)
   *   TAKE_ALL (token)
   */
  async buildBuyTransactionMultiHop({
    tokenOut,
    amountIn,
    slippage = 1,
    recipient,
    deadline = null,
    intermediateToken,
    pairAddress = null,
  }) {
    // First try single-hop (pool might be token/WETH despite quoteToken hint)
    const singleHop = await this.buildBuyTransaction({
      tokenOut, amountIn, slippage, recipient, deadline, pairAddress,
      quoteTokenAddress: intermediateToken,
    });
    if (singleHop) return singleHop;

    if (!intermediateToken) {
      console.log('[V4] No intermediate token for multi-hop, cannot proceed');
      return null;
    }

    console.log(`[V4] Building multi-hop buy (V3+V4): WETH -V3-> ${intermediateToken.slice(0, 10)}... -V4-> ${tokenOut.slice(0, 10)}...`);

    const amountInWei = typeof amountIn === 'string' ? ethers.parseEther(amountIn) : amountIn;

    // Resolve the target V4 pool (intermediateToken/tokenOut)
    const targetPoolKey = await this.resolvePoolKey(tokenOut, pairAddress, intermediateToken);
    if (!targetPoolKey) {
      console.log('[V4] Could not find target pool, falling back');
      return null;
    }

    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;

    // --- Resolve V3 fee tier for WETH/intermediate ---
    const v3Fee = await this._resolveV3Fee(this.wethAddress, intermediateToken, amountInWei);

    // --- Pre-quote V3 to get expected intermediate output ---
    // We need the exact intermediate amount for the V4 swap (OPEN_DELTA doesn't work here
    // because after SETTLE the delta is positive/credit, but _mapInputAmount checks for debt).
    const quotedIntermediate = await this._quoteV3ExactInput(this.wethAddress, intermediateToken, v3Fee, amountInWei);
    if (!quotedIntermediate || quotedIntermediate === 0n) {
      console.log('[V4] V3 quote returned 0 for WETH→intermediate, cannot build multi-hop');
      return null;
    }

    // Apply 0.5% buffer: actual V3 output may differ slightly from quote due to block timing.
    // Using slightly less ensures the router always has enough intermediate tokens to cover.
    const v4SwapAmount = quotedIntermediate * 995n / 1000n;
    console.log(`[V4] V3 quoted ${quotedIntermediate.toString()} intermediate, using ${v4SwapAmount.toString()} for V4 swap`);

    // --- Step 1: V3 swap WETH → intermediate ---
    const v3Path = ethers.solidityPacked(
      ['address', 'uint24', 'address'],
      [this.wethAddress, v3Fee, intermediateToken]
    );
    const v3Input = abiCoder.encode(
      ['address', 'uint256', 'uint256', 'bytes', 'bool'],
      [ADDRESS_THIS, amountInWei, 0n, v3Path, false] // output stays in router, router pays
    );

    // --- Step 2: V4 swap intermediate → token ---
    const intermediateLower = intermediateToken.toLowerCase();
    const zeroForOne = targetPoolKey.currency0.toLowerCase() === intermediateLower;

    // V4 inner actions: SWAP(exact amount) → SETTLE(exact debt) → TAKE_ALL
    // SWAP creates debt for intermediate, SETTLE pays that exact debt from router's balance.
    const v4Actions = ethers.concat([
      new Uint8Array([Actions.SWAP_EXACT_IN_SINGLE]),
      new Uint8Array([Actions.SETTLE]),
      new Uint8Array([Actions.TAKE_ALL]),
    ]);

    const swapParams = this._encodeSwapExactInSingle(targetPoolKey, zeroForOne, v4SwapAmount, 0n);
    const settleParams = abiCoder.encode(
      ['address', 'uint256', 'bool'],
      [intermediateToken, v4SwapAmount, false] // settle exact debt amount, router pays
    );
    const takeParams = abiCoder.encode(
      ['address', 'uint256'],
      [tokenOut, 0n]
    );

    const v4Input = this._encodeV4SwapInput(v4Actions, [swapParams, settleParams, takeParams]);

    // --- Top-level commands ---
    const commands = ethers.concat([
      new Uint8Array([Commands.WRAP_ETH]),
      new Uint8Array([Commands.V3_SWAP_EXACT_IN]),
      new Uint8Array([Commands.V4_SWAP]),
      new Uint8Array([Commands.SWEEP]),
    ]);

    const wrapInput = abiCoder.encode(['address', 'uint256'], [ADDRESS_THIS, amountInWei]);
    const sweepInput = abiCoder.encode(['address', 'address', 'uint256'], [tokenOut, recipient, 0n]);

    const executeData = this.router.interface.encodeFunctionData(
      'execute',
      [commands, [wrapInput, v3Input, v4Input, sweepInput], txDeadline]
    );

    console.log(`[V4] Multi-hop buy tx built (V3+V4): WETH -V3-> ${intermediateToken.slice(0, 10)}... -V4-> ${tokenOut.slice(0, 10)}...`);

    return {
      transaction: {
        to: this.universalRouterAddress,
        data: executeData,
        value: amountInWei.toString(),
      },
      quote: {
        amountIn: amountInWei.toString(),
        amountInFormatted: ethers.formatEther(amountInWei),
        expectedOut: '0',
        amountOutMin: '0',
        fee: targetPoolKey.fee,
        tickSpacing: targetPoolKey.tickSpacing,
        hooks: targetPoolKey.hooks,
        feeFormatted: `${targetPoolKey.fee / 10000}%`,
        slippage,
        deadline: txDeadline,
        router: this.universalRouterAddress,
        dexType: 'v4',
        isMultiHop: true,
        v3IntermediateFee: v3Fee,
        poolId: pairAddress || null,
      },
    };
  }

  // ============ SELL (Token → ETH) ============

  /**
   * Build SELL transaction (Token -> ETH)
   *
   * Top-level commands: V4_SWAP, UNWRAP_WETH
   * V4_SWAP inner actions: SWAP_EXACT_IN_SINGLE, SETTLE_ALL(token, amount), TAKE(WETH, ADDRESS_THIS, 0)
   *
   * NOTE: SETTLE_ALL pulls tokens via Permit2, so approval target must be Permit2, not the router.
   */
  async buildSellTransaction({
    tokenIn,
    amountIn,
    tokenDecimals = 18,
    slippage = 1,
    recipient,
    deadline = null,
    pairAddress = null,
  }) {
    console.log(`[V4] buildSellTransaction: ${tokenIn} on ${this.chainName}`);

    const amountInWei = typeof amountIn === 'string'
      ? ethers.parseUnits(amountIn, tokenDecimals)
      : amountIn;

    // Resolve pool key
    const poolKey = await this.resolvePoolKey(tokenIn, pairAddress);
    if (!poolKey) {
      console.log(`[V4] No V4 pool found for ${tokenIn}/ETH`);
      return null;
    }

    // Check if pool is ETH-paired (either WETH or native address(0))
    const ethType = this._isEthPaired(poolKey);
    if (!ethType) {
      console.log(`[V4] Sell: Pool is not ETH-paired (${poolKey.currency0.slice(0, 10)}/${poolKey.currency1.slice(0, 10)}), need multi-hop`);
      return null;
    }

    const isNative = ethType === 'native';
    const ethCurrency = isNative ? NATIVE_ETH : this.wethAddress;

    // Determine swap direction (selling token for ETH/WETH)
    const tokenLower = tokenIn.toLowerCase();
    const zeroForOne = poolKey.currency0.toLowerCase() === tokenLower;

    // Get quote
    let amountOutMin = 0n;
    const amountOutQuote = await this._tryQuote(poolKey, zeroForOne, amountInWei);
    if (amountOutQuote) {
      // Price impact protection: reject trades with excessive slippage from thin pools
      const impact = await this._checkPriceImpact(poolKey, zeroForOne, amountInWei, amountOutQuote);
      if (impact !== null) {
        console.log(`[V4] Rejecting sell: price impact ${impact.toFixed(1)}% is too high`);
        return null;
      }

      const slippageBps = BigInt(Math.floor((100 - slippage) * 100));
      amountOutMin = amountOutQuote * slippageBps / 10000n;
      console.log(`[V4] Quote: expectedOut=${amountOutQuote}, amountOutMin=${amountOutMin}`);
    } else {
      console.log(`[V4] Warning: Could not get quote, using amountOutMin=0`);
    }

    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;

    let commands, inputs;
    if (isNative) {
      // Native ETH pool: TAKE sends ETH directly to recipient, no UNWRAP needed
      const v4Actions = ethers.concat([
        new Uint8Array([Actions.SWAP_EXACT_IN_SINGLE]),
        new Uint8Array([Actions.SETTLE_ALL]),
        new Uint8Array([Actions.TAKE]),
      ]);

      const swapParams = this._encodeSwapExactInSingle(poolKey, zeroForOne, amountInWei, amountOutMin);
      const settleParams = abiCoder.encode(
        ['address', 'uint256'],
        [tokenIn, amountInWei]
      );
      const takeParams = abiCoder.encode(
        ['address', 'address', 'uint256'],
        [NATIVE_ETH, recipient, amountOutMin] // TAKE native ETH directly to user
      );

      const v4Input = this._encodeV4SwapInput(v4Actions, [swapParams, settleParams, takeParams]);

      // Only V4_SWAP — no UNWRAP_WETH needed
      commands = ethers.concat([
        new Uint8Array([Commands.V4_SWAP]),
      ]);
      inputs = [v4Input];
    } else {
      // WETH pool: TAKE WETH to router, then UNWRAP_WETH to recipient
      const v4Actions = ethers.concat([
        new Uint8Array([Actions.SWAP_EXACT_IN_SINGLE]),
        new Uint8Array([Actions.SETTLE_ALL]),
        new Uint8Array([Actions.TAKE]),
      ]);

      const swapParams = this._encodeSwapExactInSingle(poolKey, zeroForOne, amountInWei, amountOutMin);
      const settleParams = abiCoder.encode(
        ['address', 'uint256'],
        [tokenIn, amountInWei]
      );
      const takeParams = abiCoder.encode(
        ['address', 'address', 'uint256'],
        [this.wethAddress, ADDRESS_THIS, 0] // TAKE WETH to router for unwrapping
      );

      const v4Input = this._encodeV4SwapInput(v4Actions, [swapParams, settleParams, takeParams]);

      const unwrapInput = abiCoder.encode(
        ['address', 'uint256'],
        [recipient, amountOutMin]
      );

      commands = ethers.concat([
        new Uint8Array([Commands.V4_SWAP]),
        new Uint8Array([Commands.UNWRAP_WETH]),
      ]);
      inputs = [v4Input, unwrapInput];
    }

    const executeData = this.router.interface.encodeFunctionData(
      'execute',
      [commands, inputs, txDeadline]
    );

    return {
      transaction: {
        to: this.universalRouterAddress,
        data: executeData,
        value: '0',
      },
      quote: {
        amountIn: amountInWei.toString(),
        expectedOut: amountOutQuote ? amountOutQuote.toString() : '0',
        expectedOutFormatted: amountOutQuote ? ethers.formatEther(amountOutQuote) : '0',
        amountOutMin: amountOutMin.toString(),
        amountOutMinFormatted: ethers.formatEther(amountOutMin),
        fee: poolKey.fee,
        tickSpacing: poolKey.tickSpacing,
        hooks: poolKey.hooks,
        feeFormatted: `${poolKey.fee / 10000}%`,
        slippage,
        deadline: txDeadline,
        router: this.universalRouterAddress,
        dexType: 'v4',
      },
    };
  }

  /**
   * Multi-hop sell: Token → intermediateToken (via V4) → WETH (via V3) → ETH
   *
   * Uses V4 for the token/intermediate leg and V3 for the intermediate/WETH leg.
   * Mixed V3+V4 routing in a single Universal Router tx.
   *
   * Top-level commands: V4_SWAP, V3_SWAP_EXACT_IN, UNWRAP_WETH
   * V4_SWAP inner actions:
   *   SWAP_EXACT_IN_SINGLE (token → intermediate)
   *   SETTLE_ALL (token — pulled via Permit2)
   *   TAKE_PORTION (intermediate → router, 100% of credit)
   */
  async buildSellTransactionMultiHop({
    tokenIn,
    amountIn,
    tokenDecimals = 18,
    slippage = 1,
    recipient,
    deadline = null,
    intermediateToken,
    pairAddress = null,
  }) {
    // Try single-hop first (pool might be token/WETH despite quoteToken hint)
    const singleHop = await this.buildSellTransaction({
      tokenIn, amountIn, tokenDecimals, slippage, recipient, deadline, pairAddress,
    });
    if (singleHop) return singleHop;

    if (!intermediateToken) {
      console.log('[V4] No intermediate token for multi-hop sell, cannot proceed');
      return null;
    }

    console.log(`[V4] Building multi-hop sell (V4+V3): ${tokenIn.slice(0, 10)}... -V4-> ${intermediateToken.slice(0, 10)}... -V3-> WETH`);

    const amountInWei = typeof amountIn === 'string'
      ? ethers.parseUnits(amountIn, tokenDecimals)
      : amountIn;

    // Resolve the target V4 pool (tokenIn/intermediateToken)
    const targetPoolKey = await this.resolvePoolKey(tokenIn, pairAddress, intermediateToken);
    if (!targetPoolKey) {
      console.log('[V4] Could not find target pool for multi-hop sell');
      return null;
    }

    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;

    // --- Resolve V3 fee tier for intermediate/WETH ---
    // Test with WETH→intermediate direction (known 18 decimals) since fee tier is same both ways
    const v3Fee = await this._resolveV3Fee(this.wethAddress, intermediateToken, ethers.parseEther('0.001'));

    // --- Step 1: V4 swap token → intermediate ---
    const tokenLower = tokenIn.toLowerCase();
    const zeroForOne = targetPoolKey.currency0.toLowerCase() === tokenLower;

    // 3 inner actions: SWAP → SETTLE_ALL → TAKE_PORTION(100% to router)
    // TAKE_PORTION uses _getFullCredit() internally so no pre-quote needed.
    // Unlike TAKE (overflows int128 with large sentinels) or TAKE_ALL (sends to user),
    // TAKE_PORTION takes a bips percentage of the full credit to a specific recipient.
    const v4Actions = ethers.concat([
      new Uint8Array([Actions.SWAP_EXACT_IN_SINGLE]),
      new Uint8Array([Actions.SETTLE_ALL]),
      new Uint8Array([Actions.TAKE_PORTION]),
    ]);

    const swapParams = this._encodeSwapExactInSingle(targetPoolKey, zeroForOne, amountInWei, 0n);
    const settleParams = abiCoder.encode(
      ['address', 'uint256'],
      [tokenIn, amountInWei]
    );
    const takePortionParams = abiCoder.encode(
      ['address', 'address', 'uint256'],
      [intermediateToken, ADDRESS_THIS, 10000n] // 10000 bips = 100% of credit to router
    );

    const v4Input = this._encodeV4SwapInput(v4Actions, [swapParams, settleParams, takePortionParams]);

    // --- Step 2: V3 swap intermediate → WETH ---
    const v3Path = ethers.solidityPacked(
      ['address', 'uint24', 'address'],
      [intermediateToken, v3Fee, this.wethAddress]
    );
    const v3Input = abiCoder.encode(
      ['address', 'uint256', 'uint256', 'bytes', 'bool'],
      [ADDRESS_THIS, UR_CONTRACT_BALANCE, 0n, v3Path, false] // MaxUint256 = use router's balance
    );

    // --- Top-level commands ---
    const commands = ethers.concat([
      new Uint8Array([Commands.V4_SWAP]),
      new Uint8Array([Commands.V3_SWAP_EXACT_IN]),
      new Uint8Array([Commands.UNWRAP_WETH]),
    ]);

    const unwrapInput = abiCoder.encode(['address', 'uint256'], [recipient, 0n]);

    const executeData = this.router.interface.encodeFunctionData(
      'execute',
      [commands, [v4Input, v3Input, unwrapInput], txDeadline]
    );

    console.log(`[V4] Multi-hop sell tx built (V4+V3): ${tokenIn.slice(0, 10)}... -V4-> ${intermediateToken.slice(0, 10)}... -V3-> WETH`);

    return {
      transaction: {
        to: this.universalRouterAddress,
        data: executeData,
        value: '0',
      },
      quote: {
        amountIn: amountInWei.toString(),
        expectedOut: '0',
        expectedOutFormatted: '0',
        amountOutMin: '0',
        amountOutMinFormatted: '0',
        fee: targetPoolKey.fee,
        tickSpacing: targetPoolKey.tickSpacing,
        hooks: targetPoolKey.hooks,
        feeFormatted: `${targetPoolKey.fee / 10000}%`,
        slippage,
        deadline: txDeadline,
        router: this.universalRouterAddress,
        dexType: 'v4',
        isMultiHop: true,
        v3IntermediateFee: v3Fee,
      },
    };
  }

  // ============ APPROVAL ============

  /**
   * Build APPROVE transaction.
   * For V4 sells, approval target MUST be Permit2, not the router.
   * The spender parameter allows the caller to override (routerFactory passes Permit2 for V4).
   */
  buildApproveTransaction(tokenAddress, spender = null, amount = null) {
    const approveAmount = amount || ethers.MaxUint256;
    const spenderAddress = spender || PERMIT2;

    const iface = new ethers.Interface(ERC20_ABI);
    const data = iface.encodeFunctionData('approve', [spenderAddress, approveAmount]);

    return {
      transaction: {
        to: tokenAddress,
        data,
        value: '0',
      },
      spender: spenderAddress,
      amount: approveAmount.toString(),
    };
  }

  /**
   * Check ERC20 allowance against Permit2 (step 1 for sells).
   */
  async checkAllowance(tokenAddress, owner, spender = null) {
    const token = new ethers.Contract(tokenAddress, ERC20_ABI, this.provider);
    const spenderAddress = spender || PERMIT2;

    const allowance = await token.allowance(owner, spenderAddress);

    return {
      allowance: allowance.toString(),
      hasAllowance: allowance > 0n,
      isUnlimited: allowance >= ethers.MaxUint256 / 2n,
    };
  }

  /**
   * Check Permit2 internal allowance (step 2 for sells).
   * This is the allowance Permit2 grants to the Universal Router.
   */
  async checkPermit2Allowance(tokenAddress, owner) {
    const permit2 = new ethers.Contract(PERMIT2, PERMIT2_ABI, this.provider);
    const [amount, expiration] = await permit2.allowance(owner, tokenAddress, this.universalRouterAddress);

    const now = Math.floor(Date.now() / 1000);
    const isValid = BigInt(amount) > 0n && Number(expiration) > now;

    return {
      amount: amount.toString(),
      expiration: Number(expiration),
      isValid,
    };
  }

  /**
   * Build Permit2.approve(token, UniversalRouter, amount, expiration) transaction.
   * This grants the Universal Router permission to pull tokens via Permit2.
   */
  buildPermit2ApproveTransaction(tokenAddress) {
    const iface = new ethers.Interface(PERMIT2_ABI);
    const maxUint160 = BigInt('0xffffffffffffffffffffffffffffffffffffffff');
    const expiration = Math.floor(Date.now() / 1000) + 86400 * 30; // 30 days

    const data = iface.encodeFunctionData('approve', [
      tokenAddress,
      this.universalRouterAddress,
      maxUint160,
      expiration,
    ]);

    return {
      transaction: {
        to: PERMIT2,
        data,
        value: '0',
      },
    };
  }
}

// Export class and Permit2 constant for use by routerFactory
UniswapV4Router.PERMIT2 = PERMIT2;

module.exports = UniswapV4Router;
