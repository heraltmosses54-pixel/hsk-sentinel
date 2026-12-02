# HSK Sentinel — an AI trading agent on HSK Chain

**Track 1 — AI Agent Trading, HSK Chain Horizon Hackathon (Seoul)**
· [DoraHacks detail page](https://dorahacks.io/hackathon/hskchainseoul/detail)

An autonomous trading agent that watches two on-chain pools for arbitrage and
momentum signals, trades with strict on-chain risk limits, and reports
positions and live PnL through a conversational chat dashboard.

## What it does

- **Monitors markets** — reads both pools (`mHSK/mUSDC` and `mHSK/mUSDT`) and
  a TWAP oracle every tick (default 15 s).
- **Analyses on-chain data** — multi-factor scoring: momentum vs TWAP,
  mean-reversion, cross-pool spread, volatility filter. Every decision is
  explained in plain language in the chat.
- **Identifies arbitrage in real time** — when the two pools diverge by
  ≥ 1.5%, the agent buys the cheap pool and sells the dear one in one atomic
  on-chain transaction.
- **Executes autonomously** — real transactions through `SentinelVault`.
- **Strict risk controls, enforced on-chain** — max trade size, daily loss
  cap, per-position stop-loss, slippage cap. The agent cannot exceed the
  limits even if its own logic misbehaves; the same limits are mirrored
  off-chain in the agent (defence in depth). A stop-loss can be triggered by
  anyone (`forceCloseIfStopped`, verified against the 5-minute TWAP, not
  agent-reported spot).
- **Conversational interface** — ask for positions, PnL, prices, trades, or
  an explanation; change position size, trade frequency, risk appetite and
  target assets by talking to the agent. The chat drives the real agent —
  it is not a script.
- **Live PnL dashboard** — pool prices, spread, TWAP, position, unrealised
  and realised PnL, arbitrage profit, a PnL chart, trade log and chat panel.

## Honest labelling

The "AI" is a multi-factor statistical model with plain-language
explanations — not an LLM pretending to decide. The README, the docs and the
chat say exactly that. There is no fake LLM.

## Architecture

```
contracts/                 Foundry 1.10.1, Solidity 0.8.24, zero deps (forge-std for tests only)
  src/MockToken.sol        Minimal ERC20 with mint (mHSK, mUSDC, mUSDT — testnet mocks)
  src/SentinelAMM.sol      Constant-product AMM (0.3% fee), pokes the TWAP oracle after each swap
  src/TwapOracle.sol       Time-weighted average price oracle (ring buffer, 1024 checkpoints)
  src/SentinelVault.sol    Holds funds; enforces risk limits on-chain; atomic cross-pool arbitrage
  test/Sentinel.t.sol      23/23 forge tests pass
agent/                     Node 24, ethers v6, no framework
  src/market.js            Live pool + TWAP + vault reads
  src/signals.js           Multi-factor scoring (-100..100), BUY/SELL/HOLD/ARBITRAGE + explain()
  src/risk.js              Off-chain mirror of the vault limits
  src/executor.js          Real transactions (explicit nonces — see below)
  src/chat.js              Keyword intents + settings control
  src/server.js            HTTP API + static dashboard (127.0.0.1:8787)
  src/index.js             Tick loop
  test/agent.test.js       25/25 tests pass
web/                       Vanilla JS dashboard (no deps): prices, PnL chart, trade log, chat
scripts/deploy.js          Deploy + seed both pools + fund vault (+ wiggler) on HSK testnet
scripts/wiggle.js          Market-maker: moves pool prices so the demo has real signals.
                           Labelled simulation infrastructure — it is not the agent.
docs/JUDGING.md            The judging criteria (no official rubric is published — the track
                           text is the de-facto rubric), competitor analysis, self-judge
docs/RESEARCH.md           Chain/RPC/explorer facts, verified live by RPC calls
docs/DEMO-SCRIPT.md        2–3 minute demo video script
```

## How HSKSwap fits

The track says "a decentralized exchange **such as** HSKSwap". No public
HSKSwap contract addresses, router, or testnet deployment could be found
(searched 2026-11-30), so — like the strongest public competitor — we deploy
our own constant-product AMM ("SentinelSwap") on HSK Chain testnet with the
same mechanics, and the agent's execution layer is designed to route through
HSKSwap's router if/when its addresses are published. This is stated openly,
not hidden.

## Quick start (local demo on anvil)

```bash
# 1. Contracts + tests
cd contracts && forge test            # 23/23 pass
# 2. Agent tests
cd ../agent && npm install && npm test   # 25/25 pass
# 3. Local chain + deploy
anvil --chain-id 133 --port 8545
cp .env.example .env   # anvil operator key (local only, no value)
node scripts/deploy.js
# 4. Market movement + agent
HSK_WIGGLE_KEY=<anvil account 1 key> node scripts/wiggle.js &
node agent/src/index.js
# 5. Dashboard: http://127.0.0.1:8787 — chat "positions", "pnl", "set risk low"
```

## Live on HSK testnet (deployed 2026-11-30)

Deployed to HSK Chain Testnet (chain 133) with `node scripts/deploy.js`.
Explorer: https://testnet-explorer.hskchain.net

| Contract | Address |
| --- | --- |
| mHSK | `0x8A45FdB6a39549546FAB82BAAA4ed82cedE157F9` |
| mUSDC | `0xD593466566F9668D5FaD70aEb2B21FF0345170F0` |
| mUSDT | `0x4b0A3c52b85A17D9C24a3755a74bE72F7FD37E2C` |
| SentinelAMM (pool A, mHSK/mUSDC) | `0x8014DcaE1Cf046cee838859549320FFFdBBc1B38` |
| SentinelAMM (pool B, mHSK/mUSDT) | `0x0610d429dadcdE35252a36AFB97241251a508375` |
| TwapOracle | `0x1b1ED7Fb9b538F7CDb0Ca6e41B8748Da6A56FD51` |
| SentinelVault | `0x62D7BeFfE6a47C1339F879Ad671D108EbBf792dE` |

Deployment transactions (operator `0xfa58acf56548466c7B15aD91614d53bE9CDBd980`,
blocks 36411901–36411922):

- mHSK `0xe0aa0ad9076e8f0f0373ba9b896e500ca86270915457dfb07f5f1b77a6653153`
- mUSDC `0x759d1325463337e2305e8607cb8c07c5335ca532ae292b12813a0893c69571f1`
- mUSDT `0x52b71e144f9aa305b587be9ee8bf09db8eceae1d05b793eb807d00ffb487279c`
- pool A `0x93de8164fbd87192c010be9502606fcf7117d54be7baed05db5563ae2f928515`
- pool B `0xd5ba2a922ef2ba0b6ea428879a78e97fb3ac3bd8ea7d4bac194236c8d7113cf7`
- oracle `0xa425124b89639187d782b947853556e5beca18e239a783b57a6d4efcb44c4469`
- vault `0xe909607d5664011978a9077efa9ae1423160974d87d47c52dc86028f39b60312`

Funding: the official HSK testnet faucet gave **0.1 HSK to each wallet**
(operator claim `0xbbe1fa5065d924228c451b7179b39dbaa3719e3ec54b606c4fcf7c10866ddb60`,
wiggler claim `0xe5353f46c781b240a3f38f5a9ef7a96d832e1e2b1399b524f0389fff7e6651f2`) —
no thirdweb claim and no consolidation was needed. Deploy cost ~0.0092 HSK
(operator balance after deploy ~0.091 HSK).

**Live evidence (first clean run after deploy, 2026-11-30 ~10:50 UTC):**

- Agent + wiggler running against the testnet contracts; dashboard live at
  http://127.0.0.1:8787 (HTTP 200, `/api/state` responding).
- TWAP oracle accumulating: 42 checkpoints, `consult(300)` $1.88,
  `consult(60)` tracking spot within ~$0.003.
- Agent executed **14 real arbitrage trades in 14 ticks** (both directions),
  all confirmed on-chain, e.g.
  `0x1c68c6d3ff24467d67b15c1ea4b3aae7174d995f4a34ef5e112450b70a4c25b8`,
  `0x7e40e96ae3bf3e7ba1cc83d645b6ce59fea44c919a519544999ffd9599b5b25f`
  (receipt: status 1, block 36412011, 232,531 gas, to vault),
  `0x7fa9cca8944e68bf0c48d935ba65f2426201cdedbef4804da540750c6a06cc32`.
- Vault `totalArbProfit` on-chain: **128.09** (mock stable units);
  unrealised PnL 0, realised day loss 0, no open position.
- One arbitrage **correctly reverted** on-chain during the first run (spread
  closed between quote and execution — the vault's minimum-profit check
  refused it instead of losing money), same as on anvil.
- Operator balance after ~30 agent + wiggler transactions: ~0.086 HSK;
  wiggler ~0.097 HSK — enough runway for the demo recording.

To (re)run against testnet:

```bash
cp .env.testnet .env        # fresh testnet-only wallets (generated 2026-11-30)
node scripts/deploy.js      # overwrites deployments.json with the testnet addresses
                            # (the anvil deployment is backed up in deployments-anvil.json;
                            # restore with: cp deployments-anvil.json deployments.json)
node scripts/wiggle.js &    # moves prices on testnet (uses HSK_WIGGLE_KEY)
node agent/src/index.js     # dashboard on :8787
```

Testnet RPC: `https://testnet.hsk.xyz` · Explorer:
`https://testnet-explorer.hskchain.net`

## Verified on anvil (2026-11-30)

- Full deploy + seed + vault funding, 0 errors.
- Agent + wiggler ran live: TWAP oracle accumulated 16 checkpoints and
  answered `consult(300)`; the agent executed **20 real on-chain trades**
  (19 arbitrage + 1 BUY→SELL cycle), **$72.22 total arbitrage profit**,
  $1.94 realised loss on the closed position.
- One arbitrage **correctly reverted** on-chain: the spread closed between
  quote and execution and the vault's minimum-profit check refused the
  trade instead of losing money.
- Chat verified: `positions`, `pnl`, `set risk low` all answer correctly.

## Lessons baked in (so the next person doesn't re-learn them)

- **Nonce race:** the public RPC's pending-nonce view is racy when
  transactions are sent back-to-back. Every script here uses one explicit
  local nonce counter, fetched once, incremented per tx. Do not revert to
  provider-managed nonces for rapid-fire scripts.
- **Gas-estimation trap:** `eth_estimateGas` finds the minimum gas for a
  *successful* swap — and a swap whose TWAP poke fails still "succeeds",
  so estimation never budgets for the poke (measured: 124,545 limit,
  124,022 used, poke starved). The AMM gives the poke an explicit 100k
  gas stipend, and all swap callers set explicit generous gas limits.
- **Oracle pruning:** the first TWAP design shifted the whole checkpoint
  array to prune it — O(n) gas that would eventually make `update()`
  uncallable. It is now a fixed 1024-slot ring buffer: every update costs
  one SSTORE, forever.
- **Long-only vault:** a SELL signal with no open position is a HOLD, not
  a trade — the agent must not spam SELL decisions it can never execute.
- **Stale dashboard state:** `agent/state.json` persists across runs and is
  loaded on start. After the anvil run it still held 59 anvil trades and 185
  PnL points, so the freshly deployed testnet dashboard showed anvil hashes
  in its trade log until the agent was stopped, `state.json` archived to
  `state-anvil.json`, and the agent restarted. Always reset `state.json`
  when switching networks, or the demo shows transactions that do not exist
  on the chain being demoed.

## Mainnet

Contracts deploy to mainnet as-is (chain-id switch only). Mainnet deployment
is a winner's step — it needs real HSK for gas, and is Heralt's call if we
win. Nothing here spends real funds.

## License

MIT. All code in this repo was freshly authored for this hackathon.
