// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IHTLC} from "./interfaces/IHTLC.sol";
import {HTLCErrors} from "./libraries/HTLCErrors.sol";

/**
 * @title HTLCBase
 * @notice Shared state machine for the two swap legs: ERC20HTLC (Sepolia) and ETHHTLC (Arbitrum Sepolia).
 *
 * The base owns storage, swap ids, validation, status transitions and the reentrancy guard. It never
 * moves assets: each leg implements createSwap / claimSwap / refundSwap and performs its own payout
 * after the base has settled the state change.
 */
abstract contract HTLCBase is IHTLC {
    // 1 = idle, 2 = entered. Initialised inline so no constructor is needed.
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;
    uint256 private _reentrancyStatus = _NOT_ENTERED;

    /// @notice All swaps, keyed by swap id. status == EMPTY means the id has never been used.
    mapping(bytes32 => Swap) public swaps;

    modifier nonReentrant() {
        if (_reentrancyStatus == _ENTERED) revert HTLCErrors.ReentrancyDetected();
        _reentrancyStatus = _ENTERED;
        _;
        _reentrancyStatus = _NOT_ENTERED;
    }

    /// @notice Returns a stored swap. Reverts for unknown ids instead of returning an empty struct.
    function getSwap(bytes32 swapId) external view override returns (Swap memory swap) {
        swap = swaps[swapId];
        if (swap.status == SwapStatus.EMPTY) revert HTLCErrors.SwapDoesNotExist();
    }

    /**
     * @notice Swap id for the native-ETH leg.
     * @dev Commits to the token marker, the amount and the deadline, so the same secret can be reused
     *      with a different amount without a collision.
     */
    function generateSwapId(
        address sender,
        address receiver,
        address tokenContract,
        uint256 amount,
        bytes32 hashlock,
        uint256 timelock
    ) internal pure returns (bytes32 swapId) {
        swapId = keccak256(abi.encodePacked(sender, receiver, tokenContract, amount, hashlock, timelock));
    }

    /**
     * @notice Swap id for the ERC20 leg.
     * @dev The token is fixed per deployment and the amount is not part of the swap identity, so both
     *      are left out. The two legs therefore produce different ids for the same logical swap; the
     *      coordinator pairs them by hashlock, crossed parties and timelock order instead.
     */
    function generateSwapId(
        address sender,
        address receiver,
        bytes32 hashlock,
        uint256 timelock
    ) internal pure returns (bytes32 swapId) {
        swapId = keccak256(abi.encodePacked(sender, receiver, hashlock, timelock));
    }

    /// @dev Mirrors solidityPackedKeccak256(["bytes32"], [preimage]) on the client side.
    function hashPreimage(bytes32 preimage) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(preimage));
    }

    // ----- validation -----

    function _checkNonZeroAddress(address account) internal pure {
        if (account == address(0)) revert HTLCErrors.InvalidZeroAddress();
    }

    function _checkNonZeroAmount(uint256 amount) internal pure {
        if (amount == 0) revert HTLCErrors.InvalidZeroAmount();
    }

    function _checkFutureTimelock(uint256 timelock) internal view {
        if (timelock <= block.timestamp) revert HTLCErrors.InvalidTimelock();
    }

    /// @dev A zero hashlock can never be opened, so it is rejected at creation time.
    function _checkNonZeroHashlock(bytes32 hashlock) internal pure {
        if (hashlock == bytes32(0)) revert HTLCErrors.InvalidPreimage();
    }

    function _checkReceiver(Swap memory swap) internal view {
        if (msg.sender != swap.receiver) revert HTLCErrors.UnauthorizedReceiver();
    }

    function _checkSender(Swap memory swap) internal view {
        if (msg.sender != swap.sender) revert HTLCErrors.UnauthorizedSender();
    }
    // ----- swap lifecycle -----

    /// @dev Validates the parameters, stores the swap as OPEN and emits SwapCreated.
    function _openSwap(
        address sender,
        address payable receiver,
        address tokenContract,
        uint256 amount,
        bytes32 hashlock,
        uint256 timelock
    ) internal returns (bytes32 swapId) {
        _validateSwapParams(receiver, amount, hashlock, timelock);
        swapId = generateSwapId(sender, receiver, tokenContract, amount, hashlock, timelock);
        _requireSwapIdAvailable(swapId);
        _storeSwap(sender, receiver, tokenContract, amount, hashlock, timelock, swapId);
    }

    /**
     * @dev Split out so the ERC20 leg can validate before it calls transferFrom: a bad argument should
     *      fail before any tokens move.
     */
    function _validateSwapParams(address receiver, uint256 amount, bytes32 hashlock, uint256 timelock) internal view {
        _checkNonZeroAddress(receiver);
        _checkNonZeroAmount(amount);
        _checkFutureTimelock(timelock);
        _checkNonZeroHashlock(hashlock);
    }

    function _requireSwapIdAvailable(bytes32 swapId) internal view {
        if (swaps[swapId].status != SwapStatus.EMPTY) revert HTLCErrors.SwapAlreadyExists();
    }

    function _storeSwap(
        address sender,
        address payable receiver,
        address tokenContract,
        uint256 amount,
        bytes32 hashlock,
        uint256 timelock,
        bytes32 swapId
    ) internal {
        swaps[swapId] = Swap({
            swapId: swapId,
            sender: payable(sender),
            receiver: receiver,
            tokenContract: tokenContract,
            amount: amount,
            hashlock: hashlock,
            timelock: timelock,
            status: SwapStatus.OPEN
        });

        emit SwapCreated(swapId, sender, receiver, tokenContract, amount, hashlock, timelock);
    }

    /**
     * @dev Checks a claim, writes CLAIMED and emits. The status is written before the leg pays out, so
     *      a re-entrant receiver cannot see an OPEN swap. A claim is only valid while
     *      block.timestamp < timelock; after that only the refund path exists.
     */
    function _settleClaim(bytes32 swapId, bytes32 preimage) internal returns (Swap memory swap) {
        swap = swaps[swapId];
        if (swap.status == SwapStatus.EMPTY) revert HTLCErrors.SwapDoesNotExist();
        if (swap.status != SwapStatus.OPEN) revert HTLCErrors.SwapNotOpen();

        _checkReceiver(swap);

        if (block.timestamp >= swap.timelock) revert HTLCErrors.TimelockExpired();
        if (hashPreimage(preimage) != swap.hashlock) revert HTLCErrors.InvalidPreimage();

        swaps[swapId].status = SwapStatus.CLAIMED;

        emit SwapClaimed(swapId, swap.receiver, preimage);
    }

    /// @dev Checks a refund, writes REFUNDED and emits. Sender only, and only after the deadline.
    function _settleRefund(bytes32 swapId) internal returns (Swap memory swap) {
        swap = swaps[swapId];
        if (swap.status == SwapStatus.EMPTY) revert HTLCErrors.SwapDoesNotExist();
        if (swap.status != SwapStatus.OPEN) revert HTLCErrors.SwapNotOpen();

        _checkSender(swap);

        if (block.timestamp < swap.timelock) revert HTLCErrors.TimelockNotExpired();

        swaps[swapId].status = SwapStatus.REFUNDED;

        emit SwapRefunded(swapId, swap.sender);
    }

    /**
     * @dev Sends native value with call, so a contract with a non-trivial receive() can be paid. A
     *      failure reverts the whole transaction, which leaves the swap OPEN and funded.
     */
    function _sendValue(address payable to, uint256 amount) internal {
        (bool success, ) = to.call{value: amount}("");
        if (!success) revert HTLCErrors.TransferFailed();
    }
}
