// HSK Sentinel — on-chain executor.
// Sends real transactions to the vault on HSK Chain. Every call waits for a
// receipt and returns the outcome; failures are reported, never swallowed.
const { ethers } = require('ethers');

const VAULT_ABI = [
  'function executeTrade(address tokenIn, uint256 amountIn, uint256 minOut) returns (uint256)',
  'function executeArbitrage(address buyPool, address sellPool, uint256 amountIn, uint256 minProfitBps) returns (uint256)',
  'function closePosition(uint256 minOut) returns (uint256)',
  'function forceCloseIfStopped(uint256 minOut) returns (uint256)',
];

function toWad(x) {
  return ethers.parseUnits(String(x), 18);
}

class Executor {
  constructor(signer, contracts) {
    this.signer = signer;
    this.vault = new ethers.Contract(contracts.vault, VAULT_ABI, signer);
    this.contracts = contracts;
    this.tokens = contracts.tokens;
    // Explicit nonce counter — the public RPC's pending-nonce view proved
    // racy when transactions are sent back-to-back (see scripts/deploy.js).
    this._nonce = null;
  }

  async _nextNonce() {
    if (this._nonce === null) {
      this._nonce = await this.signer.provider.getTransactionCount(this.signer.address, 'latest');
    }
    return this._nonce++;
  }

  async _send(promiseFactory) {
    const tx = await promiseFactory(await this._nextNonce());
    return tx.wait();
  }

  async buy(amountUsd, slippageBps = 100) {
    const minOut = 0n; // vault enforces its own slippage cap on top of this
    const receipt = await this._send((nonce) =>
      this.vault.executeTrade(this.tokens.mUSDC, toWad(amountUsd), minOut, { nonce, gasLimit: 800000 })
    );
    return { hash: receipt.hash, block: receipt.blockNumber, status: receipt.status };
  }

  async sellAll() {
    const receipt = await this._send((nonce) => this.vault.closePosition(0n, { nonce, gasLimit: 800000 }));
    return { hash: receipt.hash, block: receipt.blockNumber, status: receipt.status };
  }

  // buyPool / sellPool are 'A' or 'B'. minProfitBps is the on-chain bar.
  async arbitrage(buyPool, sellPool, amountUsd, minProfitBps = 50) {
    const buy = buyPool === 'A' ? this.contracts.poolA : this.contracts.poolB;
    const sell = sellPool === 'A' ? this.contracts.poolA : this.contracts.poolB;
    const receipt = await this._send((nonce) =>
      this.vault.executeArbitrage(buy, sell, toWad(amountUsd), minProfitBps, { nonce, gasLimit: 1000000 })
    );
    return { hash: receipt.hash, block: receipt.blockNumber, status: receipt.status };
  }

  async forceCloseIfStopped() {
    const receipt = await this._send((nonce) => this.vault.forceCloseIfStopped(0n, { nonce, gasLimit: 800000 }));
    return { hash: receipt.hash, block: receipt.blockNumber, status: receipt.status };
  }
}

module.exports = { Executor, toWad };
