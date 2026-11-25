// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title BN254
 * @notice Minimal BN254 (alt_bn128) helpers used by the optional Challenge Part's point-lock HTLC.
 *
 * @dev The point lock does not use a hashlock. It stores a curve point `L = s * G` and a claim must
 *      reveal the scalar `s`, which the contract checks with the EVM's `ecMul` precompile (0x07).
 *      This is the on-chain half of the additive point-lock construction documented in README §14:
 *
 *        chain A lock  X = x * G
 *        chain B lock  Y = (x + p) * G = X + P      (P = p * G)
 *        claim A       reveals x
 *        claim B       reveals y = x + p mod r
 *
 *      A public observer sees X, Y (and later x, y) but not `p`, so the two claims do not reuse the
 *      same unlocking value and one claim does not reveal the other. The construction is a standard
 *      point lock (the alternative explicitly allowed by the project specification), not a ZK proof.
 *
 *      Curve constants:
 *        field modulus p = 21888242871839275222246405745257275088696311157297823662689037894645226208583
 *        group order   r = 21888242871839275222246405745257275088548364400416034343698204186575808495617
 *        generator     G = (1, 2)
 *        curve         y^2 = x^3 + 3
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
     * @notice Returns true when `(x, y)` is a non-infinity point on alt_bn128.
     * @dev `(0, 0)` is the precompile's infinity encoding and is never a valid swap lock.
     */
    function isOnCurve(uint256 x, uint256 y) internal pure returns (bool) {
        if (x >= FIELD_MODULUS || y >= FIELD_MODULUS) return false;
        if (x == 0 && y == 0) return false;

        uint256 lhs = mulmod(y, y, FIELD_MODULUS);
        uint256 rhs = addmod(mulmod(mulmod(x, x, FIELD_MODULUS), x, FIELD_MODULUS), 3, FIELD_MODULUS);
        return lhs == rhs;
    }

    /**
     * @notice Computes `scalar * (x, y)` with the alt_bn128 `ecMul` precompile.
     * @dev Returns `ok = false` when the precompile fails or yields the point at infinity. The caller
     *      must validate `(x, y)` and the scalar range first; `ecMul` is only the arithmetic check.
     */
    function ecMul(
        uint256 x,
        uint256 y,
        uint256 scalar
    ) internal view returns (uint256 rx, uint256 ry, bool ok) {
        uint256[3] memory input = [x, y, scalar];
        uint256[2] memory output;

        bool success;
        // solhint-disable-next-line no-inline-assembly
        assembly {
            success := staticcall(gas(), 0x07, input, 0x60, output, 0x40)
        }

        if (!success || (output[0] == 0 && output[1] == 0)) return (0, 0, false);
        return (output[0], output[1], true);
    }
}
