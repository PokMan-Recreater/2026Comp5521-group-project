# AI use

Disclosure required by the course AI policy, to be read together with `Changes.md`.
It covers the design of the protocol as well as the code.

## Tools

- Claude (Anthropic), used through a coding assistant inside VS Code.

## What the AI produced

AI assistance was used for the design and for the first version of essentially all the material in
this repository:

| Area | Produced with AI assistance |
| --- | --- |
| `contracts/interfaces/IHTLC.sol`, `contracts/libraries/HTLCErrors.sol` | Data model, events, error set |
| `contracts/HTLCBase.sol`, `contracts/ERC20HTLC.sol`, `contracts/ETHHTLC.sol` | State machine, swap-id derivation, reentrancy guard, both legs |
| `contracts/challenge/*` | BN254 point-lock contracts and the additive construction described in README section 14 |
| `contracts/mocks/*` | Test harnesses and malicious receivers/tokens |
| `scripts/*` | Coordinator library, the six step scripts, deployment and inspection, challenge scripts |
| `test/*` | Six test suites, 162 tests |
| `frontend/*` | React/Vite console, components and `lib/` |
| `README.md`, `Changes.md` | Design write-up, requirement tables, status notes |

The architecture in README sections 4 to 7 (one shared base contract with two thin asset legs,
deterministic swap ids, asymmetric timelocks, checks-effects-interactions plus a reentrancy guard)
and the point-lock construction in section 14 were proposed by the AI. They are presented here as
the design of the project; the group is responsible for being able to explain and defend them.

A cleanup pass on top of the generated code removed comments that contradicted the implementation,
shortened the documentation and deleted duplicated state writes. That pass was also AI-assisted; it
did not change behaviour.

## What the group must complete

Only the group can state the following, and it has to be true. Replace this list with your own
statements before submitting, and delete anything that does not apply:

- which files each member read line by line and can explain without notes;
- which parts were changed after the AI draft, and why;
- which tests each member ran, on which machine, and what the result was;
- whether any part of the work was written without AI assistance.

Do not submit this file with this section unchanged.

## Verification performed

- `npm test`: 162 passing.
- `npm run coverage`: 100% statements, branches, functions and lines on the five basic contracts.
- `npm run lint`: no errors or warnings.
- `npm run build` in `frontend/`: succeeds.
- Deployment to Sepolia and Arbitrum Sepolia has not been done, so the live demo (Task E) is still
  pending. See `Changes.md`.

## Design points to be able to defend

1. Why the ETH leg expires strictly before the MST leg, and what breaks if the order is reversed.
2. Why the two legs derive different swap ids, and how the coordinator pairs them without comparing ids.
3. Why the status is written before the asset transfer, and what the reentrancy guard still covers.
4. Why the claim window closes at `timelock` instead of overlapping the refund window.
5. How `X = xG`, `Y = X + P` and `y = x + p` hide the link between the two claims, and what an
   observer can still see.
