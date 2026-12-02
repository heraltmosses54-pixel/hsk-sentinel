// HSK Sentinel — main agent loop.
// Every tick: read both pools + TWAP + vault -> score the market -> check the
// risk module (which mirrors the vault's on-chain limits) -> execute if
// allowed -> persist state. The dashboard + chat run on the same process.
//
// Run:  HSK_OPERATOR_KEY=0x... node src/index.js
//   (or put the key in ../.env — see .env.example; testnet only, never mainnet)
const { ethers } = require('ethers');
const config = require('./config');
const { Market } = require('./market');
const { scoreMarket, explain } = require('./signals');
const { checkTrade } = require('./risk');
const { Executor } = require('./executor');
const { State } = require('./state');
const { createServer } = require('./server');

async function main() {
  if (!config.privateKey) {
    console.error('Missing HSK_OPERATOR_KEY. Copy .env.example to .env and add a testnet operator key.');
    process.exit(1);
  }
  if (!config.contracts.vault) {
    console.error('No deployments found. Run `node scripts/deploy.js` first (see README).');
    process.exit(1);
  }

  const provider = new ethers.JsonRpcProvider(config.rpcUrl, config.chainId);
  const signer = new ethers.Wallet(config.privateKey, provider);
  const market = new Market(provider, config.contracts);
  const executor = new Executor(signer, config.contracts);
  const state = new State(config.stateFile, config.settings);

  console.log(`HSK Sentinel starting — operator ${signer.address}`);
  console.log(`Network: chain ${config.chainId} via ${config.rpcUrl}`);
  console.log(`Vault: ${config.contracts.vault}`);

  const server = createServer({
    config,
    state,
    onClosePosition: async () => {
      const r = await executor.sellAll();
      state.recordTrade({ kind: 'CLOSE', detail: 'position closed from chat', hash: r.hash });
      return r;
    },
  });
  server.listen(config.server.port, config.server.host, () => {
    console.log(`Dashboard: http://${config.server.host}:${config.server.port}`);
  });

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Main loop.
  for (;;) {
    try {
      state.ticks += 1;
      const snap = await market.snapshot();
      state.snap = snap;

      const decision = scoreMarket(snap, config.thresholds);
      state.lastDecision = decision;

      const sizeUsd =
        decision.action === 'ARBITRAGE' || decision.action === 'BUY'
          ? config.settings.positionSizeUsd
          : 0;
      const risk = checkTrade({
        action: decision.action,
        sizeUsd,
        snap,
        settings: config.settings,
        riskFractions: config.riskFractions,
      });

      console.log(
        `[tick ${state.ticks}] priceA $${snap.poolA.price.toFixed(4)} twap ${
          snap.twap === null ? 'n/a' : '$' + snap.twap.toFixed(4)
        } spread ${(snap.spread * 100).toFixed(2)}% -> ${decision.action} (${decision.score}) | risk: ${
          risk.allowed ? 'ALLOW' : 'BLOCK'
        }`
      );

      if (risk.allowed) {
        if (decision.action === 'BUY') {
          const r = await executor.buy(sizeUsd);
          state.recordTrade({ kind: 'BUY', detail: `$${sizeUsd} mUSDC -> mHSK`, hash: r.hash });
          console.log(`  BUY executed: ${r.hash}`);
        } else if (decision.action === 'SELL') {
          const r = await executor.sellAll();
          state.recordTrade({ kind: 'SELL', detail: 'position closed (take-profit / fade)', hash: r.hash });
          console.log(`  SELL executed: ${r.hash}`);
        } else if (decision.action === 'ARBITRAGE') {
          const buyPool = snap.spread > 0 ? 'A' : 'B';
          const sellPool = snap.spread > 0 ? 'B' : 'A';
          const r = await executor.arbitrage(buyPool, sellPool, sizeUsd, 50);
          state.recordTrade({
            kind: 'ARBITRAGE',
            detail: `buy ${buyPool} sell ${sellPool} $${sizeUsd}`,
            hash: r.hash,
          });
          console.log(`  ARBITRAGE executed (${buyPool}->${sellPool}): ${r.hash}`);
        }
      } else if (decision.action !== 'HOLD') {
        console.log(`  blocked: ${risk.reasons[0]}`);
      }

      // PnL history for the dashboard chart.
      const v = snap.vault;
      state.recordPnl(v.unrealisedPnl + v.totalArbProfit - v.realisedDayLoss);
      state.save();
    } catch (e) {
      console.error(`[tick ${state.ticks}] error: ${e.shortMessage || e.message}`);
    }
    await sleep(config.settings.tickSeconds * 1000);
  }
}

main().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
