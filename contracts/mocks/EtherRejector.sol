// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IHTLC} from "../interfaces/IHTLC.sol";

/**
 * @title EtherRejector
 * @notice Test contract that refuses every native-value transfer.
 * @dev Proves that a failed payout surfaces as HTLCErrors.TransferFailed.
 */
contract EtherRejector {
    receive() external payable {
        revert("EtherRejector: refusing native value");
    }
}

/**
 * @title RejectingReceiver
 * @notice Test contract that acts as a swap receiver which cannot accept native value.
 * @dev Proves the payout rule: a failed transfer reverts the whole call and the swap stays OPEN.
 */
contract RejectingReceiver {
    receive() external payable {
        revert("RejectingReceiver: refusing native value");
    }

    function claim(address htlc, bytes32 swapId, bytes32 preimage) external {
        IHTLC(htlc).claimSwap(swapId, preimage);
    }
}
