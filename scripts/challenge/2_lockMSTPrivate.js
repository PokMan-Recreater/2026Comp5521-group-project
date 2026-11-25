// SPDX-License-Identifier: MIT
"use strict";

/**
 * Challenge Part, step 2 - Alice locks MST behind X on Ethereum Sepolia.
 *
 *   npx hardhat run scripts/challenge/2_lockMSTPrivate.js --network sepolia
 *
 * This is the longer-timelock leg: Alice funds first and later claims the ETH leg with y.
 */

const hre = require("hardhat");

const { ethers } = hre;

const {
  attachMst,
  currentChain,
  futureDeadline,
  getActors,
  receiverOf,
  senderOf,
  txUrl,
} = require("../lib/chain");
const { latestSwap, recordLeg } = require("../lib/swapStore");
const { locksFromRecord, assertPointLink, attachPointLeg, pointSwapId, usePrivateState } = require("./lib");

async function main() {
  usePrivateState();
  const info = currentChain();
  if (info.leg !== "mst") {
    throw new Error(`Run this with --network sepolia (it locks the MST leg); current network is ${hre.network.name}`);
  }

  const record = latestSwap();
  if (record.kind !== "point-lock") throw new Error("The newest challenge record is not a point-lock swap");
  if (record.legs && record.legs.mst && record.legs.mst.swapId) {
    console.log(`The MST point-lock leg is already locked: ${record.legs.mst.swapId}`);
    return;
  }

  const locks = locksFromRecord(record);
  assertPointLink({ ...locks, label: "the recorded challenge locks" });

  const actors = await getActors();
  const sender = senderOf("sepolia", actors); // Alice
  const receiver = receiverOf("sepolia", actors); // Bob

  const amount = BigInt(record.amounts.mst);
  const token = await attachMst(sender);
  const tokenAddress = await token.getAddress();

  const balance = await token.balanceOf(sender.address);
  if (balance < amount) {
    throw new Error(
      `Alice (${sender.address}) holds ${balance} MST but the swap needs ${amount}. ` +
        "Run scripts/mintApproveMST.js --network sepolia first."
    );
  }

  const leg = await attachPointLeg("sepolia", sender);
  const allowance = await token.allowance(sender.address, await leg.getAddress());
  if (allowance < amount) {
    const approveTx = await token.connect(sender).approve(await leg.getAddress(), amount);
    await approveTx.wait();
  }

  const timelock = await futureDeadline(record.timelockOffsets.mst);
  const expectedSwapId = pointSwapId({
    sender: sender.address,
    receiver: receiver.address,
    tokenContract: tokenAddress,
    amount,
    lockX: locks.X.x,
    lockY: locks.X.y,
    timelock,
  });

  const predictedSwapId = await leg
    .connect(sender)
    .lockMST.staticCall(receiver.address, amount, locks.X.x, locks.X.y, timelock);
  if (predictedSwapId !== expectedSwapId) {
    throw new Error(
      `Off-chain point swap id ${expectedSwapId} does not match the id PointLockERC20HTLC returns ` +
        `(${predictedSwapId}). scripts/challenge/bn254.js and the contract disagree.`
    );
  }

  console.log(`Locking ${ethers.formatUnits(amount, 18)} MST behind X on ${info.label}`);
  console.log(`  group    ${record.groupId}`);
  console.log(`  lock X   (${locks.X.x}, ${locks.X.y})`);
  console.log(`  timelock ${timelock}  (${record.timelockOffsets.mst}s from now)`);

  const tx = await leg.connect(sender).lockMST(receiver.address, amount, locks.X.x, locks.X.y, timelock);
  const receipt = await tx.wait();

  recordLeg(
    record.groupId,
    "mst",
    {
      chain: "sepolia",
      contract: await leg.getAddress(),
      swapId: predictedSwapId,
      txHash: receipt.hash,
      blockNumber: receipt.blockNumber,
      timelock: timelock.toString(),
      amount: amount.toString(),
      sender: sender.address,
      receiver: receiver.address,
      lockX: { x: locks.X.x.toString(), y: locks.X.y.toString() },
      status: "OPEN",
    },
    { status: "MST_LOCKED" }
  );

  console.log(`\n  swapId ${predictedSwapId}`);
  console.log(`  tx     ${txUrl("sepolia", receipt.hash)}`);
  console.log("\nNext: npx hardhat run scripts/challenge/3_lockETHPrivate.js --network arbitrumSepolia");
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
