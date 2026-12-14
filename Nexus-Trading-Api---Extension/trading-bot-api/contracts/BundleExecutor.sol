// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title BundleExecutor
 * @notice Executes bundled transactions (approve + swap) with fee collection
 * @dev 
 *   Flow:
 *   1. User signs transaction in extension
 *   2. Backend receives signed tx
 *   3. Backend calls this contract's execute functions
 *   4. Contract executes the swap on DEX, takes fee, sends tokens to user
 * 
 *   For BUY: User sends ETH → Contract swaps on DEX → Takes fee → Sends tokens to user
 *   For SELL: User approves this contract → Contract pulls tokens → Swaps on DEX → Takes fee → Sends ETH to user
 */

interface IUniswapV2Router {
    function swapExactETHForTokens(
        uint amountOutMin,
        address[] calldata path,
        address to,
        uint deadline
    ) external payable returns (uint[] memory amounts);
    
    function swapExactETHForTokensSupportingFeeOnTransferTokens(
        uint amountOutMin,
        address[] calldata path,
        address to,
        uint deadline
    ) external payable;
    
    function swapExactTokensForETH(
        uint amountIn,
        uint amountOutMin,
        address[] calldata path,
        address to,
        uint deadline
    ) external returns (uint[] memory amounts);
    
    function swapExactTokensForETHSupportingFeeOnTransferTokens(
        uint amountIn,
        uint amountOutMin,
        address[] calldata path,
        address to,
        uint deadline
    ) external;
    
    function getAmountsOut(
        uint amountIn, 
        address[] memory path
    ) external view returns (uint[] memory amounts);
    
    function WETH() external pure returns (address);
}

interface IUniswapV2Factory {
    function getPair(address tokenA, address tokenB) external view returns (address pair);
}

contract BundleExecutor is ReentrancyGuard, Ownable {
    using SafeERC20 for IERC20;
    
    // ============ STATE VARIABLES ============
    
    address public treasury;
    
    // Fee in basis points (100 = 1%, 20 = 0.2%)
    uint256 public feeBps = 20; // 0.2% default
    
    // Threshold to auto-send fees to treasury
    uint256 public collectThreshold = 0.01 ether;
    
    // Accumulated fees (in native token)
    uint256 public accumulatedFees;
    
    // Whitelisted routers (can add multiple DEXes)
    mapping(address => bool) public whitelistedRouters;
    
    // Fee exempt addresses
    mapping(address => bool) public feeExempt;
    
    // Stats
    uint256 public totalTrades;
    uint256 public totalVolume;
    uint256 public totalFeesCollected;
    
    // ============ EVENTS ============
    
    event BuyExecuted(
        address indexed user,
        address indexed token,
        address indexed router,
        uint256 amountIn,
        uint256 amountOut,
        uint256 fee
    );
    
    event SellExecuted(
        address indexed user,
        address indexed token,
        address indexed router,
        uint256 amountIn,
        uint256 amountOut,
        uint256 fee
    );
    
    event FeesCollected(uint256 amount, address indexed treasury);
    event RouterWhitelisted(address indexed router, bool status);
    event FeeExemptSet(address indexed user, bool status);
    event FeeUpdated(uint256 oldFee, uint256 newFee);
    event ThresholdUpdated(uint256 oldThreshold, uint256 newThreshold);
    event TreasuryUpdated(address oldTreasury, address newTreasury);
    
    // ============ CONSTRUCTOR ============
    
    constructor(address _treasury) {
        require(_treasury != address(0), "Invalid treasury");
        treasury = _treasury;
    }
    
    // ============ BUY FUNCTIONS ============
    
    /**
     * @notice Execute a buy order: ETH → Token
     * @param router DEX router address (must be whitelisted)
     * @param tokenOut Token to buy
     * @param amountOutMin Minimum tokens to receive (slippage protection)
     * @param deadline Transaction deadline
     * @param useTransferFee Use supportingFeeOnTransferTokens (for tax tokens)
     */
    function executeBuy(
        address router,
        address tokenOut,
        uint256 amountOutMin,
        uint256 deadline,
        bool useTransferFee
    ) external payable nonReentrant {
        require(msg.value > 0, "No ETH sent");
        require(whitelistedRouters[router], "Router not whitelisted");
        require(tokenOut != address(0), "Invalid token");
        
        // Calculate fee (if not exempt)
        uint256 fee = 0;
        uint256 swapAmount = msg.value;
        
        if (!feeExempt[msg.sender]) {
            fee = (msg.value * feeBps) / 10000;
            swapAmount = msg.value - fee;
            accumulatedFees += fee;
        }
        
        // Build path
        address WETH = IUniswapV2Router(router).WETH();
        address[] memory path = new address[](2);
        path[0] = WETH;
        path[1] = tokenOut;
        
        // Get balance before
        uint256 balanceBefore = IERC20(tokenOut).balanceOf(msg.sender);
        
        // Execute swap
        if (useTransferFee) {
            IUniswapV2Router(router).swapExactETHForTokensSupportingFeeOnTransferTokens{value: swapAmount}(
                amountOutMin,
                path,
                msg.sender, // Tokens go directly to user
                deadline
            );
        } else {
            IUniswapV2Router(router).swapExactETHForTokens{value: swapAmount}(
                amountOutMin,
                path,
                msg.sender,
                deadline
            );
        }
        
        // Calculate actual amount received
        uint256 amountReceived = IERC20(tokenOut).balanceOf(msg.sender) - balanceBefore;
        
        // Update stats
        totalTrades++;
        totalVolume += msg.value;
        
        emit BuyExecuted(msg.sender, tokenOut, router, msg.value, amountReceived, fee);
        
        // Auto-collect if threshold reached
        _tryCollectFees();
    }
    
    /**
     * @notice Execute a buy with custom path (for multi-hop)
     */
    function executeBuyWithPath(
        address router,
        address[] calldata path,
        uint256 amountOutMin,
        uint256 deadline,
        bool useTransferFee
    ) external payable nonReentrant {
        require(msg.value > 0, "No ETH sent");
        require(whitelistedRouters[router], "Router not whitelisted");
        require(path.length >= 2, "Invalid path");
        
        address WETH = IUniswapV2Router(router).WETH();
        require(path[0] == WETH, "Path must start with WETH");
        
        uint256 fee = 0;
        uint256 swapAmount = msg.value;
        
        if (!feeExempt[msg.sender]) {
            fee = (msg.value * feeBps) / 10000;
            swapAmount = msg.value - fee;
            accumulatedFees += fee;
        }
        
        address tokenOut = path[path.length - 1];
        uint256 balanceBefore = IERC20(tokenOut).balanceOf(msg.sender);
        
        if (useTransferFee) {
            IUniswapV2Router(router).swapExactETHForTokensSupportingFeeOnTransferTokens{value: swapAmount}(
                amountOutMin,
                path,
                msg.sender,
                deadline
            );
        } else {
            IUniswapV2Router(router).swapExactETHForTokens{value: swapAmount}(
                amountOutMin,
                path,
                msg.sender,
                deadline
            );
        }
        
        uint256 amountReceived = IERC20(tokenOut).balanceOf(msg.sender) - balanceBefore;
        
        totalTrades++;
        totalVolume += msg.value;
        
        emit BuyExecuted(msg.sender, tokenOut, router, msg.value, amountReceived, fee);
        
        _tryCollectFees();
    }
    
    // ============ SELL FUNCTIONS ============
    
    /**
     * @notice Execute a sell order: Token → ETH
     * @dev User must approve this contract first, OR we can do permit if token supports it
     * @param router DEX router address
     * @param tokenIn Token to sell
     * @param amountIn Amount of tokens to sell
     * @param amountOutMin Minimum ETH to receive
     * @param deadline Transaction deadline
     * @param useTransferFee Use supportingFeeOnTransferTokens
     */
    function executeSell(
        address router,
        address tokenIn,
        uint256 amountIn,
        uint256 amountOutMin,
        uint256 deadline,
        bool useTransferFee
    ) external nonReentrant {
        require(amountIn > 0, "No tokens");
        require(whitelistedRouters[router], "Router not whitelisted");
        require(tokenIn != address(0), "Invalid token");
        
        // Pull tokens from user
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        
        // Approve router
        IERC20(tokenIn).safeApprove(router, amountIn);
        
        // Build path
        address WETH = IUniswapV2Router(router).WETH();
        address[] memory path = new address[](2);
        path[0] = tokenIn;
        path[1] = WETH;
        
        // Get balance before
        uint256 balanceBefore = address(this).balance;
        
        // Execute swap (receive ETH to this contract first)
        if (useTransferFee) {
            IUniswapV2Router(router).swapExactTokensForETHSupportingFeeOnTransferTokens(
                amountIn,
                amountOutMin,
                path,
                address(this), // Receive ETH to contract first to take fee
                deadline
            );
        } else {
            IUniswapV2Router(router).swapExactTokensForETH(
                amountIn,
                amountOutMin,
                path,
                address(this),
                deadline
            );
        }
        
        // Calculate received ETH
        uint256 receivedETH = address(this).balance - balanceBefore;
        
        // Calculate fee and send to user
        uint256 fee = 0;
        uint256 userAmount = receivedETH;
        
        if (!feeExempt[msg.sender]) {
            fee = (receivedETH * feeBps) / 10000;
            userAmount = receivedETH - fee;
            accumulatedFees += fee;
        }
        
        // Send ETH to user
        (bool success, ) = payable(msg.sender).call{value: userAmount}("");
        require(success, "ETH transfer failed");
        
        // Update stats
        totalTrades++;
        totalVolume += receivedETH;
        
        emit SellExecuted(msg.sender, tokenIn, router, amountIn, userAmount, fee);
        
        _tryCollectFees();
    }
    
    /**
     * @notice Execute sell with custom path
     */
    function executeSellWithPath(
        address router,
        address[] calldata path,
        uint256 amountIn,
        uint256 amountOutMin,
        uint256 deadline,
        bool useTransferFee
    ) external nonReentrant {
        require(amountIn > 0, "No tokens");
        require(whitelistedRouters[router], "Router not whitelisted");
        require(path.length >= 2, "Invalid path");
        
        address WETH = IUniswapV2Router(router).WETH();
        require(path[path.length - 1] == WETH, "Path must end with WETH");
        
        address tokenIn = path[0];
        
        // Pull tokens
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        IERC20(tokenIn).safeApprove(router, amountIn);
        
        uint256 balanceBefore = address(this).balance;
        
        if (useTransferFee) {
            IUniswapV2Router(router).swapExactTokensForETHSupportingFeeOnTransferTokens(
                amountIn,
                amountOutMin,
                path,
                address(this),
                deadline
            );
        } else {
            IUniswapV2Router(router).swapExactTokensForETH(
                amountIn,
                amountOutMin,
                path,
                address(this),
                deadline
            );
        }
        
        uint256 receivedETH = address(this).balance - balanceBefore;
        
        uint256 fee = 0;
        uint256 userAmount = receivedETH;
        
        if (!feeExempt[msg.sender]) {
            fee = (receivedETH * feeBps) / 10000;
            userAmount = receivedETH - fee;
            accumulatedFees += fee;
        }
        
        (bool success, ) = payable(msg.sender).call{value: userAmount}("");
        require(success, "ETH transfer failed");
        
        totalTrades++;
        totalVolume += receivedETH;
        
        emit SellExecuted(msg.sender, tokenIn, router, amountIn, userAmount, fee);
        
        _tryCollectFees();
    }
    
    // ============ APPROVE + SELL BUNDLE ============
    
    /**
     * @notice For tokens that support permit (EIP-2612), approve + sell in one tx
     * @dev This allows selling without prior approval transaction
     */
    function executeSellWithPermit(
        address router,
        address tokenIn,
        uint256 amountIn,
        uint256 amountOutMin,
        uint256 deadline,
        bool useTransferFee,
        // Permit params
        uint256 permitDeadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        require(amountIn > 0, "No tokens");
        require(whitelistedRouters[router], "Router not whitelisted");
        
        // Execute permit
        try IERC20Permit(tokenIn).permit(
            msg.sender,
            address(this),
            amountIn,
            permitDeadline,
            v,
            r,
            s
        ) {} catch {
            // Permit might have been used already, continue with existing allowance
        }
        
        // Now do the sell
        _executeSellInternal(router, tokenIn, amountIn, amountOutMin, deadline, useTransferFee);
    }
    
    function _executeSellInternal(
        address router,
        address tokenIn,
        uint256 amountIn,
        uint256 amountOutMin,
        uint256 deadline,
        bool useTransferFee
    ) internal {
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        IERC20(tokenIn).safeApprove(router, amountIn);
        
        address WETH = IUniswapV2Router(router).WETH();
        address[] memory path = new address[](2);
        path[0] = tokenIn;
        path[1] = WETH;
        
        uint256 balanceBefore = address(this).balance;
        
        if (useTransferFee) {
            IUniswapV2Router(router).swapExactTokensForETHSupportingFeeOnTransferTokens(
                amountIn,
                amountOutMin,
                path,
                address(this),
                deadline
            );
        } else {
            IUniswapV2Router(router).swapExactTokensForETH(
                amountIn,
                amountOutMin,
                path,
                address(this),
                deadline
            );
        }
        
        uint256 receivedETH = address(this).balance - balanceBefore;
        
        uint256 fee = 0;
        uint256 userAmount = receivedETH;
        
        if (!feeExempt[msg.sender]) {
            fee = (receivedETH * feeBps) / 10000;
            userAmount = receivedETH - fee;
            accumulatedFees += fee;
        }
        
        (bool success, ) = payable(msg.sender).call{value: userAmount}("");
        require(success, "ETH transfer failed");
        
        totalTrades++;
        totalVolume += receivedETH;
        
        emit SellExecuted(msg.sender, tokenIn, router, amountIn, userAmount, fee);
        
        _tryCollectFees();
    }
    
    // ============ FEE COLLECTION ============
    
    function _tryCollectFees() internal {
        if (accumulatedFees >= collectThreshold) {
            uint256 toSend = accumulatedFees;
            accumulatedFees = 0;
            totalFeesCollected += toSend;
            
            (bool success, ) = payable(treasury).call{value: toSend}("");
            if (success) {
                emit FeesCollected(toSend, treasury);
            } else {
                // If transfer fails, add back to accumulated
                accumulatedFees = toSend;
            }
        }
    }
    
    /**
     * @notice Force collect fees (owner only, in case auto-collect fails)
     */
    function collectFees() external onlyOwner {
        require(accumulatedFees > 0, "No fees");
        
        uint256 toSend = accumulatedFees;
        accumulatedFees = 0;
        totalFeesCollected += toSend;
        
        (bool success, ) = payable(treasury).call{value: toSend}("");
        require(success, "Transfer failed");
        
        emit FeesCollected(toSend, treasury);
    }
    
    // ============ VIEW FUNCTIONS ============
    
    function getQuote(
        address router,
        address tokenIn,
        address tokenOut,
        uint256 amountIn
    ) external view returns (uint256 amountOut, uint256 fee, uint256 amountAfterFee) {
        address WETH = IUniswapV2Router(router).WETH();
        
        address[] memory path = new address[](2);
        path[0] = tokenIn == address(0) ? WETH : tokenIn;
        path[1] = tokenOut == address(0) ? WETH : tokenOut;
        
        try IUniswapV2Router(router).getAmountsOut(amountIn, path) returns (uint256[] memory amounts) {
            amountOut = amounts[1];
        } catch {
            amountOut = 0;
        }
        
        fee = (amountIn * feeBps) / 10000;
        amountAfterFee = amountIn - fee;
    }
    
    function getStats() external view returns (
        uint256 _totalTrades,
        uint256 _totalVolume,
        uint256 _totalFeesCollected,
        uint256 _pendingFees,
        uint256 _feeBps,
        uint256 _collectThreshold
    ) {
        return (
            totalTrades,
            totalVolume,
            totalFeesCollected,
            accumulatedFees,
            feeBps,
            collectThreshold
        );
    }
    
    // ============ ADMIN FUNCTIONS ============
    
    function setRouter(address router, bool status) external onlyOwner {
        whitelistedRouters[router] = status;
        emit RouterWhitelisted(router, status);
    }
    
    function setFeeExempt(address user, bool status) external onlyOwner {
        feeExempt[user] = status;
        emit FeeExemptSet(user, status);
    }
    
    function setFeeBps(uint256 _feeBps) external onlyOwner {
        require(_feeBps <= 1000, "Fee too high"); // Max 10%
        emit FeeUpdated(feeBps, _feeBps);
        feeBps = _feeBps;
    }
    
    function setCollectThreshold(uint256 _threshold) external onlyOwner {
        emit ThresholdUpdated(collectThreshold, _threshold);
        collectThreshold = _threshold;
    }
    
    function setTreasury(address _treasury) external onlyOwner {
        require(_treasury != address(0), "Invalid treasury");
        emit TreasuryUpdated(treasury, _treasury);
        treasury = _treasury;
    }
    
    /**
     * @notice Emergency withdraw stuck tokens
     */
    function emergencyWithdraw(address token) external onlyOwner {
        if (token == address(0)) {
            uint256 balance = address(this).balance;
            (bool success, ) = payable(owner()).call{value: balance}("");
            require(success, "Transfer failed");
        } else {
            uint256 balance = IERC20(token).balanceOf(address(this));
            IERC20(token).safeTransfer(owner(), balance);
        }
    }
    
    // ============ RECEIVE ============
    
    receive() external payable {}
}

// Interface for EIP-2612 permit
interface IERC20Permit {
    function permit(
        address owner,
        address spender,
        uint256 value,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}
