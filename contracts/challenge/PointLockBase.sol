// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IHTLC} from "../interfaces/IHTLC.sol";
import {HTLCErrors} from "../libraries/HTLCErrors.sol";
import {BN254} from "./BN254.sol";

/**
 * @title PointLockBase
 * @notice Shared state machine for the optional Challenge Part: a privacy-preserving cross-chain
 *         swap that replaces the hashlock with an additive BN254 point lock.
 *
 * @dev The lifecycle is deliberately identical to `HTLCBase`: EMPTY -> OPEN -> CLAIMED / REFUNDED,
 *      receiver-only claims before the deadline, sender-only refunds after it, checks-effects-
 *      interactions and a `nonReentrant` guard. Only the unlocking condition changes:
 *
 *        HTLCBase (basic):   keccak256(preimage) == hashlock
 *        PointLockBase:      secret * G == lock point
 *
 *      The privacy construction lives OFF-CHAIN and is described in README §14:
 *
 *        Alice picks x, X = xG. Bob picks p, P = pG. The two locks are
 *        X on chain A and Y = X + P on chain B. Alice claims A with x;
 *        Bob derives y = x + p and claims B with y. A public observer cannot
 *        derive y from x without p, so the two claims never expose the same
 *        unlocking value or a directly linkable hashlock.
 *
 *      Bob verifies Y == X + P (and that both points are on the curve) before he funds chain B,
 *      so he never has to trust Alice's claimed relation. Both secrets are scalars in [1, r-1];
 *      `secret = 0` and `secret >= r` are rejected to keep the encoding canonical.
 */
abstract contract PointLockBase {
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;
    uint256 private _reentrancyStatus = _NOT_ENTERED;

    /**
     * @notice One point-locked swap leg.
     * @param swapId        Deterministic id over all swap parameters, including the lock point.
     * @param sender        Party that funded the leg and may refund after `timelock`.
     * @param receiver      Party allowed to claim by revealing the discrete-log scalar.
     * @param tokenContract ERC20 token address, or address(0) for the native-value leg.
     * @param amount        ERC20 units or wei.
     * @param lockX         X coordinate of the BN254 lock point.
     * @param lockY         Y coordinate of the BN254 lock point.
     * @param timelock      Unix timestamp after which the sender may refund.
     * @param status        EMPTY / OPEN / CLAIMED / REFUNDED.
     */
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

    /// @notice All point-locked swaps, keyed by their deterministic id.
    mapping(bytes32 => PointSwap) public pointSwaps;

    /// @dev The supplied lock point is not a valid non-infinity alt_bn128 point.
    error InvalidPointLock();

    /// @dev The supplied scalar is zero/out of range, or `secret * G` does not equal the lock point.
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

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @notice Returns the full `PointSwap` struct; reverts for unknown ids.
    function getPointSwap(bytes32 swapId) external view returns (PointSwap memory swap) {
        swap = pointSwaps[swapId];
        if (swap.status == IHTLC.SwapStatus.EMPTY) revert HTLCErrors.SwapDoesNotExist();
    }

    // ---------------------------------------------------------------------
    // Id derivation and validation
    // ---------------------------------------------------------------------

    /**
     * @notice Deterministic id of a point-locked swap.
     * @dev Includes the two lock coordinates, so two swaps with different relations can never
     *      collide. Both legs intentionally use this same 7-argument derivation: unlike the basic
     *      hashlock legs, the amounts/timelocks/points already make the two leg ids different.
     */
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

    /// @dev Shared parameter validation, performed before any asset moves.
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

    /// @dev Reverts when the deterministic id is already used.
    function _requirePointSwapIdAvailable(bytes32 swapId) internal view {
        if (pointSwaps[swapId].status != IHTLC.SwapStatus.EMPTY) revert HTLCErrors.SwapAlreadyExists();
    }

    /// @dev Stores the swap as OPEN and emits `PointSwapCreated`.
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

    /// @dev Validate -> derive id -> require unused -> store. Used by the native-value leg, where
    ///      `msg.value` has already arrived with the call.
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

    // ---------------------------------------------------------------------
    // State transitions
    // ---------------------------------------------------------------------

    /**
     * @notice Verifies a point-lock claim, flips the swap to CLAIMED and emits the secret.
     * @dev The status is written BEFORE the concrete leg pays out, so a re-entrant receiver can
     *      never observe an OPEN swap. The scalar range check keeps `s` and `s + r` from being two
     *      different encodings of the same claim.
     * @return swap The swap as CLAIMED, for the concrete leg's payout.
     */
    function _settlePointClaim(bytes32 swapId, uint256 secret) internal returns (PointSwap memory swap) {
        swap = pointSwaps[swapId];
        if (swap.status == IHTLC.SwapStatus.EMPTY) revert HTLCErrors.SwapDoesNotExist();
        if (swap.status != IHTLC.SwapStatus.OPEN) revert HTLCErrors.SwapNotOpen();
        if (msg.sender != swap.receiver) revert HTLCErrors.UnauthorizedReceiver();
        if (block.timestamp >= swap.timelock) revert HTLCErrors.TimelockExpired();

        if (secret == 0 || secret >= BN254.GROUP_ORDER) revert InvalidPointSecret();
        (uint256 rx, uint256 ry, bool ok) = BN254.ecMul(BN254.GX, BN254.GY, secret);
        if (!ok || rx != swap.lockX || ry != swap.lockY) revert InvalidPointSecret();

        swap.status = IHTLC.SwapStatus.CLAIMED;
        pointSwaps[swapId].status = IHTLC.SwapStatus.CLAIMED;

        emit PointSwapClaimed(swapId, swap.receiver, secret);
    }

    /**
     * @notice Verifies a refund, flips the swap to REFUNDED and emits the event.
     * @dev Same rules as the basic HTLC: sender only, strictly after the deadline, only while OPEN.
     */
    function _settlePointRefund(bytes32 swapId) internal returns (PointSwap memory swap) {
        swap = pointSwaps[swapId];
        if (swap.status == IHTLC.SwapStatus.EMPTY) revert HTLCErrors.SwapDoesNotExist();
        if (swap.status != IHTLC.SwapStatus.OPEN) revert HTLCErrors.SwapNotOpen();
        if (msg.sender != swap.sender) revert HTLCErrors.UnauthorizedSender();
        if (block.timestamp < swap.timelock) revert HTLCErrors.TimelockNotExpired();

        swap.status = IHTLC.SwapStatus.REFUNDED;
        pointSwaps[swapId].status = IHTLC.SwapStatus.REFUNDED;

        emit PointSwapRefunded(swapId, swap.sender);
    }

    /// @dev Sends native value, reverting with `TransferFailed` on failure.
    function _sendValue(address payable to, uint256 amount) internal {
        // solhint-disable-next-line avoid-low-level-calls
        (bool success, ) = to.call{value: amount}("");
        if (!success) revert HTLCErrors.TransferFailed();
    }
}
