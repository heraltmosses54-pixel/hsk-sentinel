// HSK Sentinel — market monitor.
// Reads both SentinelAMM pools and the TWAP oracle, and turns raw reserves
// into the prices the signal engine consumes. All on-chain reads; no CEX data.
const { ethers } = require('ethers');

const AMM_ABI = [
  'function getReserves() view returns (uint256,uint256)',
  'function priceOf(address token) view returns (uint256)',
  'function quote(address tokenIn, uint256 amountIn) view returns (uint256)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
];
const ORACLE_ABI = ['function consult(uint256 windowSeconds) view returns (uint256)'];
const VAULT_ABI = [
  'function markPrice() view returns (uint256)',
  'function positionAsset() view returns (uint256)',
  'function positionEntryPrice() view returns (uint256)',
  'function unrealisedPnl() view returns (int256)',
  'function realisedDayLoss() view returns (uint256)',
  'function dailyLossCap() view returns (uint256)',
  'function maxTradeSize() view returns (uint256)',
  'function stopLossBps() view returns (uint256)',
  'function isStopTriggered() view returns (bool)',
  'function totalArbProfit() view returns (uint256)',
];

const WAD = 10n ** 18n;

function fromWad(x) {
  return Number(x) / 1e18;
}

class Market {
  constructor(provider, contracts) {
    this.provider = provider;
    this.poolA = new ethers.Contract(contracts.poolA, AMM_ABI, provider);
    this.poolB = new ethers.Contract(contracts.poolB, AMM_ABI, provider);
    this.oracle = new ethers.Contract(contracts.oracle, ORACLE_ABI, provider);
    this.vault = new ethers.Contract(contracts.vault, VAULT_ABI, provider);
    this.tokens = contracts.tokens; // { mHSK, mUSDC, mUSDT }
  }

  // One snapshot of everything the agent needs for a tick.
  async snapshot() {
    const [rA, rB, twap, vault] = await Promise.all([
      this.poolReserves(this.poolA),
      this.poolReserves(this.poolB),
      this.twap(300).catch(() => null), // oracle needs history; null until it has it
      this.vaultState(),
    ]);
    const priceA = this.priceFromReserves(rA, this.tokens.mHSK);
    const priceB = this.priceFromReserves(rB, this.tokens.mHSK);
    const spread = priceA > 0 ? (priceB - priceA) / priceA : 0; // B vs A, fraction
    return {
      at: new Date().toISOString(),
      poolA: { ...rA, price: priceA },
      poolB: { ...rB, price: priceB },
      twap: twap === null ? null : twap,
      spread,
      vault,
    };
  }

  async poolReserves(pool) {
    const [reserve0, reserve1] = await pool.getReserves();
    const [t0, t1] = await Promise.all([pool.token0(), pool.token1()]);
    return { token0: t0, token1: t1, reserve0: fromWad(reserve0), reserve1: fromWad(reserve1) };
  }

  // Price of mHSK in stable units from a pool's reserves (order-agnostic).
  priceFromReserves(reserves, mHSK) {
    const mHSKLower = mHSK.toLowerCase();
    if (reserves.token0.toLowerCase() === mHSKLower) {
      return reserves.reserve0 > 0 ? reserves.reserve1 / reserves.reserve0 : 0;
    }
    return reserves.reserve1 > 0 ? reserves.reserve0 / reserves.reserve1 : 0;
  }

  async twap(windowSeconds) {
    const v = await this.oracle.consult(windowSeconds);
    return fromWad(v);
  }

  async vaultState() {
    const [positionAsset, entryPrice, pnl, dayLoss, cap, maxTrade, stopBps, stopped, arbProfit] =
      await Promise.all([
        this.vault.positionAsset(),
        this.vault.positionEntryPrice(),
        this.vault.unrealisedPnl(),
        this.vault.realisedDayLoss(),
        this.vault.dailyLossCap(),
        this.vault.maxTradeSize(),
        this.vault.stopLossBps(),
        this.vault.isStopTriggered(),
        this.vault.totalArbProfit(),
      ]);
    return {
      positionAsset: fromWad(positionAsset),
      entryPrice: fromWad(entryPrice),
      unrealisedPnl: Number(pnl) / 1e18,
      realisedDayLoss: fromWad(dayLoss),
      dailyLossCap: fromWad(cap),
      maxTradeSize: fromWad(maxTrade),
      stopLossBps: Number(stopBps),
      stopTriggered: stopped,
      totalArbProfit: fromWad(arbProfit),
    };
  }
}

module.exports = { Market, fromWad, WAD };
