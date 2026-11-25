// SPDX-License-Identifier: MIT
"use strict";

/**
 * Off-chain BN254 (alt_bn128) arithmetic for the optional Challenge Part.
 *
 * The on-chain point lock is `secret * G == lockPoint` (see contracts/challenge/BN254.sol). This
 * module mirrors that curve so the coordinator can generate the linked locks and verify them
 * before any asset is committed:
 *
 *   X = xG          (chain A lock, MST leg)
 *   P = pG          (private relation point; p is never published)
 *   Y = X + P       (chain B lock, ETH leg)
 *   y = x + p mod r (chain B claim scalar)
 *
 * All functions use BigInt, so no external dependency is needed. Point-at-infinity is `null`.
 */

const crypto = require("node:crypto");

/** Base-field modulus of alt_bn128. */
const FIELD_MODULUS =
  21888242871839275222246405745257275088696311157297823662689037894645226208583n;

/** Order of the alt_bn128 prime-order subgroup (scalar field). */
const GROUP_ORDER =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** Generator G = (1, 2). */
const G = Object.freeze({ x: 1n, y: 2n });

/** Normalises an integer into [0, modulus). */
function mod(value, modulus = FIELD_MODULUS) {
  const result = value % modulus;
  return result >= 0n ? result : result + modulus;
}

/** Modular inverse via the extended Euclidean algorithm. */
function invert(value, modulus = FIELD_MODULUS) {
  let oldR = mod(value, modulus);
  let r = modulus;
  let oldS = 1n;
  let s = 0n;

  while (r !== 0n) {
    const quotient = oldR / r;
    [oldR, r] = [r, oldR - quotient * r];
    [oldS, s] = [s, oldS - quotient * s];
  }

  if (oldR !== 1n) throw new Error("bn254: value is not invertible");
  return mod(oldS, modulus);
}

/** True for a valid non-infinity point on y^2 = x^3 + 3. */
function isOnCurve(point) {
  if (!point) return false;
  const { x, y } = point;
  if (x < 0n || y < 0n || x >= FIELD_MODULUS || y >= FIELD_MODULUS) return false;
  if (x === 0n && y === 0n) return false;
  return mod(y * y - (x * x * x + 3n)) === 0n;
}

/** Point negation. */
function pointNeg(point) {
  return point ? { x: point.x, y: mod(-point.y) } : null;
}

/** Affine point addition; returns null for the point at infinity. */
function pointAdd(left, right) {
  if (!left) return right;
  if (!right) return left;

  if (left.x === right.x) {
    if (mod(left.y + right.y) === 0n) return null;
    if (left.y === 0n) return null;
    const slope = mod(3n * left.x * left.x * invert(2n * left.y));
    const x3 = mod(slope * slope - 2n * left.x);
    return { x: x3, y: mod(slope * (left.x - x3) - left.y) };
  }

  const slope = mod((right.y - left.y) * invert(right.x - left.x));
  const x3 = mod(slope * slope - left.x - right.x);
  return { x: x3, y: mod(slope * (left.x - x3) - left.y) };
}

/** Scalar multiplication (double-and-add). The scalar is reduced modulo the group order. */
function pointMul(scalar, point = G) {
  let n = typeof scalar === "bigint" ? scalar : BigInt(scalar);
  let base = point;

  if (n < 0n) {
    n = -n;
    base = pointNeg(base);
  }
  n = mod(n, GROUP_ORDER);
  if (n === 0n || !base) return null;

  let result = null;
  let addend = base;
  while (n > 0n) {
    if ((n & 1n) === 1n) result = pointAdd(result, addend);
    addend = pointAdd(addend, addend);
    n >>= 1n;
  }
  return result;
}

/** Cryptographically random non-zero scalar in [1, r-1]. */
function randomScalar() {
  for (;;) {
    const candidate = BigInt(`0x${crypto.randomBytes(32).toString("hex")}`);
    if (candidate > 0n && candidate < GROUP_ORDER) return candidate;
  }
}

/**
 * Creates the linked lock pair used by the protocol.
 * @param {{secret?: bigint, shift?: bigint}} [values] Fixed values for tests; fresh random values otherwise.
 * @returns {{x: bigint, p: bigint, y: bigint, X: object, P: object, Y: object}}
 */
function deriveLinkedLocks(values = {}) {
  const x = values.secret ?? randomScalar();
  const p = values.shift ?? randomScalar();

  if (x <= 0n || x >= GROUP_ORDER) throw new Error("bn254: secret x must be in [1, r-1]");
  if (p <= 0n || p >= GROUP_ORDER) throw new Error("bn254: shift p must be in [1, r-1]");

  const X = pointMul(x);
  const P = pointMul(p);
  const Y = pointAdd(X, P);
  if (!Y) throw new Error("bn254: x + p produced the point at infinity; retry with another p");

  const y = mod(x + p, GROUP_ORDER);
  if (y === 0n) throw new Error("bn254: y is zero modulo r; retry with another p");

  return { x, p, y, X, P, Y };
}

/**
 * Verifies the public relation Y == X + P, exactly what the counterparty checks before funding
 * the second leg. It never needs x, y or p.
 */
function verifyLink({ X, P, Y }) {
  if (!isOnCurve(X) || !isOnCurve(P) || !isOnCurve(Y)) return false;
  return samePoint(pointAdd(X, P), Y);
}

/** True when `secret * G == lockPoint`. */
function verifyClaim({ lock, secret }) {
  if (!isOnCurve(lock)) return false;
  if (secret <= 0n || secret >= GROUP_ORDER) return false;
  return samePoint(pointMul(secret), lock);
}

/** Point equality that also handles the infinity sentinel. */
function samePoint(left, right) {
  if (!left) return !right;
  if (!right) return false;
  return left.x === right.x && left.y === right.y;
}

const toHex = (value) => `0x${value.toString(16).padStart(64, "0")}`;

function pointToHex(point) {
  return point ? { x: toHex(point.x), y: toHex(point.y) } : null;
}

function pointFromHex(point) {
  if (!point) return null;
  return { x: BigInt(point.x), y: BigInt(point.y) };
}

function scalarToHex(value) {
  return toHex(value);
}

function scalarFromHex(value) {
  return BigInt(value);
}

module.exports = {
  FIELD_MODULUS,
  GROUP_ORDER,
  G,
  mod,
  invert,
  isOnCurve,
  pointNeg,
  pointAdd,
  pointMul,
  randomScalar,
  deriveLinkedLocks,
  verifyLink,
  verifyClaim,
  samePoint,
  pointToHex,
  pointFromHex,
  scalarToHex,
  scalarFromHex,
};
