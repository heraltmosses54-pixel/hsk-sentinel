// HSK Sentinel — deploy + seed script (HSK Chain Testnet, chain 133).
// Deploys all contracts, wires the TWAP oracle, seeds both pools and funds
// the vault, then writes deployments.json for the agent.
//
// Nonce note: nonces are managed EXPLICITLY in this script (one local
// counter, passed to every transaction). The public RPC's pending-nonce view
// proved racy when many transactions are sent back-to-back, so we never rely
// on it here.
//
// Usage:
//   cp .env.example .env        # then add HSK_OPERATOR_KEY (testnet only)
//   node scripts/deploy.js
// If no key is set, a fresh testnet-only wallet is generated and saved to .env
// — fund it from the HSK testnet faucet, then re-run this script.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');

const ART = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contracts', 'out', `${name}.sol`, `${name}.json`), 'utf8'));

const RPC = process.env.HSK_RPC_URL || 'https://testnet.hsk.xyz';
const CHAIN_ID = Number(process.env.HSK_CHAIN_ID || 133);
const EXPLORER = process.env.HSK_EXPLORER || 'https://testnet-explorer.hskchain.net';

// Pool seeding (mock tokens, no real value).
const POOL_HSK = ethers.parseUnits('10000', 18);
const POOL_STABLE = ethers.parseUnits('20000', 18);
const VAULT_FUND = ethers.parseUnits('5000', 18);

// Vault risk limits.
const LIMITS = {
  maxTradeSize: ethers.parseUnits('500', 18),
  dailyLossCap: ethers.parseUnits('50', 18),
  stopLossBps: 500, // 5%
  maxSlippageBps: 100, // 1%
};

async function main() {
  const envPath = path.join(__dirname, '..', '.env');
  let key = process.env.HSK_OPERATOR_KEY;
  if (!key) {
    const w = ethers.Wallet.createRandom();
    key = w.privateKey;
    fs.appendFileSync(envPath, `\nHSK_OPERATOR_KEY=${key}\n`);
    console.log('Generated a fresh testnet-only operator wallet and saved it to .env');
    console.log(`Address: ${w.address}`);
    console.log('Fund it from the HSK testnet faucet (0.1 HSK is enough), then re-run this script.');
    return;
  }
  const provider = new ethers.JsonRpcProvider(RPC, CHAIN_ID);
  const wallet = new ethers.Wallet(key, provider);
  console.log(`Deployer/operator: ${wallet.address}`);
  const balance = await provider.getBalance(wallet.address);
  console.log(`Balance: ${ethers.formatEther(balance)} HSK`);
  if (balance < ethers.parseEther('0.02')) {
    console.error('Balance too low to deploy. Fund this address from the HSK testnet faucet, then re-run.');
    console.error(`Address: ${wallet.address}`);
    process.exit(1);
  }

  // Explicit nonce counter — see the note at the top of this file.
  let nonce = await provider.getTransactionCount(wallet.address, 'latest');
  const nextNonce = () => nonce++;
  const send = async (promise) => {
    const tx = await promise;
    const receipt = await tx.wait();
    if (receipt.status !== 1n && receipt.status !== 1) throw new Error(`tx failed: ${receipt.hash}`);
    return receipt;
  };

  const deploy = async (name, ...args) => {
    const art = ART(name);
    const factory = new ethers.ContractFactory(art.abi, art.bytecode, wallet);
    const c = await factory.deploy(...args, { nonce: nextNonce() });
    await c.waitForDeployment();
    const addr = await c.getAddress();
    console.log(`  ${name}: ${addr}`);
    return c;
  };

  console.log('Deploying tokens…');
  const mHSK = await deploy('MockToken', 'Mock HSK', 'mHSK');
  const mUSDC = await deploy('MockToken', 'Mock USDC', 'mUSDC');
  const mUSDT = await deploy('MockToken', 'Mock USDT', 'mUSDT');

  console.log('Deploying pools + oracle + vault…');
  const poolA = await deploy('SentinelAMM', await mHSK.getAddress(), await mUSDC.getAddress());
  const poolB = await deploy('SentinelAMM', await mHSK.getAddress(), await mUSDT.getAddress());
  const oracle = await deploy('TwapOracle');
  const vault = await deploy(
    'SentinelVault',
    await mUSDC.getAddress(),
    await mHSK.getAddress(),
    await mUSDT.getAddress(),
    await poolA.getAddress(),
    await poolB.getAddress(),
    await oracle.getAddress(),
    wallet.address,
    LIMITS.maxTradeSize,
    LIMITS.dailyLossCap,
    LIMITS.stopLossBps,
    LIMITS.maxSlippageBps
  );

  console.log('Wiring oracle to pool A (tracks mHSK price)…');
  await send(poolA.setOracle(await oracle.getAddress(), await mHSK.getAddress(), { nonce: nextNonce() }));

  console.log('Minting + seeding pools (2.0 stable per mHSK)…');
  for (const [token, amount] of [[mHSK, POOL_HSK * 4n], [mUSDC, POOL_STABLE * 4n], [mUSDT, POOL_STABLE * 4n]]) {
    await send(token.mint(wallet.address, amount, { nonce: nextNonce() }));
  }
  const seed = async (pool, t0, a0, t1, a1) => {
    await send(t0.approve(await pool.getAddress(), a0, { nonce: nextNonce() }));
    await send(t1.approve(await pool.getAddress(), a1, { nonce: nextNonce() }));
    const token0 = await pool.token0();
    const [first, second] = token0.toLowerCase() === (await t0.getAddress()).toLowerCase() ? [a0, a1] : [a1, a0];
    await send(pool.addLiquidity(first, second, { nonce: nextNonce() }));
  };
  await seed(poolA, mHSK, POOL_HSK, mUSDC, POOL_STABLE);
  await seed(poolB, mHSK, POOL_HSK, mUSDT, POOL_STABLE);

  console.log('Funding vault (5,000 mUSDC + 5,000 mUSDT)…');
  for (const [token, amount] of [[mUSDC, VAULT_FUND], [mUSDT, VAULT_FUND]]) {
    await send(token.approve(await vault.getAddress(), amount, { nonce: nextNonce() }));
    await send(vault.fund(await token.getAddress(), amount, { nonce: nextNonce() }));
  }

  // Fund the wiggler (market-maker) wallet if one is configured, so it can
  // move prices on the fresh token contracts after a redeploy.
  if (process.env.HSK_WIGGLE_ADDRESS) {
    const w = process.env.HSK_WIGGLE_ADDRESS;
    const WIGGLE_FUND = ethers.parseUnits('20000', 18);
    for (const [name, token] of [['mHSK', mHSK], ['mUSDC', mUSDC], ['mUSDT', mUSDT]]) {
      await send(token.transfer(w, WIGGLE_FUND, { nonce: nextNonce() }));
    }
    console.log(`Funding wiggler ${w} (20,000 of each mock token)…`);
  }

  // Prime the TWAP oracle with a first observation so consult() works.
  await send(oracle.update(await poolA.priceOf(await mHSK.getAddress()), { nonce: nextNonce() }));

  const out = {
    network: { rpc: RPC, chainId: CHAIN_ID, explorer: EXPLORER },
    deployer: wallet.address,
    deployedAt: new Date().toISOString(),
    contracts: {
      poolA: await poolA.getAddress(),
      poolB: await poolB.getAddress(),
      oracle: await oracle.getAddress(),
      vault: await vault.getAddress(),
      tokens: {
        mHSK: await mHSK.getAddress(),
        mUSDC: await mUSDC.getAddress(),
        mUSDT: await mUSDT.getAddress(),
      },
    },
    limits: {
      maxTradeSize: '500 mUSDC',
      dailyLossCap: '50 mUSDC',
      stopLossBps: 500,
      maxSlippageBps: 100,
    },
  };
  const file = path.join(__dirname, '..', 'deployments.json');
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`\nDone. Deployments written to ${file}`);
  console.log(`Explorer: ${EXPLORER}/address/${await vault.getAddress()}`);
  console.log('Next: node scripts/wiggle.js (optional, moves prices) and HSK_OPERATOR_KEY=... node agent/src/index.js');
}

main().catch((e) => {
  console.error('Deploy failed:', e.shortMessage || e.message);
  process.exit(1);
});
