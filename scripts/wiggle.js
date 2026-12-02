// HSK Sentinel — market wiggler (SIMULATION infrastructure, labelled honestly).
// A testnet has no organic flow, so without this the pools never move and the
// agent would never see a signal. This script performs small random swaps on
// both pools from a separate wallet, creating the real price moves the agent
// trades on. Every swap is a genuine on-chain transaction; the wiggler is
// NOT the agent and its trades are not counted as agent PnL.
//
// Usage: node scripts/wiggle.js [seconds]   (default: run until Ctrl-C)
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { ethers } = require('ethers');
const fs = require('fs');
const path = require('path');

const DEP = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'deployments.json'), 'utf8'));
const AMM_ABI = [
  'function swap(address tokenIn, uint256 amountIn, uint256 minOut, address to) returns (uint256)',
  'function priceOf(address token) view returns (uint256)',
];
const TOKEN_ABI = ['function approve(address spender, uint256 amount) returns (bool)'];

async function main() {
  const provider = new ethers.JsonRpcProvider(DEP.network.rpc, DEP.network.chainId);
  // The wiggler MUST use a different wallet from the agent: both send
  // transactions, and two processes sharing one key will collide on nonces.
  const key = process.env.HSK_WIGGLE_KEY || process.env.HSK_OPERATOR_KEY;
  if (!key) {
    console.error('Set HSK_WIGGLE_KEY in .env (a funded wallet holding mock tokens).');
    process.exit(1);
  }
  if (!process.env.HSK_WIGGLE_KEY) {
    console.warn('WARNING: no HSK_WIGGLE_KEY — falling back to the operator key. Do not run the agent at the same time or nonces will collide.');
  }
  const wallet = new ethers.Wallet(key, provider);
  const poolA = new ethers.Contract(DEP.contracts.poolA, AMM_ABI, wallet);
  const poolB = new ethers.Contract(DEP.contracts.poolB, AMM_ABI, wallet);
  const { mHSK, mUSDC, mUSDT } = DEP.contracts.tokens;
  console.log(`Wiggler running as ${wallet.address} — small random swaps on both pools. Ctrl-C to stop.`);
  // Explicit nonce counter — the RPC's pending-nonce view is racy when
  // transactions are sent back-to-back (see scripts/deploy.js).
  let nonce = await provider.getTransactionCount(wallet.address, 'latest');
  const nextNonce = () => nonce++;
  for (const [t, pool] of [[mHSK, poolA], [mUSDC, poolA], [mHSK, poolB], [mUSDT, poolB]]) {
    const token = new ethers.Contract(t, TOKEN_ABI, wallet);
    await (await token.approve(await pool.getAddress(), ethers.MaxUint256, { nonce: nextNonce() })).wait();
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let i = 0;
  for (;;) {
    i += 1;
    try {
      const pool = Math.random() < 0.5 ? poolA : poolB;
      const isA = pool === poolA;
      const buyHSK = Math.random() < 0.5; // random direction: sometimes buy mHSK, sometimes sell
      // Sizes chosen so prices actually move: 50–300 per swap on 10,000/20,000
      // pools moves the price ~0.5–3%, and ~1 in 7 swaps is a big 500–1000
      // move that opens a real cross-pool spread for the agent to arbitrage.
      const big = Math.random() < 0.15;
      const amount = ethers.parseUnits(
        big ? (500 + Math.random() * 500).toFixed(2) : (50 + Math.random() * 250).toFixed(2),
        18
      );
      const tokenIn = buyHSK ? (isA ? mUSDC : mUSDT) : mHSK;
      // Explicit gas limit: estimation under-funds the TWAP poke (a failed
      // poke still "succeeds", so the estimator never budgets for it).
      const tx = await pool.swap(tokenIn, amount, 0n, wallet.address, { nonce: nextNonce(), gasLimit: 500000 });
      const receipt = await tx.wait();
      const price = await pool.priceOf(mHSK);
      console.log(
        `[${i}] ${isA ? 'A' : 'B'} ${buyHSK ? 'buy' : 'sell'} mHSK ${ethers.formatEther(amount)} -> price $${(Number(price) / 1e18).toFixed(4)} (tx ${receipt.hash.slice(0, 12)}…)`
      );
    } catch (e) {
      console.log(`[${i}] wiggle failed (ignored): ${e.shortMessage || e.message}`);
    }
    await sleep(8000 + Math.random() * 12000);
  }
}

main().catch((e) => {
  console.error('Wiggler fatal:', e);
  process.exit(1);
});
