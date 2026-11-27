// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title BN254
 * @notice Minimal alt_bn128 helpers for the point-lock HTLC.
 *
 * A swap stores the point L = s * G and a claim must reveal the scalar s. The contract checks it with
 * the ecMul precompile at 0x07. Curve: y^2 = x^3 + 3 over the field below, generator G = (1, 2).
 */
library BN254 {
    /// @dev Base-field modulus of alt_bn128.
    uint256 internal constant FIELD_MODULUS =
        21888242871839275222246405745257275088696311157297823662689037894645226208583;

    /// @dev Order of the alt_bn128 prime-order subgroup (the scalar field).
    uint256 internal constant GROUP_ORDER =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    /// @dev Generator coordinates.
    uint256 internal constant GX = 1;
    uint256 internal constant GY = 2;

    /**
     * @notice True when (x, y) is a non-infinity point on alt_bn128.
     * @dev The precompile encodes infinity as (0, 0), which is never an acceptable lock.
     */
    function isOnCurve(uint256 x, uint256 y) internal pure returns (bool) {
        if (x >= FIELD_MODULUS || y >= FIELD_MODULUS) return false;
        if (x == 0 && y == 0) return false;

        uint256 lhs = mulmod(y, y, FIELD_MODULUS);
        uint256 rhs = addmod(mulmod(mulmod(x, x, FIELD_MODULUS), x, FIELD_MODULUS), 3, FIELD_MODULUS);
        return lhs == rhs;
    }

    /**
     * @notice Computes scalar * (x, y) with the ecMul precompile.
     * @dev Returns ok = false if the precompile fails or yields infinity. Callers must validate the
     *      point and the scalar range first.
     */
    function ecMul(
        uint256 x,
        uint256 y,
        uint256 scalar
    ) internal view returns (uint256 rx, uint256 ry, bool ok) {
        uint256[3] memory input = [x, y, scalar];
        uint256[2] memory output;

        bool success;
        assembly {
            success := staticcall(gas(), 0x07, input, 0x60, output, 0x40)
        }

        if (!success || (output[0] == 0 && output[1] == 0)) return (0, 0, false);
        return (output[0], output[1], true);
    }
}
