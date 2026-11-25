// SPDX-License-Identifier: MIT
"use strict";

/**
 * Challenge Part - independent two-chain state report for a private point-lock swap.
 *
 *   npx hardhat run scripts/challenge/inspectPrivate.js
 *
 * Read-only: each leg is read through its own RPC endpoint, the relation Y = X + P is re-checked,
 * and the report shows the actions that are legal right now.
 */

const { CHAINS, txUrl } = require("../lib/chain");
const { latestSwap } = require("../lib/swapStore");
const bn = require("./bn254");
const {
  usePrivateState,
  readOnlyPointLeg,
  readPointLeg,
  locksFromRecord,
  formatPoint,
} = require("./lib");

function classify(swap, now) {
  if (!swap) return "MISSING";
  if (swap.statusName === "CLAIMED") return "CLAIMED";
  if (swap.statusName === "REFUNDED") return "REFUNDED";
  if (swap.statusName !== "OPEN") return "MISSING";
  return BigInt(now) < BigInt(swap.timelock) ? "CLAIMABLE" : "REFUNDABLE";
}

function describe(chainLabel, swap, state, now) {
  if (!swap) return `${chainLabel.padEnd(18)} no point-lock swap under this id yet`;
  const left = Number(BigInt(swap.timelock) - BigInt(now));
  const when = left >= 0 ? `expires in ${left}s` : `expired ${-left}s ago`;
  return (
    `${chainLabel.padEnd(18)} [${state}] amount=${swap.amount} lock=${formatPoint({ x: swap.lockX, y: swap.lockY })} ` +
    `timelock=${swap.timelock} (${when}) swapId=${swap.swapId}`
  );
}

async function main() {
  usePrivateState();
  const record = latestSwap();
  if (record.kind !== "point-lock") throw new Error("The newest challenge record is not a point-lock swap");

  const mstLeg = await readOnlyPointLeg("sepolia");
  const ethLeg = await readOnlyPointLeg("arbitrumSepolia");
  const mstSwap = await readPointLeg(mstLeg, record.legs?.mst?.swapId);
  const ethSwap = await readPointLeg(ethLeg, record.legs?.eth?.swapId);

  const now = Math.floor(Date.now() / 1000);
  const mstState = classify(mstSwap, now);
  const ethState = classify(ethSwap, now);
  const locks = locksFromRecord(record);

  console.log(`\nChallenge swap group ${record.groupId}   status=${record.status}   now=${now}`);
  console.log(`  MST amount ${record.amounts.mst}  ETH amount ${record.amounts.eth}`);
  console.log(`  X (MST)    ${formatPoint(locks.X)}   ${record.parties.mstSender} -> ${record.parties.mstReceiver}`);
  console.log(`  Y (ETH)    ${formatPoint(locks.Y)}   ${record.parties.ethSender} -> ${record.parties.ethReceiver}`);
  console.log(`  P          ${formatPoint(locks.P)}   (off-chain relation point; never on-chain)`);

  console.log("\nOn-chain state");
  console.log(describe(CHAINS.sepolia.label, mstSwap, mstState, now));
  console.log(describe(CHAINS.arbitrumSepolia.label, ethSwap, ethState, now));

  const relationOk =
    Boolean(mstSwap && ethSwap) &&
    bn.verifyLink({ X: { x: mstSwap.lockX, y: mstSwap.lockY }, P: locks.P, Y: { x: ethSwap.lockX, y: ethSwap.lockY } });
  const bothOpen = mstSwap?.statusName === "OPEN" && ethSwap?.statusName === "OPEN";

  console.log(`\nChallenge relation ${relationOk ? "OK" : "INVALID"}`);
  if (relationOk) {
    console.log(
      bothOpen
        ? "  Y = X + P and X != Y: the two open legs are linked without a shared hashlock."
        : "  Y = X + P and X != Y: the pair is still correctly related (the swap is finished)."
    );
  }

  console.log("\nTransactions");
  console.log(`  MST lock  ${record.legs?.mst?.txHash ? txUrl("sepolia", record.legs.mst.txHash) : "-"}`);
  console.log(`  ETH lock  ${record.legs?.eth?.txHash ? txUrl("arbitrumSepolia", record.legs.eth.txHash) : "-"}`);
  console.log(`  ETH claim ${record.legs?.eth?.claimTxHash ? txUrl("arbitrumSepolia", record.legs.eth.claimTxHash) : "-"}`);
  console.log(`  MST claim ${record.legs?.mst?.claimTxHash ? txUrl("sepolia", record.legs.mst.claimTxHash) : "-"}`);

  const actions = [];
  if (ethState === "CLAIMABLE") actions.push("Alice claims ETH with y: scripts/challenge/5_claimPrivate.js --network arbitrumSepolia");
  if (ethState === "CLAIMED" && mstState === "CLAIMABLE") {
    actions.push("Bob derives x = y - p and claims MST: scripts/challenge/5_claimPrivate.js --network sepolia");
  }
  if (ethState === "REFUNDABLE") actions.push("Bob refunds ETH: scripts/challenge/6_refundPrivate.js --network arbitrumSepolia");
  if (mstState === "REFUNDABLE") actions.push("Alice refunds MST: scripts/challenge/6_refundPrivate.js --network sepolia");
  if (mstState === "CLAIMED" && ethState === "CLAIMED") actions.push("private swap complete");
  if (mstState === "REFUNDED" && ethState === "REFUNDED") actions.push("private swap cancelled - no asset changed hands");

  console.log("\nPossible actions");
  if (actions.length === 0) console.log("  none - wait for a deadline or lock the missing leg");
  for (const action of actions) console.log(`  ${action}`);
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
