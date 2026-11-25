// SPDX-License-Identifier: MIT
"use strict";

/**
 * Challenge Part, step 1 - create the linked point-lock secrets and the private swap record.
 *
 *   npx hardhat run scripts/challenge/1_generatePrivateSwap.js --network sepolia
 *
 * Alice creates:
 *   x  (claim scalar for the MST leg)          X = xG
 *   p  (shared private shift)                  P = pG
 *   y = x + p mod r                            Y = X + P
 *
 * X is published on Sepolia when the MST is locked, Y on Arbitrum when the ETH is locked. Neither
 * P nor p is ever sent to a contract: Bob verifies Y == X + P off-chain before funding the ETH leg.
 * The record (git-ignored) stores x, p, y so the step scripts can operate; only X and Y are public.
 */

const hre = require("hardhat");

const { ethers } = hre;

const { currentChain, getActors, optionalNumber, requireActor } = require("../lib/chain");
const { createSwap } = require("../lib/swapStore");
const bn = require("./bn254");
const { usePrivateState, assertPointLink } = require("./lib");

const DEFAULTS = {
  mstAmount: "100",
  ethAmount: "0.01",
  ethTimelockSeconds: 900,
  mstTimelockSeconds: 1800,
};

function optionalNumberString(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === "") return fallback;
  const value = String(raw).trim();
  if (!/^\d+(\.\d+)?$/.test(value) || Number(value) <= 0) {
    throw new Error(`${name} must be a positive decimal amount, got "${value}"`);
  }
  return value;
}

async function main() {
  usePrivateState();
  const info = currentChain();
  const actors = await getActors();
  const alice = requireActor(actors, "alice");
  const bob = requireActor(actors, "bob");

  const mstAmount = ethers.parseEther(optionalNumberString("SWAP_MST_AMOUNT", DEFAULTS.mstAmount));
  const ethAmount = ethers.parseEther(optionalNumberString("SWAP_ETH_AMOUNT", DEFAULTS.ethAmount));
  const ethTimelockSeconds = optionalNumber("ETH_TIMELOCK_SECONDS", DEFAULTS.ethTimelockSeconds);
  const mstTimelockSeconds = optionalNumber("ERC20_TIMELOCK_SECONDS", DEFAULTS.mstTimelockSeconds);

  if (ethTimelockSeconds >= mstTimelockSeconds) {
    throw new Error(
      `Unsafe timelock offsets: ETH_TIMELOCK_SECONDS (${ethTimelockSeconds}) must be strictly smaller ` +
        `than ERC20_TIMELOCK_SECONDS (${mstTimelockSeconds}).`
    );
  }
  if (mstAmount <= 0n || ethAmount <= 0n) throw new Error("Both swap amounts must be non-zero");

  const locks = bn.deriveLinkedLocks();
  assertPointLink(locks);

  const record = createSwap({
    kind: "point-lock",
    network: { mst: "sepolia", eth: "arbitrumSepolia" },
    contracts: {
      mstToken: process.env.MST_ADDRESS || null,
      pointErc20Htlc: process.env.POINT_ERC20_HTLC_ADDRESS || null,
      pointEthHtlc: process.env.POINT_ETH_HTLC_ADDRESS || null,
    },
    parties: {
      mstSender: alice.address,
      mstReceiver: bob.address,
      ethSender: bob.address,
      ethReceiver: alice.address,
    },
    amounts: { mst: mstAmount.toString(), eth: ethAmount.toString() },
    timelockOffsets: { mst: mstTimelockSeconds, eth: ethTimelockSeconds },
    lockX: bn.pointToHex(locks.X),
    lockY: bn.pointToHex(locks.Y),
    pointP: bn.pointToHex(locks.P),
    secretX: bn.scalarToHex(locks.x),
    secretY: bn.scalarToHex(locks.y),
    shiftP: bn.scalarToHex(locks.p),
    legs: {},
  });

  console.log(`\nPrivate point-lock swap created on ${info.label}\n`);
  console.log(`  group          ${record.groupId}`);
  console.log(`  MST lock X     (${locks.X.x}, ${locks.X.y})   <-- public, Sepolia`);
  console.log(`  ETH lock Y     (${locks.Y.x}, ${locks.Y.y})   <-- public, Arbitrum Sepolia`);
  console.log(`  relation P     (${locks.P.x}, ${locks.P.y})   <-- off-chain only; never put this on-chain`);
  console.log(`  MST amount     ${ethers.formatUnits(mstAmount, 18)} MST (Alice -> Bob)`);
  console.log(`  ETH amount     ${ethers.formatEther(ethAmount)} ETH (Bob -> Alice)`);
  console.log(`  deadlines      MST +${mstTimelockSeconds}s, ETH +${ethTimelockSeconds}s`);
  console.log("\nPrivate scalars x, p, y are stored in the challenge state file (git-ignored).");
  console.log("Only X and Y go on-chain. Send p to Bob over a private off-chain channel: he recomputes");
  console.log("Y = X + P before locking, and later derives x = y - p from the public y.");
  console.log("\nNext: npx hardhat run scripts/challenge/2_lockMSTPrivate.js --network sepolia");
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
