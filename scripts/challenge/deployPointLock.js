// SPDX-License-Identifier: MIT
"use strict";

/**
 * Challenge Part - deploy the point-locked contracts.
 *
 *   npx hardhat run scripts/challenge/deployPointLock.js --network sepolia
 *   npx hardhat run scripts/challenge/deployPointLock.js --network arbitrumSepolia
 *
 * Sepolia: reuses `MST_ADDRESS` when set, otherwise deploys the demo MockMST, then deploys
 * `PointLockERC20HTLC`. Arbitrum Sepolia: deploys `PointLockETHHTLC`. The printed variables go
 * into `.env` (`POINT_ERC20_HTLC_ADDRESS`, `POINT_ETH_HTLC_ADDRESS`).
 */

const hre = require("hardhat");

const { ethers } = hre;

const { addressUrl, currentChain, optionalEnv } = require("../lib/chain");

const DEMO_MST_SUPPLY = ethers.parseEther("1000000");

async function deploySepolia(deployer) {
  let mstAddress = optionalEnv("MST_ADDRESS", "");

  if (mstAddress) {
    const code = await ethers.provider.getCode(mstAddress);
    if (code === "0x") throw new Error(`MST_ADDRESS ${mstAddress} has no code on ${hre.network.name}`);
    console.log(`Reusing the existing MST token at ${mstAddress}`);
  } else {
    const MockMST = await ethers.getContractFactory("MockMST");
    const mst = await MockMST.deploy();
    await mst.waitForDeployment();
    mstAddress = await mst.getAddress();

    const mintTx = await mst.mint(deployer.address, DEMO_MST_SUPPLY);
    await mintTx.wait();
    console.log(`Deployed the demo MST at ${mstAddress} and minted 1,000,000 MST to the deployer`);
  }

  const PointLockERC20HTLC = await ethers.getContractFactory("PointLockERC20HTLC");
  const leg = await PointLockERC20HTLC.deploy(mstAddress);
  await leg.waitForDeployment();
  const legAddress = await leg.getAddress();

  console.log(`\nChallenge deployment summary (${hre.network.name})`);
  console.log(`  MST token          ${mstAddress}  ${addressUrl(hre.network.name, mstAddress)}`);
  console.log(`  PointLockERC20     ${legAddress}  ${addressUrl(hre.network.name, legAddress)}`);
  console.log("\nAdd these to .env:");
  console.log(`MST_ADDRESS=${mstAddress}`);
  console.log(`POINT_ERC20_HTLC_ADDRESS=${legAddress}`);
}

async function deployArbitrum() {
  const PointLockETHHTLC = await ethers.getContractFactory("PointLockETHHTLC");
  const leg = await PointLockETHHTLC.deploy();
  await leg.waitForDeployment();
  const legAddress = await leg.getAddress();

  console.log(`\nChallenge deployment summary (${hre.network.name})`);
  console.log(`  PointLockETH       ${legAddress}  ${addressUrl(hre.network.name, legAddress)}`);
  console.log("\nAdd this to .env:");
  console.log(`POINT_ETH_HTLC_ADDRESS=${legAddress}`);
}

async function main() {
  const info = currentChain();
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("No signer: set DEPLOYER_PRIVATE_KEY in .env");

  const { chainId } = await ethers.provider.getNetwork();
  console.log(`Deploying the challenge contracts to ${info.label} (chainId ${chainId}) as ${deployer.address}`);

  if (info.leg === "mst") await deploySepolia(deployer);
  else await deployArbitrum();

  console.log("\nNext: npx hardhat run scripts/challenge/1_generatePrivateSwap.js --network sepolia");
}

main().catch((error) => {
  console.error(`\nDeployment failed: ${error.message}`);
  process.exitCode = 1;
});
