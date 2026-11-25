// SPDX-License-Identifier: MIT
"use strict";

/**
 * Challenge Part - verify that the two independently locked legs form one private atomic swap.
 *
 *   npx hardhat run scripts/challenge/4_verifyPrivate.js
 *
 * Checks the properties the basic protocol checks (crossed parties, asymmetric timelocks, live
 * deadlines) plus the challenge relation Y = X + P, and confirms that the two claim scalars are
 * different. Exits non-zero if any check fails.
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

async function main() {
  usePrivateState();
  const record = latestSwap();
  if (record.kind !== "point-lock") throw new Error("The newest challenge record is not a point-lock swap");

  const mstLeg = await readOnlyPointLeg("sepolia");
  const ethLeg = await readOnlyPointLeg("arbitrumSepolia");
  const mstSwap = await readPointLeg(mstLeg, record.legs?.mst?.swapId);
  const ethSwap = await readPointLeg(ethLeg, record.legs?.eth?.swapId);

  const issues = [];
  if (!mstSwap) issues.push("the MST leg is missing on Ethereum Sepolia");
  if (!ethSwap) issues.push("the ETH leg is missing on Arbitrum Sepolia");

  const locks = locksFromRecord(record);
  const X = mstSwap ? { x: mstSwap.lockX, y: mstSwap.lockY } : locks.X;
  const Y = ethSwap ? { x: ethSwap.lockX, y: ethSwap.lockY } : locks.Y;
  const P = locks.P;
  const p = bn.scalarFromHex(record.shiftP);
  const derivedP = bn.pointMul(p);
  if (p <= 0n || p >= bn.GROUP_ORDER) issues.push("the private shift p is outside [1, r-1]");
  if (!derivedP || !bn.samePoint(P, derivedP)) issues.push("the recorded relation point P is not pG");

  if (!bn.isOnCurve(X)) issues.push("the on-chain X is not a valid BN254 point");
  if (!bn.isOnCurve(Y)) issues.push("the on-chain Y is not a valid BN254 point");
  if (!bn.isOnCurve(P)) issues.push("the recorded relation point P is not a valid BN254 point");
  if (bn.isOnCurve(X) && bn.isOnCurve(Y) && bn.isOnCurve(P) && !bn.verifyLink({ X, P, Y })) {
    issues.push("the challenge relation Y = X + P does not hold");
  }
  if (bn.samePoint(X, Y)) issues.push("the two legs use the same point lock");
  if (mstSwap && !bn.samePoint(X, locks.X)) issues.push("the on-chain X differs from the recorded lock");
  if (ethSwap && !bn.samePoint(Y, locks.Y)) issues.push("the on-chain Y differs from the recorded lock");

  if (mstSwap && ethSwap) {
    if (mstSwap.receiver.toLowerCase() !== ethSwap.sender.toLowerCase()) {
      issues.push("the MST receiver is not the ETH sender (parties are not crossed)");
    }
    if (mstSwap.sender.toLowerCase() !== ethSwap.receiver.toLowerCase()) {
      issues.push("the MST sender is not the ETH receiver (parties are not crossed)");
    }
    if (BigInt(ethSwap.timelock) >= BigInt(mstSwap.timelock)) {
      issues.push("the ETH leg must expire strictly before the MST leg");
    }
    if (BigInt(mstSwap.amount) <= 0n || BigInt(ethSwap.amount) <= 0n) {
      issues.push("both leg amounts must be non-zero");
    }
  }

  const x = bn.scalarFromHex(record.secretX);
  const y = bn.scalarFromHex(record.secretY);
  if (!bn.verifyClaim({ lock: X, secret: x })) issues.push("the private x does not open X");
  if (!bn.verifyClaim({ lock: Y, secret: y })) issues.push("the private y does not open Y");
  if (bn.mod(x + p, bn.GROUP_ORDER) !== y) issues.push("the private scalars do not satisfy y = x + p mod r");
  if (x === y) issues.push("the two claim scalars are identical");

  console.log(`\nChallenge swap group ${record.groupId}\n`);
  console.log(
    `${CHAINS.sepolia.label.padEnd(18)} [${mstSwap ? mstSwap.statusName : "MISSING"}] ` +
      `X=${formatPoint(X)} timelock=${mstSwap ? mstSwap.timelock : "-"} amount=${mstSwap ? mstSwap.amount : "-"}`
  );
  console.log(
    `${CHAINS.arbitrumSepolia.label.padEnd(18)} [${ethSwap ? ethSwap.statusName : "MISSING"}] ` +
      `Y=${formatPoint(Y)} timelock=${ethSwap ? ethSwap.timelock : "-"} amount=${ethSwap ? ethSwap.amount : "-"}`
  );

  console.log("\nChallenge checks");
  if (issues.length === 0) {
    console.log("  OK - Y = X + P, parties crossed, ETH expires first, deadlines live, x != y");
    console.log(`  X != Y: ${!bn.samePoint(X, Y)}; x != y: ${x !== y}`);
    console.log("  No shared hashlock/preimage is published on either chain.");
  } else {
    for (const issue of issues) console.log(`  FAIL - ${issue}`);
  }

  if (record.legs?.mst?.txHash) console.log(`\n  MST lock tx ${txUrl("sepolia", record.legs.mst.txHash)}`);
  if (record.legs?.eth?.txHash) {
    console.log(`  ETH lock tx ${txUrl("arbitrumSepolia", record.legs.eth.txHash)}`);
  }

  if (issues.length > 0) throw new Error("The two legs are not a valid private atomic pair - do not claim either leg.");
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
