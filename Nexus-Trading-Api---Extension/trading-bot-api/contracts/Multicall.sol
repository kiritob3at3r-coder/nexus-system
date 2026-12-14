// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/**
 * @title Multicall
 * @notice Executes multiple calls in a single transaction
 * @dev 
 *   Simple bundle executor - receives array of calls, executes them in sequence.
 *   Used for: approve + swap, or any other bundled operations.
 *   
 *   Fees are NOT handled here - they're just another transfer call in the bundle.
 *   
 *   Flow:
 *   1. Backend builds array of calls (approve, swap, fee transfer, etc.)
 *   2. User signs single TX to this contract
 *   3. Contract executes all calls in sequence
 */
contract Multicall {
    
    struct Call {
        address target;     // Contract to call
        uint256 value;      // ETH to send with call
        bytes callData;     // Encoded function call
    }
    
    event MulticallExecuted(address indexed sender, uint256 callCount, bool[] results);
    event CallFailed(uint256 index, bytes reason);
    
    /**
     * @notice Execute multiple calls in sequence
     * @param calls Array of calls to execute
     * @return results Array of success/fail for each call
     * @return returnData Array of return data from each call
     */
    function multicall(Call[] calldata calls) 
        external 
        payable 
        returns (bool[] memory results, bytes[] memory returnData) 
    {
        results = new bool[](calls.length);
        returnData = new bytes[](calls.length);
        
        for (uint256 i = 0; i < calls.length; i++) {
            (bool success, bytes memory data) = calls[i].target.call{value: calls[i].value}(
                calls[i].callData
            );
            
            results[i] = success;
            returnData[i] = data;
            
            // If a call fails, revert entire transaction
            if (!success) {
                emit CallFailed(i, data);
                revert(_getRevertMsg(data));
            }
        }
        
        emit MulticallExecuted(msg.sender, calls.length, results);
        
        // Refund any leftover ETH
        if (address(this).balance > 0) {
            (bool refundSuccess, ) = payable(msg.sender).call{value: address(this).balance}("");
            require(refundSuccess, "Refund failed");
        }
    }
    
    /**
     * @notice Execute multiple calls, allowing some to fail
     * @param calls Array of calls to execute
     * @param allowFailure If true, continue even if a call fails
     */
    function multicallAllowFailure(Call[] calldata calls, bool allowFailure) 
        external 
        payable 
        returns (bool[] memory results, bytes[] memory returnData) 
    {
        results = new bool[](calls.length);
        returnData = new bytes[](calls.length);
        
        for (uint256 i = 0; i < calls.length; i++) {
            (bool success, bytes memory data) = calls[i].target.call{value: calls[i].value}(
                calls[i].callData
            );
            
            results[i] = success;
            returnData[i] = data;
            
            if (!success && !allowFailure) {
                revert(_getRevertMsg(data));
            }
        }
        
        emit MulticallExecuted(msg.sender, calls.length, results);
        
        // Refund leftover ETH
        if (address(this).balance > 0) {
            (bool refundSuccess, ) = payable(msg.sender).call{value: address(this).balance}("");
            require(refundSuccess, "Refund failed");
        }
    }
    
    /**
     * @notice Simple version for just 2 calls (approve + swap)
     */
    function executeTwo(
        address target1, bytes calldata data1,
        address target2, bytes calldata data2
    ) external payable {
        // First call (e.g., approve)
        (bool success1, bytes memory result1) = target1.call(data1);
        if (!success1) revert(_getRevertMsg(result1));
        
        // Second call (e.g., swap) - with all ETH value
        (bool success2, bytes memory result2) = target2.call{value: msg.value}(data2);
        if (!success2) revert(_getRevertMsg(result2));
        
        // Refund leftover
        if (address(this).balance > 0) {
            payable(msg.sender).transfer(address(this).balance);
        }
    }
    
    /**
     * @notice Version for 3 calls (approve + swap + fee transfer)
     */
    function executeThree(
        address target1, uint256 value1, bytes calldata data1,
        address target2, uint256 value2, bytes calldata data2,
        address target3, uint256 value3, bytes calldata data3
    ) external payable {
        (bool s1, bytes memory r1) = target1.call{value: value1}(data1);
        if (!s1) revert(_getRevertMsg(r1));
        
        (bool s2, bytes memory r2) = target2.call{value: value2}(data2);
        if (!s2) revert(_getRevertMsg(r2));
        
        (bool s3, bytes memory r3) = target3.call{value: value3}(data3);
        if (!s3) revert(_getRevertMsg(r3));
        
        // Refund leftover
        if (address(this).balance > 0) {
            payable(msg.sender).transfer(address(this).balance);
        }
    }
    
    /**
     * @dev Extract revert message from failed call
     */
    function _getRevertMsg(bytes memory _returnData) internal pure returns (string memory) {
        if (_returnData.length < 68) return "Call failed";
        
        assembly {
            _returnData := add(_returnData, 0x04)
        }
        return abi.decode(_returnData, (string));
    }
    
    // Allow receiving ETH
    receive() external payable {}
}
