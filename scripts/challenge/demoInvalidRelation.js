// SPDX-License-Identifier: MIT
"use strict";

/**
 * Challenge Part - CH1/CH3 failed-verification demonstration (off-chain, no transaction).
 *
 *   node scripts/challenge/demoInvalidRelation.js
 *
 * Shows that a second lock which is not X + P is rejected by the counterparty's verification, and
 * that the first leg's scalar does not open the second leg. This is the "invalid proof / unrelated
 * lock pair" case required by CH3.
 */

const bn = require("./bn254");
const { assertPointLink } = require("./lib");

function main() {
  const good = bn.deriveLinkedLocks({ secret: 123456789n, shift: 987654321n });
  const attacker = bn.deriveLinkedLocks({ secret: 123456789n, shift: 555555555n });

  console.log("\nValid pair");
  console.log(`  X = X + P check: ${bn.verifyLink(good)}`);
  console.log(`  x opens X: ${bn.verifyClaim({ lock: good.X, secret: good.x })}`);
  console.log(`  y opens Y: ${bn.verifyClaim({ lock: good.Y, secret: good.y })}`);

  console.log("\nInvalid pair (wrong P / unrelated Y)");
  const wrongY = attacker.Y;
  console.log(`  Y' = X + P' check against the real P: ${bn.verifyLink({ X: good.X, P: good.P, Y: wrongY })}`);

  try {
    assertPointLink({ X: good.X, P: good.P, Y: wrongY, label: "the candidate locks" });
    throw new Error("BUG: assertPointLink accepted an unrelated pair");
  } catch (error) {
    console.log(`  counterparty result: REFUSED - ${error.message}`);
  }

  console.log("\nWrong claim scalar");
  console.log(`  x opens Y (must be false): ${bn.verifyClaim({ lock: good.Y, secret: good.x })}`);
  console.log(`  y opens X (must be false): ${bn.verifyClaim({ lock: good.X, secret: good.y })}`);

  if (bn.verifyLink({ X: good.X, P: good.P, Y: wrongY })) throw new Error("BUG: invalid relation accepted");
  if (bn.verifyClaim({ lock: good.Y, secret: good.x })) throw new Error("BUG: wrong scalar accepted");

  console.log("\nOK - an unrelated second lock and a wrong claim scalar are both rejected.\n");
}

try {
  main();
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
}
