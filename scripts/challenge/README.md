# Challenge Part — private point-lock swap

This directory implements the optional **Challenge Part** of the COMP 5521 project: a cross-chain swap
whose two legs never share a hashlock or claim preimage. The full design, security argument and privacy
evaluation are in the root `README.md` §14.

## Idea

```
X = xG                 MST lock on Sepolia
P = pG                 private relation point, never on-chain
Y = X + P = (x+p)G     ETH lock on Arbitrum Sepolia
y = x + p mod r        ETH claim scalar
```

Alice claims ETH with `y`; Bob, who knows `p`, derives `x = y - p mod r` and claims MST with `x`. An
observer cannot derive either scalar from the other without `p`, and the two on-chain locks are different
BN254 points. `3_lockETHPrivate.js` verifies `Y == X + P` before committing ETH. Only `X` and `Y` go
on-chain; the private shift `p` is sent to Bob over a private off-chain channel.

## Run book

```powershell
npx hardhat run scripts/challenge/deployPointLock.js --network sepolia
npx hardhat run scripts/challenge/deployPointLock.js --network arbitrumSepolia
# add POINT_ERC20_HTLC_ADDRESS / POINT_ETH_HTLC_ADDRESS to .env

npx hardhat run scripts/challenge/mintApproveMST.js --network sepolia
npx hardhat run scripts/challenge/1_generatePrivateSwap.js --network sepolia
npx hardhat run scripts/challenge/2_lockMSTPrivate.js --network sepolia
npx hardhat run scripts/challenge/3_lockETHPrivate.js --network arbitrumSepolia
npx hardhat run scripts/challenge/4_verifyPrivate.js --network sepolia
npx hardhat run scripts/challenge/5_claimPrivate.js --network arbitrumSepolia
npx hardhat run scripts/challenge/5_claimPrivate.js --network sepolia
npx hardhat run scripts/challenge/inspectPrivate.js

# refund path (use shortened timelocks, e.g. 60/120)
npx hardhat run scripts/challenge/6_refundPrivate.js --network arbitrumSepolia
npx hardhat run scripts/challenge/6_refundPrivate.js --network sepolia
```

The private record is `scripts/.state/private-swaps.json` (git-ignored), separate from the basic
`swaps.json`.

## Demonstrate a failed verification

```powershell
node scripts/challenge/demoInvalidRelation.js
```

It prints `REFUSED` for a second lock whose point is not `X + P`, and shows that the first leg's scalar
does not open the second leg.

## Tests

`npx hardhat test test/pointLock.test.js` → 14 passing. The full `npm test` suite is 162 passing.
