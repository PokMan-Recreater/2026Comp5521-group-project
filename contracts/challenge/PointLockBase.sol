// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IHTLC} from "../interfaces/IHTLC.sol";
import {HTLCErrors} from "../libraries/HTLCErrors.sol";
import {BN254} from "./BN254.sol";

/**
 * @title PointLockBase
 * @notice State machine for the optional Challenge Part: a BN254 point lock replaces the hashlock.
 *
 * The lifecycle is the same as HTLCBase (OPEN -> CLAIMED / REFUNDED, receiver-only claims before the
 * deadline, sender-only refunds after it). Only the unlock condition changes:
 *
 *   HTLCBase:       keccak256(preimage) == hashlock
 *   PointLockBase:  secret * G == lock point
 *
 * The privacy construction lives off-chain (README section 14). Alice locks X = xG on chain A, Bob
 * locks Y = (x + p)G = X + P on chain B with a private p, Alice claims A with x, and Bob claims B with
 * y = x + p. The two claims publish different scalars.
 */
abstract contract PointLockBase {
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;
    uint256 private _reentrancyStatus = _NOT_ENTERED;

    /// @notice One point-locked swap leg.
    struct PointSwap {
        bytes32 swapId;
        address payable sender;
        address payable receiver;
        address tokenContract;
        uint256 amount;
        uint256 lockX;
        uint256 lockY;
        uint256 timelock;
        IHTLC.SwapStatus status;
    }

    /// @notice All point-locked swaps, keyed by swap id.
    mapping(bytes32 => PointSwap) public pointSwaps;

    /// @dev The lock point is not a valid non-infinity alt_bn128 point.
    error InvalidPointLock();

    /// @dev The scalar is out of range, or secret * G is not the stored lock point.
    error InvalidPointSecret();

    event PointSwapCreated(
        bytes32 indexed swapId,
        address indexed sender,
        address indexed receiver,
        address tokenContract,
        uint256 amount,
        uint256 lockX,
        uint256 lockY,
        uint256 timelock
    );

    /// @notice Emitted on a claim; `secret` is the scalar that opens the point lock.
    event PointSwapClaimed(bytes32 indexed swapId, address indexed receiver, uint256 secret);

    event PointSwapRefunded(bytes32 indexed swapId, address indexed sender);

    modifier nonReentrant() {
        if (_reentrancyStatus == _ENTERED) revert HTLCErrors.ReentrancyDetected();
        _reentrancyStatus = _ENTERED;
        _;
        _reentrancyStatus = _NOT_ENTERED;
    }

    /// @notice Returns a stored point swap and reverts for unknown ids.
    function getPointSwap(bytes32 swapId) external view returns (PointSwap memory swap) {
        swap = pointSwaps[swapId];
        if (swap.status == IHTLC.SwapStatus.EMPTY) revert HTLCErrors.SwapDoesNotExist();
    }

    /// @dev Both lock coordinates are part of the id, so two different relations cannot collide.
    function generatePointSwapId(
        address sender,
        address receiver,
        address tokenContract,
        uint256 amount,
        uint256 lockX,
        uint256 lockY,
        uint256 timelock
    ) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(sender, receiver, tokenContract, amount, lockX, lockY, timelock));
    }

    function _validatePointSwapParams(
        address receiver,
        uint256 amount,
        uint256 lockX,
        uint256 lockY,
        uint256 timelock
    ) internal view {
        if (receiver == address(0)) revert HTLCErrors.InvalidZeroAddress();
        if (amount == 0) revert HTLCErrors.InvalidZeroAmount();
        if (timelock <= block.timestamp) revert HTLCErrors.InvalidTimelock();
        if (!BN254.isOnCurve(lockX, lockY)) revert InvalidPointLock();
    }

    function _requirePointSwapIdAvailable(bytes32 swapId) internal view {
        if (pointSwaps[swapId].status != IHTLC.SwapStatus.EMPTY) revert HTLCErrors.SwapAlreadyExists();
    }
    function _storePointSwap(
        address sender,
        address payable receiver,
        address tokenContract,
        uint256 amount,
        uint256 lockX,
        uint256 lockY,
        uint256 timelock,
        bytes32 swapId
    ) internal {
        pointSwaps[swapId] = PointSwap({
            swapId: swapId,
            sender: payable(sender),
            receiver: receiver,
            tokenContract: tokenContract,
            amount: amount,
            lockX: lockX,
            lockY: lockY,
            timelock: timelock,
            status: IHTLC.SwapStatus.OPEN
        });

        emit PointSwapCreated(swapId, sender, receiver, tokenContract, amount, lockX, lockY, timelock);
    }

    /// @dev Validate, derive the id, require it unused, store. Used by the native-value leg.
    function _openPointSwap(
        address sender,
        address payable receiver,
        address tokenContract,
        uint256 amount,
        uint256 lockX,
        uint256 lockY,
        uint256 timelock
    ) internal returns (bytes32 swapId) {
        _validatePointSwapParams(receiver, amount, lockX, lockY, timelock);
        swapId = generatePointSwapId(sender, receiver, tokenContract, amount, lockX, lockY, timelock);
        _requirePointSwapIdAvailable(swapId);
        _storePointSwap(sender, receiver, tokenContract, amount, lockX, lockY, timelock, swapId);
    }

    /// @dev Checks the scalar, writes CLAIMED and emits. The status is written before the payout.
    function _settlePointClaim(bytes32 swapId, uint256 secret) internal returns (PointSwap memory swap) {
        swap = pointSwaps[swapId];
        if (swap.status == IHTLC.SwapStatus.EMPTY) revert HTLCErrors.SwapDoesNotExist();
        if (swap.status != IHTLC.SwapStatus.OPEN) revert HTLCErrors.SwapNotOpen();
        if (msg.sender != swap.receiver) revert HTLCErrors.UnauthorizedReceiver();
        if (block.timestamp >= swap.timelock) revert HTLCErrors.TimelockExpired();

        if (secret == 0 || secret >= BN254.GROUP_ORDER) revert InvalidPointSecret();
        (uint256 rx, uint256 ry, bool ok) = BN254.ecMul(BN254.GX, BN254.GY, secret);
        if (!ok || rx != swap.lockX || ry != swap.lockY) revert InvalidPointSecret();

        pointSwaps[swapId].status = IHTLC.SwapStatus.CLAIMED;

        emit PointSwapClaimed(swapId, swap.receiver, secret);
    }

    /// @dev Sender only, strictly after the deadline, only while OPEN.
    function _settlePointRefund(bytes32 swapId) internal returns (PointSwap memory swap) {
        swap = pointSwaps[swapId];
        if (swap.status == IHTLC.SwapStatus.EMPTY) revert HTLCErrors.SwapDoesNotExist();
        if (swap.status != IHTLC.SwapStatus.OPEN) revert HTLCErrors.SwapNotOpen();
        if (msg.sender != swap.sender) revert HTLCErrors.UnauthorizedSender();
        if (block.timestamp < swap.timelock) revert HTLCErrors.TimelockNotExpired();

        pointSwaps[swapId].status = IHTLC.SwapStatus.REFUNDED;

        emit PointSwapRefunded(swapId, swap.sender);
    }

    function _sendValue(address payable to, uint256 amount) internal {
        (bool success, ) = to.call{value: amount}("");
        if (!success) revert HTLCErrors.TransferFailed();
    }
}
