const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const bn = require("../scripts/challenge/bn254");

const ZERO_ADDRESS = ethers.ZeroAddress;
const SwapStatus = { EMPTY: 0n, OPEN: 1n, CLAIMED: 2n, REFUNDED: 3n };

/** Off-chain mirror of PointLockBase.generatePointSwapId. */
function computePointSwapId({ sender, receiver, tokenContract, amount, lockX, lockY, timelock }) {
  return ethers.solidityPackedKeccak256(
    ["address", "address", "address", "uint256", "uint256", "uint256", "uint256"],
    [sender, receiver, tokenContract, amount, lockX, lockY, timelock]
  );
}

/** First event with `name` emitted by `contract` in `receipt`, or null. */
function findEvent(receipt, contract, name) {
  for (const log of receipt.logs) {
    try {
      const parsed = contract.interface.parseLog(log);
      if (parsed && parsed.name === name) return parsed;
    } catch {
      // not this contract's log
    }
  }
  return null;
}

describe("Challenge Part - BN254 point-lock HTLC", function () {
  let alice;
  let bob;
  let stranger;
  let mst;
  let mstLeg;
  let ethLeg;
  let locks;
  let amountMst;
  let amountEth;
  let ethTimelock;
  let mstTimelock;

  beforeEach(async function () {
    [alice, bob, stranger] = await ethers.getSigners();

    const MockMST = await ethers.getContractFactory("MockMST");
    mst = await MockMST.deploy();
    await mst.waitForDeployment();

    const PointLockERC20HTLC = await ethers.getContractFactory("PointLockERC20HTLC");
    mstLeg = await PointLockERC20HTLC.deploy(await mst.getAddress());
    await mstLeg.waitForDeployment();

    const PointLockETHHTLC = await ethers.getContractFactory("PointLockETHHTLC");
    ethLeg = await PointLockETHHTLC.deploy();
    await ethLeg.waitForDeployment();

    amountMst = ethers.parseEther("100");
    amountEth = ethers.parseEther("1");

    // Fixed scalars make the expected points reproducible; production scripts use randomScalar().
    locks = bn.deriveLinkedLocks({ secret: 123456789n, shift: 987654321n });

    await mst.mint(alice.address, amountMst);
    await mst.connect(alice).approve(await mstLeg.getAddress(), amountMst);

    const now = BigInt(await time.latest());
    ethTimelock = now + 3600n;
    mstTimelock = now + 7200n;
  });

  function lockMst(overrides = {}) {
    const {
      signer = alice,
      receiver = bob.address,
      amount = amountMst,
      lock = locks.X,
      timelock = mstTimelock,
    } = overrides;
    return mstLeg.connect(signer).lockMST(receiver, amount, lock.x, lock.y, timelock);
  }

  function lockEth(overrides = {}) {
    const {
      signer = bob,
      receiver = alice.address,
      value = amountEth,
      lock = locks.Y,
      timelock = ethTimelock,
    } = overrides;
    return ethLeg.connect(signer).lockETH(receiver, lock.x, lock.y, timelock, { value });
  }

  function mstSwapId(overrides = {}) {
    return computePointSwapId({
      sender: alice.address,
      receiver: bob.address,
      tokenContract: mst.target,
      amount: amountMst,
      lockX: locks.X.x,
      lockY: locks.X.y,
      timelock: mstTimelock,
      ...overrides,
    });
  }

  function ethSwapId(overrides = {}) {
    return computePointSwapId({
      sender: bob.address,
      receiver: alice.address,
      tokenContract: ZERO_ADDRESS,
      amount: amountEth,
      lockX: locks.Y.x,
      lockY: locks.Y.y,
      timelock: ethTimelock,
      ...overrides,
    });
  }

  describe("BN254 point-lock algebra", function () {
    it("uses the BN254 generator and produces on-curve, distinct linked locks", function () {
      expect(bn.isOnCurve(bn.G)).to.equal(true);
      expect(bn.isOnCurve(locks.X)).to.equal(true);
      expect(bn.isOnCurve(locks.P)).to.equal(true);
      expect(bn.isOnCurve(locks.Y)).to.equal(true);

      expect(bn.verifyLink(locks)).to.equal(true);
      expect(bn.samePoint(locks.X, locks.Y)).to.equal(false);
      expect(locks.x).to.not.equal(locks.y);
    });
    it("reduces x + p modulo the group order and still opens Y with the reduced scalar", function () {
      const x = bn.GROUP_ORDER - 5n;
      const p = 10n;
      const wrapped = bn.deriveLinkedLocks({ secret: x, shift: p });

      expect(wrapped.y).to.equal(5n);
      expect(bn.verifyLink(wrapped)).to.equal(true);
      expect(bn.verifyClaim({ lock: wrapped.Y, secret: wrapped.y })).to.equal(true);
      expect(bn.verifyClaim({ lock: wrapped.Y, secret: x })).to.equal(false);
    });



    it("verifies each claim scalar against its own lock and rejects the other leg's scalar", function () {
      expect(bn.verifyClaim({ lock: locks.X, secret: locks.x })).to.equal(true);
      expect(bn.verifyClaim({ lock: locks.Y, secret: locks.y })).to.equal(true);

      // The two legs never share an unlocking value.
      expect(bn.verifyClaim({ lock: locks.Y, secret: locks.x })).to.equal(false);
      expect(bn.verifyClaim({ lock: locks.X, secret: locks.y })).to.equal(false);
    });

    it("rejects a second lock whose point is not X + P (CH1 failed-verification case)", function () {
      const unrelated = bn.deriveLinkedLocks({ secret: 123456789n, shift: 42n });
      expect(bn.verifyLink({ X: locks.X, P: unrelated.P, Y: locks.Y })).to.equal(false);
      expect(bn.verifyLink({ X: locks.X, P: locks.P, Y: unrelated.Y })).to.equal(false);
    });
  });

  describe("point-locked swap creation", function () {
    it("locks MST behind X and ETH behind Y, storing different points and ids", async function () {
      const mstReceipt = await (await lockMst()).wait();
      const ethReceipt = await (await lockEth()).wait();

      const mstId = mstSwapId();
      const ethId = ethSwapId();
      expect(mstId).to.not.equal(ethId);

      const mstSwap = await mstLeg.getPointSwap(mstId);
      const ethSwap = await ethLeg.getPointSwap(ethId);

      expect(mstSwap.status).to.equal(SwapStatus.OPEN);
      expect(mstSwap.sender).to.equal(alice.address);
      expect(mstSwap.receiver).to.equal(bob.address);
      expect(mstSwap.amount).to.equal(amountMst);
      expect(mstSwap.lockX).to.equal(locks.X.x);
      expect(mstSwap.lockY).to.equal(locks.X.y);

      expect(ethSwap.status).to.equal(SwapStatus.OPEN);
      expect(ethSwap.sender).to.equal(bob.address);
      expect(ethSwap.receiver).to.equal(alice.address);
      expect(ethSwap.amount).to.equal(amountEth);
      expect(ethSwap.lockX).to.equal(locks.Y.x);
      expect(ethSwap.lockY).to.equal(locks.Y.y);

      // The two chains never store the same public lock.
      expect(mstSwap.lockX).to.not.equal(ethSwap.lockX);
      expect(mstSwap.lockY).to.not.equal(ethSwap.lockY);

      const created = findEvent(mstReceipt, mstLeg, "PointSwapCreated");
      expect(created.args.lockX).to.equal(locks.X.x);
      expect(findEvent(ethReceipt, ethLeg, "PointSwapCreated").args.lockY).to.equal(locks.Y.y);
    });

    it("rejects a duplicate MST lock before moving any tokens", async function () {
      await (await lockMst()).wait();
      const before = await mst.balanceOf(alice.address);

      await expect(lockMst()).to.be.revertedWithCustomError(mstLeg, "SwapAlreadyExists");
      expect(await mst.balanceOf(alice.address)).to.equal(before);
    });

    it("rejects zero receiver, zero amount, past timelock and off-curve locks", async function () {
      await expect(lockMst({ receiver: ZERO_ADDRESS })).to.be.revertedWithCustomError(mstLeg, "InvalidZeroAddress");
      await expect(lockMst({ amount: 0n })).to.be.revertedWithCustomError(mstLeg, "InvalidZeroAmount");

      const past = BigInt(await time.latest());
      await expect(lockMst({ timelock: past })).to.be.revertedWithCustomError(mstLeg, "InvalidTimelock");
      await expect(lockMst({ lock: { x: 0n, y: 0n } })).to.be.revertedWithCustomError(mstLeg, "InvalidPointLock");
      await expect(lockMst({ lock: { x: 1n, y: 1n } })).to.be.revertedWithCustomError(mstLeg, "InvalidPointLock");
    });

    it("rejects zero-value ETH and native value sent to the ERC20 leg", async function () {
      await expect(lockEth({ value: 0n })).to.be.revertedWithCustomError(ethLeg, "InvalidZeroAmount");
      await expect(
        alice.sendTransaction({ to: await mstLeg.getAddress(), value: 1n })
      ).to.be.revertedWithCustomError(mstLeg, "NativeValueNotAllowed");
    });

    it("reverts getPointSwap for an unknown id", async function () {
      await expect(mstLeg.getPointSwap(ethers.id("unknown"))).to.be.revertedWithCustomError(
        mstLeg,
        "SwapDoesNotExist"
      );
    });
  });

  describe("atomic private claim flow (CH2)", function () {
    it("Alice claims ETH with y, then Bob derives x = y - p and claims MST", async function () {
      await (await lockMst()).wait();
      await (await lockEth()).wait();
      const mstId = mstSwapId();
      const ethId = ethSwapId();

      const aliceEthBefore = await ethers.provider.getBalance(alice.address);
      const bobMstBefore = await mst.balanceOf(bob.address);

      const ethReceipt = await (await ethLeg.connect(alice).claimETH(ethId, locks.y)).wait();
      const claimed = findEvent(ethReceipt, ethLeg, "PointSwapClaimed");
      expect(claimed.args.secret).to.equal(locks.y);

      // Bob's private derivation: x = y - p mod r.
      const derivedX = bn.mod(locks.y - locks.p, bn.GROUP_ORDER);
      expect(derivedX).to.equal(locks.x);

      await (await mstLeg.connect(bob).claimMST(mstId, derivedX)).wait();

      expect((await ethLeg.getPointSwap(ethId)).status).to.equal(SwapStatus.CLAIMED);
      expect((await mstLeg.getPointSwap(mstId)).status).to.equal(SwapStatus.CLAIMED);
      expect(await mst.balanceOf(bob.address)).to.equal(bobMstBefore + amountMst);
      expect(await ethers.provider.getBalance(alice.address)).to.be.greaterThan(aliceEthBefore);
    });

    it("rejects the wrong leg's scalar and zero/out-of-range scalars", async function () {
      await (await lockMst()).wait();
      await (await lockEth()).wait();

      await expect(ethLeg.connect(alice).claimETH(ethSwapId(), locks.x)).to.be.revertedWithCustomError(
        ethLeg,
        "InvalidPointSecret"
      );
      await expect(ethLeg.connect(alice).claimETH(ethSwapId(), 0n)).to.be.revertedWithCustomError(
        ethLeg,
        "InvalidPointSecret"
      );
      await expect(
        ethLeg.connect(alice).claimETH(ethSwapId(), bn.GROUP_ORDER)
      ).to.be.revertedWithCustomError(ethLeg, "InvalidPointSecret");
    });

    it("rejects claims by anyone other than the receiver", async function () {
      await (await lockEth()).wait();
      await expect(
        ethLeg.connect(stranger).claimETH(ethSwapId(), locks.y)
      ).to.be.revertedWithCustomError(ethLeg, "UnauthorizedReceiver");
    });

    it("rejects a claim after the deadline", async function () {
      const deadline = BigInt(await time.latest()) + 100n;
      await (await lockEth({ timelock: deadline })).wait();
      const id = ethSwapId({ timelock: deadline });

      await time.increaseTo(deadline);
      await expect(ethLeg.connect(alice).claimETH(id, locks.y)).to.be.revertedWithCustomError(
        ethLeg,
        "TimelockExpired"
      );
    });
  });


  describe("timeout refunds", function () {
    it("refuses early refunds, then refunds both legs to their senders", async function () {
      await (await lockMst()).wait();
      await (await lockEth()).wait();
      const mstId = mstSwapId();
      const ethId = ethSwapId();

      await expect(mstLeg.connect(alice).refundMST(mstId)).to.be.revertedWithCustomError(
        mstLeg,
        "TimelockNotExpired"
      );
      await expect(ethLeg.connect(bob).refundETH(ethId)).to.be.revertedWithCustomError(
        ethLeg,
        "TimelockNotExpired"
      );

      await time.increaseTo(ethTimelock);
      await expect(ethLeg.connect(alice).refundETH(ethId)).to.be.revertedWithCustomError(
        ethLeg,
        "UnauthorizedSender"
      );
      await (await ethLeg.connect(bob).refundETH(ethId)).wait();
      expect((await ethLeg.getPointSwap(ethId)).status).to.equal(SwapStatus.REFUNDED);

      await time.increaseTo(mstTimelock);
      await (await mstLeg.connect(alice).refundMST(mstId)).wait();
      expect((await mstLeg.getPointSwap(mstId)).status).to.equal(SwapStatus.REFUNDED);
      expect(await mst.balanceOf(alice.address)).to.equal(amountMst);
    });
  });
});

