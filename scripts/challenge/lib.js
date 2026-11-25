// SPDX-License-Identifier: MIT
"use strict";

/**
 * Shared plumbing for the optional Challenge Part scripts.
 *
 * The challenge uses the same two networks, actors and timelock rules as the basic protocol, but
 * different contracts (`PointLockERC20HTLC` / `PointLockETHHTLC`) and a different state file, so a
 * private run never interferes with a basic swap record.
 */

const { ethers } = require("hardhat");

const {
  chainInfo,
  providerFor,
  requireAddress,
} = require("../lib/chain");

const bn = require("./bn254");

const STATUS_NAMES = { 0: "EMPTY", 1: "OPEN", 2: "CLAIMED", 3: "REFUNDED" };
const NOT_FOUND_SELECTOR = ethers.id("SwapDoesNotExist()").slice(0, 10);

/** Switches the shared swap-store module to the challenge-only state file. */
function usePrivateState() {
  if (!process.env.PRIVATE_SWAP_STATE_FILE || process.env.PRIVATE_SWAP_STATE_FILE.trim() === "") {
    process.env.PRIVATE_SWAP_STATE_FILE = "scripts/.state/private-swaps.json";
  }
  process.env.SWAP_STATE_FILE = process.env.PRIVATE_SWAP_STATE_FILE.trim();
  return process.env.SWAP_STATE_FILE;
}

function pointAddressVar(chainName) {
  return chainInfo(chainName).leg === "mst" ? "POINT_ERC20_HTLC_ADDRESS" : "POINT_ETH_HTLC_ADDRESS";
}

/** Attaches the challenge leg of `chainName` to a signer or provider. */
async function attachPointLeg(chainName, signerOrProvider) {
  const info = chainInfo(chainName);
  const contractName = info.leg === "mst" ? "PointLockERC20HTLC" : "PointLockETHHTLC";
  return ethers.getContractAt(contractName, requireAddress(pointAddressVar(chainName)), signerOrProvider);
}

/** Read-only challenge leg through that chain's own RPC endpoint. */
function readOnlyPointLeg(chainName) {
  return attachPointLeg(chainName, providerFor(chainName));
}

function revertDataOf(error) {
  const data = error?.data ?? error?.info?.error?.data ?? error?.error?.data;
  return typeof data === "string" ? data : null;
}

/**
 * Reads one point-locked leg, or `null` when the id is unknown.
 * @returns {Promise<null | {swapId, sender, receiver, tokenContract, amount, lockX, lockY,
 *   timelock, status, statusName}>}
 */
async function readPointLeg(leg, swapId) {
  if (!swapId) return null;

  try {
    const swap = await leg.getPointSwap(swapId);
    const status = Number(swap.status);
    return {
      swapId,
      sender: swap.sender,
      receiver: swap.receiver,
      tokenContract: swap.tokenContract,
      amount: swap.amount,
      lockX: swap.lockX,
      lockY: swap.lockY,
      timelock: swap.timelock,
      status,
      statusName: STATUS_NAMES[status] ?? String(status),
    };
  } catch (error) {
    if (revertDataOf(error) === NOT_FOUND_SELECTOR) return null;
    throw error;
  }
}

/** Extracts the scalar from a `PointSwapClaimed` event in a mined receipt. */
function findPointClaimedSecret(receipt, leg) {
  for (const log of receipt.logs) {
    try {
      const parsed = leg.interface.parseLog({ topics: log.topics, data: log.data });
      if (parsed && parsed.name === "PointSwapClaimed") return parsed.args.secret;
    } catch {
      // log from another contract
    }
  }
  return null;
}

/** Off-chain mirror of PointLockBase.generatePointSwapId. */
function pointSwapId({ sender, receiver, tokenContract, amount, lockX, lockY, timelock }) {
  return ethers.solidityPackedKeccak256(
    ["address", "address", "address", "uint256", "uint256", "uint256", "uint256"],
    [sender, receiver, tokenContract, amount, lockX, lockY, timelock]
  );
}

/** Reconstructs the public points stored in a challenge swap record. */
function locksFromRecord(record) {
  return {
    X: bn.pointFromHex(record.lockX),
    P: bn.pointFromHex(record.pointP),
    Y: bn.pointFromHex(record.lockY),
  };
}

/** Throws unless Y == X + P and all three points are valid BN254 points. */
function assertPointLink({ X, P, Y, label = "point locks" }) {
  if (!bn.verifyLink({ X, P, Y })) {
    throw new Error(
      `${label} are not a valid additive point lock: expected Y = X + P. ` +
        "Refusing to treat the pair as one atomic swap."
    );
  }
}

/** Claims a point-locked leg and returns the scalar the event made public. */
async function claimPointLeg({ leg, claimer, swapId, secret, method }) {
  const tx = await leg.connect(claimer)[method](swapId, secret);
  const receipt = await tx.wait();
  return { txHash: receipt.hash, revealedSecret: findPointClaimedSecret(receipt, leg) };
}

/** Refunds an expired point-locked leg to its sender. */
async function refundPointLeg({ leg, sender, swapId, method }) {
  const tx = await leg.connect(sender)[method](swapId);
  const receipt = await tx.wait();
  return { txHash: receipt.hash };
}

/** Human-readable point, e.g. `(0x12345678...90abcdef, 0x... )`. */
function formatPoint(point) {
  if (!point) return "<infinity>";
  const short = (value) => {
    const hex = value.toString(16).padStart(64, "0");
    return `0x${hex.slice(0, 8)}...${hex.slice(-8)}`;
  };
  return `(${short(point.x)}, ${short(point.y)})`;
}

module.exports = {
  STATUS_NAMES,
  NOT_FOUND_SELECTOR,
  usePrivateState,
  attachPointLeg,
  readOnlyPointLeg,
  readPointLeg,
  findPointClaimedSecret,
  pointSwapId,
  locksFromRecord,
  assertPointLink,
  claimPointLeg,
  refundPointLeg,
  formatPoint,
};
