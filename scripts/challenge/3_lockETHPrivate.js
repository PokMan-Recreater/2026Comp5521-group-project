// SPDX-License-Identifier: MIT
"use strict";

/**
 * Challenge Part, step 3 - Bob verifies the relation and locks ETH behind Y on Arbitrum Sepolia.
 *
 *   npx hardhat run scripts/challenge/3_lockETHPrivate.js --network arbitrumSepolia
 *
 * CH1 checkpoint: Bob reads X from the MST leg on Sepolia, recomputes Y = X + P from his off-chain
 * relation point P, and compares it with the Y Alice published in the swap record. If the two locks
 * are not related, the script exits before any ETH is committed.
 */

const hre = require("hardhat");

const { ethers } = hre;

const {
  currentChain,
  currentTimestamp,
  futureDeadline,
  getActors,
  receiverOf,
  senderOf,
  txUrl,
} = require("../lib/chain");
const { latestSwap, recordLeg } = require("../lib/swapStore");
const bn = require("./bn254");
const {
  usePrivateState,
  attachPointLeg,
  readOnlyPointLeg,
  readPointLeg,
  pointSwapId,
} = require("./lib");

async function main() {
  usePrivateState();
  const info = currentChain();
  if (info.leg !== "eth") {
    throw new Error(
      `Run this with --network arbitrumSepolia (it locks the ETH leg); current network is ${hre.network.name}`
    );
  }

  const record = latestSwap();
  if (record.kind !== "point-lock") throw new Error("The newest challenge record is not a point-lock swap");
  if (!record.legs || !record.legs.mst || !record.legs.mst.swapId) {
    throw new Error("The MST point-lock leg must be locked first (scripts/challenge/2_lockMSTPrivate.js)");
  }
  if (record.legs.eth && record.legs.eth.swapId) {
    console.log(`The ETH point-lock leg is already locked: ${record.legs.eth.swapId}`);
    return;
  }

  // --- CH1: read the first lock from the other chain and verify the relation -------------------
  const mstLeg = await readOnlyPointLeg("sepolia");
  const mstSwap = await readPointLeg(mstLeg, record.legs.mst.swapId);
  if (!mstSwap) throw new Error(`No point-lock swap ${record.legs.mst.swapId} on Ethereum Sepolia`);
  if (mstSwap.statusName !== "OPEN") {
    throw new Error(`The MST leg is ${mstSwap.statusName}; it must be OPEN before the ETH leg is funded`);
  }

  const X = { x: mstSwap.lockX, y: mstSwap.lockY };
  const p = bn.scalarFromHex(record.shiftP);
  if (p <= 0n || p >= bn.GROUP_ORDER) {
    throw new Error("Refusing to lock: the private shift p is outside [1, r-1]");
  }
  const P = bn.pointMul(p);
  const recordedP = bn.pointFromHex(record.pointP);
  if (!P || !bn.samePoint(P, recordedP)) {
    throw new Error("Refusing to lock: the recorded relation point P is not pG");
  }
  const claimedY = bn.pointFromHex(record.lockY);
  const expectedY = bn.pointAdd(X, P);

  if (!expectedY) {
    throw new Error("Refusing to lock: X + P is the point at infinity; choose a different private shift");
  }
  if (!bn.verifyLink({ X, P, Y: expectedY })) {
    throw new Error("Refusing to lock: the recorded X, P and Y are not a valid additive point-lock relation");
  }
  if (!claimedY || !bn.samePoint(expectedY, claimedY)) {
    throw new Error(
      "Refusing to lock: Alice's claimed Y is not X + P. " +
        `Expected (${expectedY.x}, ${expectedY.y}), got ${claimedY ? `(${claimedY.x}, ${claimedY.y})` : "no Y"}`
    );
  }
  if (bn.samePoint(X, expectedY)) {
    throw new Error("Refusing to lock: X and Y are identical, so the two legs would share a lock");
  }

  const actors = await getActors();
  const sender = senderOf("arbitrumSepolia", actors); // Bob
  const receiver = receiverOf("arbitrumSepolia", actors); // Alice

  const amount = BigInt(record.amounts.eth);
  const balance = await ethers.provider.getBalance(sender.address);
  if (balance <= amount) {
    throw new Error(
      `Bob (${sender.address}) holds ${balance} wei on ${info.label} but the swap needs ${amount} wei plus gas`
    );
  }

  const now = await currentTimestamp();
  if (now >= mstSwap.timelock) {
    throw new Error(
      `The MST leg expired ${now - mstSwap.timelock}s ago (deadline ${mstSwap.timelock}); ` +
        "do not fund the ETH leg. Start a new private swap."
    );
  }

  const timelock = await futureDeadline(record.timelockOffsets.eth);
  if (timelock >= mstSwap.timelock) {
    throw new Error(
      `Unsafe timelocks: the ETH leg would expire at ${timelock}, not strictly before the MST leg ` +
        `(${mstSwap.timelock}). Refusing to lock.`
    );
  }

  const leg = await attachPointLeg("arbitrumSepolia", sender);
  const expectedSwapId = pointSwapId({
    sender: sender.address,
    receiver: receiver.address,
    tokenContract: ethers.ZeroAddress,
    amount,
    lockX: expectedY.x,
    lockY: expectedY.y,
    timelock,
  });

  const predictedSwapId = await leg
    .connect(sender)
    .lockETH.staticCall(receiver.address, expectedY.x, expectedY.y, timelock, { value: amount });
  if (predictedSwapId !== expectedSwapId) {
    throw new Error(
      `Off-chain point swap id ${expectedSwapId} does not match the id PointLockETHHTLC returns ` +
        `(${predictedSwapId}). scripts/challenge/bn254.js and the contract disagree.`
    );
  }

  console.log(`CH1 verification OK: Y = X + P, and X != Y`);
  console.log(`  X          (${X.x}, ${X.y})`);
  console.log(`  Y          (${expectedY.x}, ${expectedY.y})`);
  console.log(`  ETH lock   ${timelock}  (${record.timelockOffsets.eth}s from now)`);
  console.log(`  MST lock   ${mstSwap.timelock}  -> the ETH leg expires ${mstSwap.timelock - timelock}s earlier`);

  const tx = await leg
    .connect(sender)
    .lockETH(receiver.address, expectedY.x, expectedY.y, timelock, { value: amount });
  const receipt = await tx.wait();

  recordLeg(
    record.groupId,
    "eth",
    {
      chain: "arbitrumSepolia",
      contract: await leg.getAddress(),
      swapId: predictedSwapId,
      txHash: receipt.hash,
      timelock: timelock.toString(),
      amount: amount.toString(),
      sender: sender.address,
      receiver: receiver.address,
      lockX: { x: expectedY.x.toString(), y: expectedY.y.toString() },
      status: "OPEN",
    },
    { status: "BOTH_LOCKED" }
  );

  console.log(`\n  swapId ${predictedSwapId}`);
  console.log(`  tx     ${txUrl("arbitrumSepolia", receipt.hash)}`);
  console.log("\nNext: npx hardhat run scripts/challenge/4_verifyPrivate.js --network sepolia");
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
