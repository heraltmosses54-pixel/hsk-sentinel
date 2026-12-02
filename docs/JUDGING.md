# HSK Sentinel — Judging Rubric (the spec)

Source: HSK Chain Horizon Hackathon · Seoul, DoraHacks detail page
(https://dorahacks.io/hackathon/hskchainseoul/detail), read 2026-11-30.
Cross-checked: AINave + CompeteHub mirrors, Luma Demo Day page, Mumbai edition page.

## Honest headline

**The organisers publish NO numeric rubric and NO weights.** The Evaluation
section is one sentence: "Judges will review projects for a fair, comprehensive
evaluation." The Mumbai edition of the same series adds only that the panel is
5 judges (3 ecosystem partners, 2 HSK Chain). No judge names are published for
Seoul. So there is no official scorecard to optimise against — the spec below
is derived from the track text itself, which is the only place the organisers
say what a winning entry must do. Weights in §3 are MY inference (stated as
such), not official numbers.

## 1. Hard gates (fail = out)

- Original work, built/rebuilt during the hackathon (Nov 20 – Dec 3, 2026).
- Built on HSK Chain, Track 1 (AI Agent Trading).
- Demo video + Git link provided at submission.
- Winners must deploy smart contracts on HSK Chain MAINNET to claim a prize
  (deployment itself is a winner's step — the code must be mainnet-ready and
  the testnet deployment must prove it).
- Free to enter; solo entry allowed; outside Korea may present online.
- Deadline: Dec 3, 2026, 13:00 KST = 11:00 WIB. Late = rejected.

## 2. The track text IS the rubric (Track 1, verbatim requirements)

The agent must:
1. monitor markets
2. analyse on-chain data
3. identify signals
4. execute orders autonomously
5. spot arbitrage and spread opportunities in real time
6. aim for sustained profitability
7. apply strict risk controls and stop-loss rules
8. provide a conversational interface where users see positions and PnL in
   real time and can adjust position size, trade frequency, risk appetite
   and target assets

Plus the Demo Selection line: "Projects should demonstrate completeness,
technical maturity and innovation."

Plus: "Using the officially recommended products and frameworks earns bonus
points." (The page never names them for Track 1; the Mumbai edition's
resource list names HashFans, HSK Chain docs, Chainlink CCIP directory and
HSP. For Track 1 the honest reading is: build on HSK Chain with the
standard EVM stack, use the official docs/RPC/explorer, and say so.)

In-person Seoul pitchers get demo priority — we present online, so the
submission must win on the video + repo alone. The video carries extra
weight for us.

## 3. Self-judge scorecard (my weights, /100 — NOT official)

| # | Criterion | Wt | What scores |
|---|-----------|----|-------------|
| A | Track checklist coverage (the 8 items in §2) | 30 | Every item demonstrably working, not claimed |
| B | Completeness (end-to-end: contracts → agent → UI → video → docs) | 20 | Nothing stubbed; a stranger can run it |
| C | Technical maturity (tests, on-chain risk enforcement, real testnet deployment, real txs) | 25 | Forge + agent tests green; vault enforces limits on-chain; live testnet txs linked |
| D | Innovation / differentiation vs public entries | 15 | A real angle competitors lack (see §4) |
| E | Presentation (chat UX, live PnL dashboard, demo video clarity) | 10 | Judges understand it in 2 minutes |

## 4. Strongest visible competitors (public, Track 1)

1. **Horizon Trader** — kazunft / slowwwkiss (dev.to 2026-11-27,
   github.com/slowwwkiss/horizon-trader). Foundry AMM + TWAP oracle + vault
   with on-chain risk limits; Node agent; multi-factor statistical model,
   explicitly NOT an LLM; testnet-deployed; 13/13 forge tests, 11/11 agent
   tests; one pool (1000 mHSK / 2000 mUSDC). NO chat UI mentioned, NO
   cross-pool arbitrage (single pool can't arb). Strongest overall.
2. **Blotter** — TimiVerse (@TimiVerse, X ~2026-11-29). Every trade starts as
   an on-chain ticket with max size, daily cap, slippage and stop-loss
   enforced in the contract. Live on testnet. Strong on-chain risk angle,
   no mention of chat UI or PnL dashboard.
3. **Sentinel AI** — vaultvult (dev.to, Mumbai edition).
   Security-first agent, deployed on HSK MAINNET (0xb4FD99d390683DFA2eAE95EbcdDDAa6CF786edc7).
   From the Mumbai edition, so it may not be a Seoul entrant — but it sets
   the bar for "real on-chain". Angle: pre-trade security checks.
4. DoraHacks Builds tab showed 15 builds / 86 hackers (Nov 24 screenshot):
   BusanHackerHouse, AgentSubs, AgentSettle HSK, Leash, Glassbox, VaultChain
   — details not public from the listing.

## 5. How HSK Sentinel beats them (design decisions from this rubric)

- **Chat UI is the differentiator.** It is track item #8 and the one every
  public competitor appears to lack. A real conversational interface:
  positions + live PnL in chat, and the user can change position size,
  trade frequency, risk appetite and target assets by talking to the agent.
  If the chat is fake, this is worth 0 — it must actually drive the agent.
- **Real arbitrage, not claimed arbitrage.** TWO pools (mHSK/mUSDC and
  mHSK/mUSDT) so cross-pool price divergence is actually measurable.
  Horizon Trader has one pool and cannot do this.
- **On-chain risk enforcement, like Blotter.** The vault contract enforces
  max trade size, daily loss cap, per-position stop-loss and slippage cap —
  the agent cannot exceed limits even if its logic misbehaves. Mirrored
  off-chain in the agent's risk module (defence in depth).
- **Security pre-checks, like Sentinel AI.** Every trade is screened for
  price impact / slippage before execution; violations are refused and
  logged, not executed.
- **An actual AI layer, honestly labelled.** A multi-factor signal model
  (momentum, TWAP mean-reversion, cross-pool spread, volatility) whose
  reasoning is explained in plain language in the chat for every trade.
  The model is statistical + explainable; the README says exactly that and
  does not pretend an LLM is deciding when it is not. (An LLM adapter is
  a stretch goal only if a key is available; never fake it.)
- **Sustained profitability, shown not claimed.** Live testnet PnL curve in
  the dashboard + a backtest/simulation mode over seeded pool states, with
  the numbers visible. A market-wiggler script moves the pools so the demo
  has real signals (labelled as simulation infrastructure).
- **Tests to match the bar.** Horizon Trader: 13 forge + 11 agent tests.
  Sentinel must match or beat that count, all green.
- **Mainnet-ready.** Contracts deployable to mainnet as-is (chain id
  switch only); testnet deployment proves the full path. Mainnet
  deployment itself is a winner's step (needs real HSK for gas — Heralt's
  call if we win, never spent now).

## 6. Self-judge (to fill in before submission — honest scores only)

| Criterion | Score / weight | Evidence |
|-----------|---------------|----------|
| A Track checklist | 26 / 30 | All 8 track items demonstrably working on anvil: live pool reads, TWAP analysis, multi-factor signals, autonomous real txs, cross-pool arbitrage (19 arbs, both directions), on-chain risk limits + stop-loss, chat UI driving the agent. Loses 4: "sustained profitability" is shown over minutes on a wiggler-driven market ($72.22 arb profit), not over days of real market conditions. |
| B Completeness | 15 / 20 | Contracts → agent → UI → docs all real and runnable; README + demo script written; 23/23 + 25/25 tests green. Loses 5: no live testnet deployment yet and no recorded demo video — both are prepared, waiting on the faucet claim (see README testnet section). |
| C Technical maturity | 20 / 25 | Forge 23/23 (beats Horizon's 13), agent 25/25 (beats 11); vault enforces limits on-chain (verified: daily cap, stop-loss, slippage, min-profit revert); full E2E on anvil with real txs incl. a correctly-reverted arbitrage. Loses 5: all live txs are anvil so far, not HSK testnet. |
| D Innovation | 13 / 15 | Real differentiators vs every public competitor: a chat UI that actually drives the agent (none of them has one) + real two-pool arbitrage (Horizon Trader has one pool and cannot arb). Loses 2: the AMM/TWAP/vault core follows the same pattern as Horizon Trader — the novelty is in the UI and the arbitrage, not a new mechanism. |
| E Presentation | 7 / 10 | Dashboard works (prices, spread, TWAP, position, PnL, chart, trade log, chat, settings) and the chat answers correctly; demo script written. Loses 3: no video recorded yet; dashboard is functional vanilla JS, not polished. |
| TOTAL | 81 / 100 | |
| Weakest criterion + fix | B Completeness (15/20) and C Technical maturity (20/25) — both blocked on the same step: the live testnet deployment + demo video. Fix: claim the faucet (2 × 0.01 HSK), deploy to testnet, run agent + wiggler live, verify, record the video per docs/DEMO-SCRIPT.md. No code fix needed. | |

Rule: fix the weakest-scoring criterion before submitting. Do not submit
with any criterion below half marks if a fix is possible in the time left.
