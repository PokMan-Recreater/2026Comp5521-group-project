// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HTLCErrors} from "../libraries/HTLCErrors.sol";
import {PointLockBase} from "./PointLockBase.sol";

/**
 * @title PointLockERC20HTLC
 * @notice Optional Challenge Part - MST leg with a BN254 point lock instead of a keccak hashlock.
 *
 * @dev Mirrors `ERC20HTLC`: same validation, status machine, events/errors and reentrancy guard.
 *      The only difference is the lock: the swap stores a curve point X = xG, and `claimMST`
 *      requires the receiver to reveal the scalar x. The private protocol then makes the other
 *      leg's lock Y = X + P (P = pG), whose claim scalar is y = x + p. See README §14.
 */
contract PointLockERC20HTLC is PointLockBase {
    /// @notice The MST token this leg locks (fixed for the lifetime of the deployment).
    IERC20 public immutable mstToken;

    /// @dev Thrown when native value is sent to this ERC20-only leg.
    error NativeValueNotAllowed();

    /// @dev Thrown when the token address is zero or has no code.
    error InvalidTokenContract();

    constructor(address mstToken_) {
        if (mstToken_ == address(0)) revert HTLCErrors.InvalidZeroAddress();
        if (mstToken_.code.length == 0) revert InvalidTokenContract();
        mstToken = IERC20(mstToken_);
    }

    /**
     * @notice Locks `amount` MST behind the BN254 point `(lockX, lockY)`.
     * @dev Validate -> derive id -> require unused -> pull MST -> store OPEN. The id is checked
     *      before `transferFrom`, so a duplicate lock can never move tokens.
     */
    function lockMST(
        address receiver,
        uint256 amount,
        uint256 lockX,
        uint256 lockY,
        uint256 timelock
    ) external nonReentrant returns (bytes32 swapId) {
        _validatePointSwapParams(receiver, amount, lockX, lockY, timelock);

        swapId = generatePointSwapId(msg.sender, receiver, address(mstToken), amount, lockX, lockY, timelock);
        _requirePointSwapIdAvailable(swapId);

        if (!mstToken.transferFrom(msg.sender, address(this), amount)) revert HTLCErrors.TransferFailed();

        _storePointSwap(msg.sender, payable(receiver), address(mstToken), amount, lockX, lockY, timelock, swapId);
    }

    /// @notice Claims an OPEN swap by revealing the scalar that opens the point lock.
    function claimMST(bytes32 swapId, uint256 secret) external nonReentrant {
        PointSwap memory swap = _settlePointClaim(swapId, secret);
        if (!mstToken.transfer(swap.receiver, swap.amount)) revert HTLCErrors.TransferFailed();
    }

    /// @notice Refunds an OPEN swap to the sender after its timelock.
    function refundMST(bytes32 swapId) external nonReentrant {
        PointSwap memory swap = _settlePointRefund(swapId);
        if (!mstToken.transfer(swap.sender, swap.amount)) revert HTLCErrors.TransferFailed();
    }

    /// @dev This leg never accepts native value.
    receive() external payable {
        revert NativeValueNotAllowed();
    }
}
