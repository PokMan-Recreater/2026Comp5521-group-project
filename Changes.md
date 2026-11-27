# Changes and status

## Differences from the Lab 4 single-chain example

- Two independent chains: `ERC20HTLC` for MST on Ethereum Sepolia and `ETHHTLC` for native ETH on
  Arbitrum Sepolia. Neither contract reads or calls the other; coordination is off-chain.
- Deterministic, domain-separated swap ids, explicit `OPEN / CLAIMED / REFUNDED` states, custom errors,
  checks-effects-interactions and a shared reentrancy guard.
- Asymmetric timelocks: the ETH leg expires strictly before the MST leg, so the ETH claim reveals the
  preimage while the MST leg is still claimable and refunds remain possible.
- A coordinator (`scripts/`) covering secret generation, both locks, pair verification, independent
  two-chain inspection, claims and timeout recovery; a React/Vite interface (`frontend/`) drives the same
  workflow through MetaMask.
- 162 automated tests, including 100 % statement/branch/function/line coverage on the five basic contracts.

## Completed optional extension — Challenge Part

The optional privacy-preserving Challenge Part is implemented as a parallel **BN254 point-lock** deployment:

- `contracts/challenge/BN254.sol`, `PointLockBase.sol`, `PointLockERC20HTLC.sol`, `PointLockETHHTLC.sol`
- `scripts/challenge/` — deployment, private-lock generation, both locks, relation verification, claims,
  refunds, inspection and an invalid-relation demo
- `test/pointLock.test.js` — 14 tests covering CH1/CH2/CH3 behaviour

Construction: `X = xG` on Sepolia, `Y = X + P = (x+p)G` on Arbitrum Sepolia, where `P = pG` and `p` is a
fresh private off-chain shift. Alice claims ETH with `y = x + p mod r`; Bob derives `x = y - p` and claims
MST. The two chains never publish the same lock or claim scalar, and Bob verifies `Y = X + P` before
funding the second leg. See README §14 for the full argument, privacy evaluation, failed-verification case
and limitations.

## Known incomplete requirements

- The contracts have **not** been deployed to the real Sepolia / Arbitrum Sepolia testnets; no deployed
  addresses are recorded in README §10 or `frontend/.env` yet, so Task E (live demo) is still blocked.
- `Report.pdf`, the presentation/PPT and the contribution table are not in this repository.
- The AI-use disclosure is written up in `AI-USE.md`. The group still has to replace the "What the
  group must complete" section with its own statements, and the report must repeat the summary.
- The Challenge Part is CLI-driven; the Task C frontend still drives the basic hashlock workflow.
- The Challenge Part needs the same real testnet deployment as the basic contracts before it can be
  demonstrated live.
