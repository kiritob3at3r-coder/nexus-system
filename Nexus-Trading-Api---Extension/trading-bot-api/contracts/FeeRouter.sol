// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title FeeRouter
 * @notice Routes trades through DEX with fee collection
 * @dev Accumulates fees until threshold, then auto-sends to treasury
 * 
 * Deploy one instance per chain:
 * - Ethereum, Base, Arbitrum, Polygon, Avalanche, BSC
 */

interface IUniswapV2Router {
    function swapExactETHForTokens(
        uint amountOutMin,
        address[] calldata path,
        address to,
        uint deadline
    ) external payable returns (uint[] memory amounts);
    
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

contract FeeRouter is ReentrancyGuard, Ownable {
    using SafeERC20 for IERC20;
    
    // ============ STATE VARIABLES ============
    
    IUniswapV2Router public dexRouter;
    address public WETH;
    address public treasury;
    
    // Fee configuration (in basis points, 100 = 1%)
    uint256 public feeBps = 20; // 0.2% default
    uint256 public collectThreshold = 0.01 ether;
    
    // Accumulated fees
    uint256 public accumulatedETH;
    mapping(address => uint256) public accumulatedTokens;
    
    // Stats
    uint256 public totalTrades;
    uint256 public totalVolumeETH;
    uint256 public totalFeesCollectedETH;
    
    // ============ EVENTS ============
    
    event Buy(
        address indexed user,
        address indexed token,
        uint256 amountIn,
        uint256 amountOut,
        uint256 fee
    );
    
    event Sell(
        address indexed user,
        address indexed token,
        uint256 amountIn,
        uint256 amountOut,
        uint256 fee
    );
    
    event FeesCollected(
        address indexed token,
        uint256 amount,
        address indexed treasury
    );
    
    event FeeUpdated(uint256 oldFee, uint256 newFee);
    event ThresholdUpdated(uint256 oldThreshold, uint256 newThreshold);
    event TreasuryUpdated(address oldTreasury, address newTreasury);
    event RouterUpdated(address oldRouter, address newRouter);
    
    // ============ CONSTRUCTOR ============
    
    constructor(
        address _dexRouter,
        address _treasury
    ) {
        require(_dexRouter != address(0), "Invalid router");
        require(_treasury != address(0), "Invalid treasury");
        
        dexRouter = IUniswapV2Router(_dexRouter);
        WETH = dexRouter.WETH();
        treasury = _treasury;
    }
    
    // ============ BUY FUNCTIONS ============
    
    /**
     * @notice Buy tokens with ETH (fee taken from ETH input)
     * @param tokenOut Token to buy
     * @param amountOutMin Minimum tokens to receive (slippage protection)
     * @param deadline Transaction deadline
     */
    function buyToken(
        address tokenOut,
        uint256 amountOutMin,
        uint256 deadline
    ) external payable nonReentrant {
        require(msg.value > 0, "No ETH sent");
        require(tokenOut != address(0), "Invalid token");
        
        // Calculate fee
        uint256 fee = (msg.value * feeBps) / 10000;
        uint256 swapAmount = msg.value - fee;
        
        // Accumulate fee
        accumulatedETH += fee;
        
        // Build path
        address[] memory path = new address[](2);
        path[0] = WETH;
        path[1] = tokenOut;
        
        // Execute swap
        uint256[] memory amounts = dexRouter.swapExactETHForTokens{value: swapAmount}(
            amountOutMin,
            path,
            msg.sender,
            deadline
        );
        
        // Update stats
        totalTrades++;
        totalVolumeETH += msg.value;
        
        emit Buy(msg.sender, tokenOut, msg.value, amounts[1], fee);
        
        // Auto-collect if threshold reached
        _tryCollectETH();
    }
    
    /**
     * @notice Buy tokens with multi-hop route
     * @param path Swap path (WETH -> ... -> tokenOut)
     * @param amountOutMin Minimum tokens to receive
     * @param deadline Transaction deadline
     */
    function buyTokenWithPath(
        address[] calldata path,
        uint256 amountOutMin,
        uint256 deadline
    ) external payable nonReentrant {
        require(msg.value > 0, "No ETH sent");
        require(path.length >= 2, "Invalid path");
        require(path[0] == WETH, "Path must start with WETH");
        
        // Calculate fee
        uint256 fee = (msg.value * feeBps) / 10000;
        uint256 swapAmount = msg.value - fee;
        
        // Accumulate fee
        accumulatedETH += fee;
        
        // Execute swap
        uint256[] memory amounts = dexRouter.swapExactETHForTokens{value: swapAmount}(
            amountOutMin,
            path,
            msg.sender,
            deadline
        );
        
        // Update stats
        totalTrades++;
        totalVolumeETH += msg.value;
        
        emit Buy(msg.sender, path[path.length - 1], msg.value, amounts[amounts.length - 1], fee);
        
        _tryCollectETH();
    }
    
    // ============ SELL FUNCTIONS ============
    
    /**
     * @notice Sell tokens for ETH (fee taken from ETH output)
     * @param tokenIn Token to sell
     * @param amountIn Amount of tokens to sell
     * @param amountOutMin Minimum ETH to receive
     * @param deadline Transaction deadline
     */
    function sellToken(
        address tokenIn,
        uint256 amountIn,
        uint256 amountOutMin,
        uint256 deadline
    ) external nonReentrant {
        require(amountIn > 0, "No tokens");
        require(tokenIn != address(0), "Invalid token");
        
        // Transfer tokens from user
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        
        // Approve router
        IERC20(tokenIn).safeApprove(address(dexRouter), amountIn);
        
        // Build path
        address[] memory path = new address[](2);
        path[0] = tokenIn;
        path[1] = WETH;
        
        // Get balance before
        uint256 balanceBefore = address(this).balance;
        
        // Execute swap (use supporting fee on transfer for safety)
        try dexRouter.swapExactTokensForETHSupportingFeeOnTransferTokens(
            amountIn,
            amountOutMin,
            path,
            address(this), // Receive to this contract first
            deadline
        ) {} catch {
            // Fallback to regular swap if token doesn't have transfer fees
            dexRouter.swapExactTokensForETH(
                amountIn,
                amountOutMin,
                path,
                address(this),
                deadline
            );
        }
        
        // Calculate received ETH
        uint256 receivedETH = address(this).balance - balanceBefore;
        
        // Calculate and accumulate fee
        uint256 fee = (receivedETH * feeBps) / 10000;
        uint256 userAmount = receivedETH - fee;
        accumulatedETH += fee;
        
        // Send ETH to user
        (bool success, ) = payable(msg.sender).call{value: userAmount}("");
        require(success, "ETH transfer failed");
        
        // Update stats
        totalTrades++;
        totalVolumeETH += receivedETH;
        
        emit Sell(msg.sender, tokenIn, amountIn, userAmount, fee);
        
        _tryCollectETH();
    }
    
    /**
     * @notice Sell tokens with multi-hop route
     */
    function sellTokenWithPath(
        address[] calldata path,
        uint256 amountIn,
        uint256 amountOutMin,
        uint256 deadline
    ) external nonReentrant {
        require(amountIn > 0, "No tokens");
        require(path.length >= 2, "Invalid path");
        require(path[path.length - 1] == WETH, "Path must end with WETH");
        
        address tokenIn = path[0];
        
        // Transfer tokens from user
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        
        // Approve router
        IERC20(tokenIn).safeApprove(address(dexRouter), amountIn);
        
        // Get balance before
        uint256 balanceBefore = address(this).balance;
        
        // Execute swap
        try dexRouter.swapExactTokensForETHSupportingFeeOnTransferTokens(
            amountIn,
            amountOutMin,
            path,
            address(this),
            deadline
        ) {} catch {
            dexRouter.swapExactTokensForETH(
                amountIn,
                amountOutMin,
                path,
                address(this),
                deadline
            );
        }
        
        // Calculate received ETH
        uint256 receivedETH = address(this).balance - balanceBefore;
        
        // Calculate and accumulate fee
        uint256 fee = (receivedETH * feeBps) / 10000;
        uint256 userAmount = receivedETH - fee;
        accumulatedETH += fee;
        
        // Send ETH to user
        (bool success, ) = payable(msg.sender).call{value: userAmount}("");
        require(success, "ETH transfer failed");
        
        totalTrades++;
        totalVolumeETH += receivedETH;
        
        emit Sell(msg.sender, tokenIn, amountIn, userAmount, fee);
        
        _tryCollectETH();
    }
    
    // ============ FEE COLLECTION ============
    
    /**
     * @notice Try to collect ETH fees if threshold reached
     */
    function _tryCollectETH() internal {
        if (accumulatedETH >= collectThreshold) {
            uint256 toSend = accumulatedETH;
            accumulatedETH = 0;
            totalFeesCollectedETH += toSend;
            
            (bool success, ) = payable(treasury).call{value: toSend}("");
            require(success, "Fee transfer failed");
            
            emit FeesCollected(address(0), toSend, treasury);
        }
    }
    
    /**
     * @notice Manual fee collection (owner only)
     */
    function collectFees() external onlyOwner {
        if (accumulatedETH > 0) {
            uint256 toSend = accumulatedETH;
            accumulatedETH = 0;
            totalFeesCollectedETH += toSend;
            
            (bool success, ) = payable(treasury).call{value: toSend}("");
            require(success, "Fee transfer failed");
            
            emit FeesCollected(address(0), toSend, treasury);
        }
    }
    
    /**
     * @notice Collect accumulated token fees
     */
    function collectTokenFees(address token) external onlyOwner {
        uint256 amount = accumulatedTokens[token];
        require(amount > 0, "No fees");
        
        accumulatedTokens[token] = 0;
        IERC20(token).safeTransfer(treasury, amount);
        
        emit FeesCollected(token, amount, treasury);
    }
    
    // ============ VIEW FUNCTIONS ============
    
    /**
     * @notice Get quote for buying tokens
     */
    function getBuyQuote(
        address tokenOut,
        uint256 amountIn
    ) external view returns (
        uint256 fee,
        uint256 amountAfterFee,
        uint256 expectedOut
    ) {
        fee = (amountIn * feeBps) / 10000;
        amountAfterFee = amountIn - fee;
        
        address[] memory path = new address[](2);
        path[0] = WETH;
        path[1] = tokenOut;
        
        try dexRouter.getAmountsOut(amountAfterFee, path) returns (uint256[] memory amounts) {
            expectedOut = amounts[1];
        } catch {
            expectedOut = 0;
        }
    }
    
    /**
     * @notice Get quote for selling tokens
     */
    function getSellQuote(
        address tokenIn,
        uint256 amountIn
    ) external view returns (
        uint256 expectedOutBeforeFee,
        uint256 fee,
        uint256 expectedOutAfterFee
    ) {
        address[] memory path = new address[](2);
        path[0] = tokenIn;
        path[1] = WETH;
        
        try dexRouter.getAmountsOut(amountIn, path) returns (uint256[] memory amounts) {
            expectedOutBeforeFee = amounts[1];
            fee = (expectedOutBeforeFee * feeBps) / 10000;
            expectedOutAfterFee = expectedOutBeforeFee - fee;
        } catch {
            expectedOutBeforeFee = 0;
            fee = 0;
            expectedOutAfterFee = 0;
        }
    }
    
    /**
     * @notice Get contract stats
     */
    function getStats() external view returns (
        uint256 _totalTrades,
        uint256 _totalVolumeETH,
        uint256 _totalFeesCollectedETH,
        uint256 _pendingFees,
        uint256 _feeBps,
        uint256 _collectThreshold
    ) {
        return (
            totalTrades,
            totalVolumeETH,
            totalFeesCollectedETH,
            accumulatedETH,
            feeBps,
            collectThreshold
        );
    }
    
    // ============ ADMIN FUNCTIONS ============
    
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
    
    function setRouter(address _router) external onlyOwner {
        require(_router != address(0), "Invalid router");
        emit RouterUpdated(address(dexRouter), _router);
        dexRouter = IUniswapV2Router(_router);
        WETH = dexRouter.WETH();
    }
    
    /**
     * @notice Emergency withdraw (owner only)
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
    
    // ============ RECEIVE ETH ============
    
    receive() external payable {}
}
