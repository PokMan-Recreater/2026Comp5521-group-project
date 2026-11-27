// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {HTLCBaseHarness} from "./HTLCBaseHarness.sol";

/**
 * @title ReentrancyAttacker
 * @notice Test contract that proves HTLCBase.nonReentrant blocks re-entrancy.
 * @dev attack() enters nonReentrantProbe, which calls reenter(), which tries to enter again and must
 *      revert with HTLCErrors.ReentrancyDetected.
 */
contract ReentrancyAttacker {
    HTLCBaseHarness private immutable _harness;

    constructor(HTLCBaseHarness harness) {
        _harness = harness;
    }

    /// @notice Starts the attack: enters a guarded harness function and calls back into this contract.
    function attack() external returns (bytes memory) {
        return _harness.nonReentrantProbe(address(this), abi.encodeCall(ReentrancyAttacker.reenter, ()));
    }

    /// @notice Re-entrant step: attempts to enter the guarded function again while the guard is set.
    function reenter() external returns (bytes memory) {
        return _harness.nonReentrantProbe(address(this), "");
    }
}
