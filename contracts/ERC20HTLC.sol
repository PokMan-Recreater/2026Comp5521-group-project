// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HTLCBase} from "./HTLCBase.sol";
import {HTLCErrors} from "./libraries/HTLCErrors.sol";

/**
 * @title ERC20HTLC
 * @notice Sepolia leg of the swap: escrows MST and pays it out on a valid claim or after a refund.
 *
 * lockMST / claimMST / refundMST are the leg's own API. createSwap / claimSwap / refundSwap are the
 * IHTLC surface, so the coordinator and the UI can drive either leg with the same call shape. Both
 * surfaces call the same internal function.
 *
 * Tokens are moved with IERC20 directly and a false return value is turned into
 * HTLCErrors.TransferFailed, as the brief requires. A token that reverts bubbles its own error.
 */
contract ERC20HTLC is HTLCBase {
    /// @notice MST token locked by this deployment.
    IERC20 public immutable mstToken;

    error NativeValueNotAllowed();
    error InvalidTokenContract();

    constructor(address mstToken_) {
        if (mstToken_ == address(0)) revert HTLCErrors.InvalidZeroAddress();
        if (mstToken_.code.length == 0) revert InvalidTokenContract();
        mstToken = IERC20(mstToken_);
    }

    /// @notice Locks `amount` MST from the caller and opens a swap for `receiver`.
    function lockMST(
        address receiver,
        uint256 amount,
        bytes32 hashlock,
        uint256 timelock
    ) external nonReentrant returns (bytes32 swapId) {
        return _lockMST(receiver, amount, hashlock, timelock);
    }

    /// @notice Claims an OPEN swap with the preimage; the MST goes to the receiver.
    function claimMST(bytes32 swapId, bytes32 preimage) external nonReentrant {
        _claimMST(swapId, preimage);
    }

    /// @notice Refunds an OPEN swap to the sender once its timelock has expired.
    function refundMST(bytes32 swapId) external nonReentrant {
        _refundMST(swapId);
    }

    /// @notice IHTLC wrapper around lockMST. Payable only to match the shared interface.
    function createSwap(
        address payable receiver,
        address tokenContract,
        uint256 amount,
        bytes32 hashlock,
        uint256 timelock
    ) external payable override nonReentrant returns (bytes32 swapId) {
        if (msg.value != 0) revert NativeValueNotAllowed();
        if (tokenContract != address(mstToken)) revert InvalidTokenContract();
        return _lockMST(receiver, amount, hashlock, timelock);
    }

    function claimSwap(bytes32 swapId, bytes32 preimage) external override nonReentrant {
        _claimMST(swapId, preimage);
    }

    function refundSwap(bytes32 swapId) external override nonReentrant {
        _refundMST(swapId);
    }

    /// @dev Validate, check the id, pull the tokens in, then store the swap as OPEN.
    function _lockMST(
        address receiver,
        uint256 amount,
        bytes32 hashlock,
        uint256 timelock
    ) internal returns (bytes32 swapId) {
        _validateSwapParams(receiver, amount, hashlock, timelock);

        swapId = generateSwapId(msg.sender, receiver, hashlock, timelock);
        _requireSwapIdAvailable(swapId);

        if (!mstToken.transferFrom(msg.sender, address(this), amount)) revert HTLCErrors.TransferFailed();

        _storeSwap(msg.sender, payable(receiver), address(mstToken), amount, hashlock, timelock, swapId);
    }

    function _claimMST(bytes32 swapId, bytes32 preimage) internal {
        Swap memory swap = _settleClaim(swapId, preimage);
        _transferMST(swap.receiver, swap.amount);
    }

    function _refundMST(bytes32 swapId) internal {
        Swap memory swap = _settleRefund(swapId);
        _transferMST(swap.sender, swap.amount);
    }

    /// @dev Pays MST out of this contract.
    function _transferMST(address to, uint256 amount) internal {
        if (!mstToken.transfer(to, amount)) revert HTLCErrors.TransferFailed();
    }
}
