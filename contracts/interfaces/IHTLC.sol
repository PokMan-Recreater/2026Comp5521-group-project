// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title IHTLC
 * @notice Data model shared by both swap legs.
 *
 * ERC20HTLC (Sepolia): tokenContract = MST address, amount = token units.
 * ETHHTLC (Arbitrum Sepolia): tokenContract = address(0), amount = wei.
 */
interface IHTLC {
    /// @dev EMPTY is the zero value, so an unused id needs no separate existence flag.
    enum SwapStatus {
        EMPTY, // 0 - no swap stored under this id
        OPEN, // 1 - funded, waiting for a claim or a refund
        CLAIMED, // 2 - preimage accepted, funds released to the receiver
        REFUNDED // 3 - timelock expired, funds returned to the sender
    }

    /// @notice One swap leg.
    struct Swap {
        bytes32 swapId;
        address payable sender;
        address payable receiver;
        address tokenContract;
        uint256 amount;
        bytes32 hashlock;
        uint256 timelock;
        SwapStatus status;
    }

    /// @notice Emitted when a swap is funded.
    event SwapCreated(
        bytes32 indexed swapId,
        address indexed sender,
        address indexed receiver,
        address tokenContract,
        uint256 amount,
        bytes32 hashlock,
        uint256 timelock
    );

    /// @notice Emitted on a claim; the preimage is indexed so the other leg can be settled from it.
    event SwapClaimed(bytes32 indexed swapId, address indexed receiver, bytes32 preimage);

    /// @notice Emitted when a swap is refunded to its sender.
    event SwapRefunded(bytes32 indexed swapId, address indexed sender);

    /**
     * @notice Locks `amount` and opens a new swap. msg.sender becomes the sender.
     * @dev Payable so the native-ETH leg can lock msg.value. The ERC20 leg rejects msg.value != 0 and
     *      uses `amount`; the ETH leg ignores `amount` and uses msg.value.
     */
    function createSwap(
        address payable receiver,
        address tokenContract,
        uint256 amount,
        bytes32 hashlock,
        uint256 timelock
    ) external payable returns (bytes32 swapId);

    /// @notice Claims an OPEN swap. Receiver only, before the timelock.
    function claimSwap(bytes32 swapId, bytes32 preimage) external;

    /// @notice Refunds an OPEN swap to the sender. Sender only, after the timelock.
    function refundSwap(bytes32 swapId) external;

    /// @notice Returns a stored swap and reverts for unknown ids.
    function getSwap(bytes32 swapId) external view returns (Swap memory);
}
