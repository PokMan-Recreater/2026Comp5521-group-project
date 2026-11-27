// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {HTLCBase} from "./HTLCBase.sol";

/**
 * @title ETHHTLC
 * @notice Arbitrum Sepolia leg of the swap: escrows native ETH and pays it out on a valid claim or
 *         after a refund.
 *
 * Same structure as ERC20HTLC. lockETH / claimETH / refundETH are the leg's own API; createSwap /
 * claimSwap / refundSwap are the shared IHTLC surface.
 *
 * The locked amount is always msg.value. The `amount` argument of createSwap exists only to keep the
 * ABI identical to the ERC20 leg and is ignored. tokenContract must be address(0).
 */
contract ETHHTLC is HTLCBase {
    error InvalidTokenContract();

    /// @notice Locks msg.value into a new swap for `receiver`.
    function lockETH(
        address payable receiver,
        bytes32 hashlock,
        uint256 timelock
    ) external payable nonReentrant returns (bytes32 swapId) {
        return _lockETH(receiver, hashlock, timelock);
    }

    /// @notice Claims an OPEN swap with the preimage; the ETH goes to the receiver.
    function claimETH(bytes32 swapId, bytes32 preimage) external nonReentrant {
        _claimETH(swapId, preimage);
    }

    /// @notice Refunds an OPEN swap to the sender once its timelock has expired.
    function refundETH(bytes32 swapId) external nonReentrant {
        _refundETH(swapId);
    }

    /// @notice IHTLC wrapper around lockETH.
    function createSwap(
        address payable receiver,
        address tokenContract,
        uint256, // unused: this leg always locks msg.value
        bytes32 hashlock,
        uint256 timelock
    ) external payable override nonReentrant returns (bytes32 swapId) {
        if (tokenContract != address(0)) revert InvalidTokenContract();
        return _lockETH(receiver, hashlock, timelock);
    }

    function claimSwap(bytes32 swapId, bytes32 preimage) external override nonReentrant {
        _claimETH(swapId, preimage);
    }

    function refundSwap(bytes32 swapId) external override nonReentrant {
        _refundETH(swapId);
    }

    /// @dev The value has already arrived with the call, so opening the swap is the whole funding path.
    function _lockETH(address payable receiver, bytes32 hashlock, uint256 timelock) internal returns (bytes32 swapId) {
        return _openSwap(msg.sender, receiver, address(0), msg.value, hashlock, timelock);
    }

    function _claimETH(bytes32 swapId, bytes32 preimage) internal {
        Swap memory swap = _settleClaim(swapId, preimage);
        _sendValue(swap.receiver, swap.amount);
    }

    function _refundETH(bytes32 swapId) internal {
        Swap memory swap = _settleRefund(swapId);
        _sendValue(swap.sender, swap.amount);
    }
}
