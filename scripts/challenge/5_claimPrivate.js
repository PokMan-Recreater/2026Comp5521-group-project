// SPDX-License-Identifier: MIT
"use strict";

/**
 * Challenge Part, step 4 - claim both legs with two DIFFERENT scalars.
 *
 *   npx hardhat run scripts/challenge/5_claimPrivate.js --network arbitrumSepolia  # Alice claims ETH with y
 *   npx hardhat run scripts/challenge/5_claimPrivate.js --network sepolia          # Bob claims MST with x
 *
 * CH2: the first claim publishes only y. Bob, who knows the private shift p, derives x = y - p mod r
 * and opens the MST point lock. A public observer who sees y cannot derive x without p.
 */

const { currentChain, currentTimestamp, getActors, receiverOf, txUrl } = require("../lib/chain");
const { latestSwap, recordLeg } = require("../lib/swapStore");
const bn = require("./bn254");
const {
  usePrivateState,
  attachPointLeg,
  claimPointLeg,
  readOnlyPointLeg,
  readPointLeg,
} = require("./lib");

async function claimEthSide(record) {
  if (!record.legs || !record.legs.eth || !record.legs.eth.swapId) {
    throw new Error("The ETH point-lock leg is not locked yet (run scripts/challenge/3_lockETHPrivate.js)");
  }

  const actors = await getActors();
  const alice = receiverOf("arbitrumSepolia", actors);
  const leg = await attachPointLeg("arbitrumSepolia", alice);
  const swap = await readPointLeg(leg, record.legs.eth.swapId);
  if (!swap) throw new Error(`No ETH point-lock swap ${record.legs.eth.swapId}`);
  if (swap.statusName !== "OPEN") throw new Error(`The ETH leg is ${swap.statusName}; nothing to claim`);

  const now = await currentTimestamp();
  if (now >= swap.timelock) {
    throw new Error(`The ETH claim window closed ${now - swap.timelock}s ago; run 6_refundPrivate.js instead`);
  }

  const y = bn.scalarFromHex(record.secretY);
  if (!bn.verifyClaim({ lock: { x: swap.lockX, y: swap.lockY }, secret: y })) {
    throw new Error("The recorded y does not open the on-chain Y lock - refusing to claim");
  }

  console.log(`Alice (${alice.address}) claims the ETH leg ${swap.swapId} with y (not x)`);
  const result = await claimPointLeg({
    leg,
    claimer: alice,
    swapId: swap.swapId,
    secret: y,
    method: "claimETH",
  });

  if (result.revealedSecret === null || BigInt(result.revealedSecret) !== y) {
    throw new Error("The claim succeeded but PointSwapClaimed did not carry the expected y");
  }

  recordLeg(
    record.groupId,
    "eth",
    {
      status: "CLAIMED",
      claimTxHash: result.txHash,
      revealedSecretY: bn.scalarToHex(BigInt(result.revealedSecret)),
    },
    { status: "ETH_CLAIMED" }
  );

  console.log(`  tx        ${txUrl("arbitrumSepolia", result.txHash)}`);
  console.log(`  y         ${bn.scalarToHex(y)}  <- now public on Arbitrum Sepolia`);
  console.log("\nNext: npx hardhat run scripts/challenge/5_claimPrivate.js --network sepolia");
}

async function claimMstSide(record) {
  if (!record.legs || !record.legs.mst || !record.legs.mst.swapId) {
    throw new Error("The MST point-lock leg is not locked yet");
  }

  const revealedY = record.legs?.eth?.revealedSecretY;
  if (!revealedY) {
    throw new Error(
      "No revealed y yet. Run this with --network arbitrumSepolia first: the ETH claim publishes y, " +
        "and Bob is supposed to learn y from that chain, not from this file."
    );
  }

  // Cross-chain check: only claim the MST leg after the ETH leg is really CLAIMED.
  const ethLegRemote = await readOnlyPointLeg("arbitrumSepolia");
  const ethSwap = await readPointLeg(ethLegRemote, record.legs.eth.swapId);
  if (!ethSwap || ethSwap.statusName !== "CLAIMED") {
    throw new Error(
      `The ETH leg is ${ethSwap ? ethSwap.statusName : "missing"} on Arbitrum Sepolia; claim it first`
    );
  }

  const y = BigInt(revealedY);
  const p = bn.scalarFromHex(record.shiftP);
  const x = bn.mod(y - p, bn.GROUP_ORDER);

  const actors = await getActors();
  const bob = receiverOf("sepolia", actors);
  const leg = await attachPointLeg("sepolia", bob);
  const swap = await readPointLeg(leg, record.legs.mst.swapId);
  if (!swap) throw new Error(`No MST point-lock swap ${record.legs.mst.swapId}`);
  if (swap.statusName !== "OPEN") throw new Error(`The MST leg is ${swap.statusName}; nothing to claim`);

  const now = await currentTimestamp();
  if (now >= swap.timelock) {
    throw new Error(`The MST claim window closed ${now - swap.timelock}s ago; run 6_refundPrivate.js instead`);
  }

  if (!bn.verifyClaim({ lock: { x: swap.lockX, y: swap.lockY }, secret: x })) {
    throw new Error("Bob's derived x does not open the on-chain X lock - the private relation is wrong");
  }

  console.log(`Bob (${bob.address}) derives x = y - p mod r and claims the MST leg ${swap.swapId}`);
  console.log(`  y (public) ${bn.scalarToHex(y)}`);
  console.log(`  x (derived) ${bn.scalarToHex(x)}  <- never published by the ETH claim`);

  const result = await claimPointLeg({
    leg,
    claimer: bob,
    swapId: swap.swapId,
    secret: x,
    method: "claimMST",
  });

  recordLeg(record.groupId, "mst", { status: "CLAIMED", claimTxHash: result.txHash }, { status: "COMPLETE" });

  console.log(`  tx          ${txUrl("sepolia", result.txHash)}`);
  console.log("\nPrivate swap complete: Alice received ETH with y, Bob received MST with x.");
  console.log("Run scripts/challenge/inspectPrivate.js to see both chains.");
}

async function main() {
  usePrivateState();
  const info = currentChain();
  const record = latestSwap();
  if (record.kind !== "point-lock") throw new Error("The newest challenge record is not a point-lock swap");

  console.log(`\nChallenge swap group ${record.groupId} on ${info.label}\n`);
  if (info.leg === "eth") await claimEthSide(record);
  else await claimMstSide(record);
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
