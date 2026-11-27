// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title HTLCErrors
 * @notice Custom errors shared by the HTLC contracts.
 *
 * A custom error costs a 4-byte selector in the revert data instead of an ABI-encoded string, which
 * keeps reverts cheap and the deployed bytecode small. The library only namespaces the errors
 * (HTLCErrors.SwapNotOpen); it is never deployed and adds no link reference. Selectors are
 * bytes4(keccak256("Name()")), so the library prefix does not change the ABI.
 *
 * All errors are parameterless on purpose. Use the events or getSwap to debug a failed call.
 */
library HTLCErrors {
    /// @dev createSwap was called with parameters that hash to an existing swap id.
    error SwapAlreadyExists();

    /// @dev No swap is stored under this id (status EMPTY).
    error SwapDoesNotExist();

    /// @dev The swap is no longer OPEN (already claimed or refunded).
    error SwapNotOpen();

    /// @dev An address argument is address(0).
    error InvalidZeroAddress();

    /// @dev An amount argument is zero.
    error InvalidZeroAmount();

    /// @dev The timelock is not strictly in the future.
    error InvalidTimelock();

    /// @dev The caller is not the swap receiver.
    error UnauthorizedReceiver();

    /// @dev The caller is not the swap sender.
    error UnauthorizedSender();

    /// @dev keccak256(preimage) does not match the swap hashlock.
    error InvalidPreimage();

    /// @dev A refund was attempted before the timelock expired.
    error TimelockNotExpired();

    /// @dev A claim was attempted at or after the timelock.
    error TimelockExpired();

    /// @dev A native-value or token transfer failed.
    error TransferFailed();

    /// @dev A nonReentrant function was re-entered.
    error ReentrancyDetected();
}
