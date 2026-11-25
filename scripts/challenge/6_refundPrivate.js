// SPDX-License-Identifier: MIT
"use strict";

/**
 * Challenge Part - timeout recovery for the point-locked swap.
 *
 *   npx hardhat run scripts/challenge/6_refundPrivate.js --network arbitrumSepolia
 *   npx hardhat run scripts/challenge/6_refundPrivate.js --network sepolia
 *
 * The ordering is the same as the basic protocol: the ETH leg expires first, so its sender can
 * recover before the longer MST window closes. Early refunds are refused off-chain.
 */

const { currentChain, currentTimestamp, getActors, senderOf, txUrl } = require("../lib/chain");
const { latestSwap, recordLeg } = require("../lib/swapStore");
const { usePrivateState, attachPointLeg, readPointLeg, refundPointLeg } = require("./lib");

function assertRefundable(swap, label, now) {
  if (!swap) throw new Error(`No ${label} point-lock swap found for this group`);
  if (swap.statusName !== "OPEN") {
    throw new Error(`The ${label} leg is already ${swap.statusName} - there is nothing to refund`);
  }
  if (now < swap.timelock) {
    throw new Error(
      `The ${label} timelock has not expired yet: ${swap.timelock - now}s left ` +
        `(deadline ${swap.timelock}, now ${now}). An early refund would revert with TimelockNotExpired.`
    );
  }
}

async function refundEthSide(record) {
  const actors = await getActors();
  const bob = senderOf("arbitrumSepolia", actors);
  const leg = await attachPointLeg("arbitrumSepolia", bob);
  const swap = await readPointLeg(leg, record.legs.eth.swapId);
  const now = await currentTimestamp();

  assertRefundable(swap, "ETH", now);
  console.log(`Bob (${bob.address}) refunds the ETH point-lock leg ${swap.swapId} (expired ${now - swap.timelock}s ago)`);

  const result = await refundPointLeg({ leg, sender: bob, swapId: swap.swapId, method: "refundETH" });
  recordLeg(record.groupId, "eth", { status: "REFUNDED", refundTxHash: result.txHash }, { status: "ETH_REFUNDED" });

  console.log(`  tx   ${txUrl("arbitrumSepolia", result.txHash)}`);
  console.log("\nThe MST leg is a separate swap on Sepolia: refund it once its own deadline passes.");
}

async function refundMstSide(record) {
  const actors = await getActors();
  const alice = senderOf("sepolia", actors);
  const leg = await attachPointLeg("sepolia", alice);
  const swap = await readPointLeg(leg, record.legs.mst.swapId);
  const now = await currentTimestamp();

  assertRefundable(swap, "MST", now);
  console.log(`Alice (${alice.address}) refunds the MST point-lock leg ${swap.swapId} (expired ${now - swap.timelock}s ago)`);

  const result = await refundPointLeg({ leg, sender: alice, swapId: swap.swapId, method: "refundMST" });
  recordLeg(record.groupId, "mst", { status: "REFUNDED", refundTxHash: result.txHash }, { status: "REFUNDED" });

  console.log(`  tx   ${txUrl("sepolia", result.txHash)}`);
  console.log("\nBoth legs are back with their original owners - no asset changed hands.");
}

async function main() {
  usePrivateState();
  const info = currentChain();
  const record = latestSwap();
  if (record.kind !== "point-lock") throw new Error("The newest challenge record is not a point-lock swap");

  console.log(`\nChallenge swap group ${record.groupId} on ${info.label}\n`);

  if (record.legs && record.legs.eth && record.legs.eth.revealedSecretY) {
    console.log(
      "WARNING: the ETH leg was already claimed and y is public. The MST receiver can still claim that leg; " +
        "use 5_claimPrivate.js --network sepolia instead of refunding.\n"
    );
  }

  if (info.leg === "eth") {
    if (!record.legs || !record.legs.eth || !record.legs.eth.swapId) throw new Error("The ETH leg was never locked");
    await refundEthSide(record);
  } else {
    if (!record.legs || !record.legs.mst || !record.legs.mst.swapId) throw new Error("The MST leg was never locked");
    await refundMstSide(record);
  }
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
