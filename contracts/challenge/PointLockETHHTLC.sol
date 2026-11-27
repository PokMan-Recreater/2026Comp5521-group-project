// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {PointLockBase} from "./PointLockBase.sol";

/**
 * @title PointLockETHHTLC
 * @notice Challenge Part, native-ETH leg: the lock is a BN254 point Y = yG instead of a hashlock.
 *
 * Mirrors ETHHTLC. The receiver claims with y = x + p and the sender may refund after the deadline.
 */
contract PointLockETHHTLC is PointLockBase {
    /// @notice Locks msg.value behind the point (lockX, lockY).
    function lockETH(
        address payable receiver,
        uint256 lockX,
        uint256 lockY,
        uint256 timelock
    ) external payable nonReentrant returns (bytes32 swapId) {
        return _openPointSwap(msg.sender, receiver, address(0), msg.value, lockX, lockY, timelock);
    }

    /// @notice Claims an OPEN swap by revealing the scalar that opens the point lock.
    function claimETH(bytes32 swapId, uint256 secret) external nonReentrant {
        PointSwap memory swap = _settlePointClaim(swapId, secret);
        _sendValue(swap.receiver, swap.amount);
    }

    /// @notice Refunds an OPEN swap to the sender after its timelock.
    function refundETH(bytes32 swapId) external nonReentrant {
        PointSwap memory swap = _settlePointRefund(swapId);
        _sendValue(swap.sender, swap.amount);
    }
}
