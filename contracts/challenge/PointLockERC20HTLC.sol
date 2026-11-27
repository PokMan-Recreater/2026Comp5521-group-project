// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HTLCErrors} from "../libraries/HTLCErrors.sol";
import {PointLockBase} from "./PointLockBase.sol";

/**
 * @title PointLockERC20HTLC
 * @notice Challenge Part, MST leg: the lock is a BN254 point X = xG instead of a hashlock.
 *
 * Mirrors ERC20HTLC. The receiver claims by revealing x; the other leg's lock is Y = X + P, whose
 * claim scalar is y = x + p (see README section 14).
 */
contract PointLockERC20HTLC is PointLockBase {
    /// @notice MST token locked by this deployment.
    IERC20 public immutable mstToken;

    error NativeValueNotAllowed();
    error InvalidTokenContract();

    constructor(address mstToken_) {
        if (mstToken_ == address(0)) revert HTLCErrors.InvalidZeroAddress();
        if (mstToken_.code.length == 0) revert InvalidTokenContract();
        mstToken = IERC20(mstToken_);
    }

    /// @notice Locks `amount` MST behind the point (lockX, lockY).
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
