# HSK Sentinel — Research notes (2026-11-30)

## Competition (verified from the DoraHacks page)

- HSK Chain Horizon Hackathon · Seoul — https://dorahacks.io/hackathon/hskchainseoul/detail
- Track 1: AI Agent Trading. Prize 6,000 USDT (1st 3,000 / 2nd 2,000 / 3rd 1,000).
- Deadline Dec 3, 2026, 13:00 KST = 11:00 WIB. Demo Day Dec 5 (online presenting allowed), winners Dec 6, paid within 14 working days.
- Submission needs demo video + Git link. Winners deploy contracts on HSK mainnet to claim.
- No numeric rubric published — see docs/JUDGING.md.

## Network facts (verified live 2026-11-30 by RPC calls from this VM)

| Network | Chain ID | RPC (verified live) | Explorer |
|---------|----------|---------------------|----------|
| HSK Chain Testnet | 133 (0x85) | https://testnet.hsk.xyz — block 0x22b94fb at probe time | https://testnet-explorer.hskchain.net |
| HSK Chain Mainnet | 177 (0xb1) | https://mainnet.hsk.xyz — block 0x1d66f2c at probe time | https://hsk.blockscout.com |

- Native gas token: HSK (18 decimals). EVM-compatible, PoS/PoA.
- Official docs: https://docs.hskchain.net (BlockScout explorer, Safe deployments,
  "HSKChain Testnet Faucet" referenced but no direct URL found in docs text).
- IGNORE the old testnet: chain ID 230315 ("HashKey Chain Testnet (discard)",
  RPC https://testnet.hashkeychain/rpc) returned no response to probes — it is
  discarded. Use chain 133.
- Faucet: a competitor's writeup (dev.to, 2026-11-27) reports the HSK testnet
  faucet gave 0.1 HSK, enough to deploy contracts, seed a pool and fund a
  vault. Faucet URL to confirm at deploy time (candidates: testnet.hsk.xyz
  faucet page, thirdweb chain-133 faucet). If the faucet needs a browser
  step, that is a parent/browser task, not mine.
- chainid.network (chain registry) confirms the same RPC/explorer/chain IDs.

## HSKSwap — key finding

- HSKSwap is HSK Chain's in-ecosystem DEX (liquidity hub), but **no public
  contract addresses, router, or testnet deployment could be found** (web
  search 2026-11-30 returned no usable addresses).
- The track says "a decentralized exchange **such as** HSKSwap" — the
  requirement is a DEX on HSK Chain, not HSKSwap specifically.
- Design decision (same as the strongest public competitor): deploy our own
  constant-product AMM ("SentinelSwap") on HSK Chain testnet with the same
  mechanics, and design the agent's execution layer so it can route through
  HSKSwap's router if/when its addresses are published. This is stated
  openly in the README — not hidden.

## Competitor intelligence (public only — DO NOT copy their code)

- Horizon Trader (kazunft/slowwwkiss, dev.to 2026-11-27): Foundry AMM + TWAP
  oracle + vault, Node agent, statistical multi-factor model (not LLM), 13/13
  forge tests, 11/11 agent tests, one pool. No chat UI. — strongest rival.
- Blotter (TimiVerse, X): on-chain trade tickets enforcing max size, daily
  cap, slippage, stop-loss in-contract, live on testnet.
- Sentinel AI (vaultvult, Mumbai edition): security-first agent, already on
  HSK mainnet (0xb4FD99d390683DFA2eAE95EbcdDDAa6CF786edc7).
- DoraHacks Builds tab: 15 builds / 86 hackers (Nov 24).

## Build plan (see docs/JUDGING.md §5 for why)

- contracts/ (Foundry, Solidity, zero external deps, all code authored fresh):
  MockToken (mHSK, mUSDC, mUSDT), SentinelAMM (constant-product, 2 pools),
  TwapOracle (observation TWAP), SentinelVault (holds funds, enforces
  maxTradeSize / dailyLossCap / stopLoss / slippage on-chain).
- agent/ (Node.js + ethers v6): market monitor, multi-factor signal engine,
  risk module mirroring vault limits, executor (real testnet txs), chat
  server + conversational interface (positions, live PnL, adjust size /
  frequency / risk appetite / assets by chatting).
- web/: static dashboard (live prices, PnL curve, trade log, chat).
- scripts/: deploy.js (testnet), seed.js (fund pools), wiggle.js (moves pool
  prices so the demo has real signals — labelled simulation infra).
- Tests: forge tests (target ≥14) + agent unit tests (target ≥12).
- Demo: docs/DEMO-SCRIPT.md (2–3 min video script).

## Environment on this VM

- Node v24.22.1, npm 10.9.4, Python 3.12.3, git 2.43.0. Foundry NOT
  installed — install via foundryup before writing contracts.
- No GitHub push from here (no SSH/gh login) and no DoraHacks registration
  from here — parent handles both via browser.
