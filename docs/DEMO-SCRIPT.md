# HSK Sentinel — demo video script (2–3 minutes)

Target: the DoraHacks submission video (required: demo video + Git link).
Record the screen at 1080p with the dashboard open and a terminal beside it.
Total: ~2:30. Speak plainly; show the screen, don't describe it.

## Setup before recording

1. Testnet deployed (`node scripts/deploy.js`), wiggler + agent running,
   dashboard at http://127.0.0.1:8787.
2. Let the agent run 3–5 minutes first so the PnL chart and trade log have
   real entries (arbitrage trades + at least one BUY/SELL).
3. Open the testnet explorer on the vault address in a second tab, ready to
   show a real transaction.

## Script

### 0:00–0:20 — The problem and the pitch (dashboard on screen)

> "This is HSK Sentinel, an autonomous trading agent for Track 1 of the HSK
> Chain Horizon Hackathon. It watches two pools on HSK Chain — mHSK against
> USDC and against USDT — finds arbitrage between them, and trades with
> strict risk limits enforced on-chain. Everything you see is live on the
> HSK testnet — real transactions, not a simulation of the agent."

[Point at the two pool prices and the spread line.]

### 0:20–0:55 — The chat is the interface (type in the chat panel)

Type: `positions`
> "I ask it in plain language. It tells me the open position and the entry
> price — straight from the vault contract."

Type: `pnl`
> "Live PnL: unrealised, realised loss today against the daily cap, total
> arbitrage profit, and the net. These numbers come from the chain."

Type: `set risk low`
> "And I can change its behaviour by talking to it — risk appetite, position
> size, trade frequency. The chat drives the real agent, and it can never
> raise the agent above the vault's on-chain limits."

### 0:55–1:35 — A real arbitrage, live (watch the trade log)

[Wait for a spread to open — the wiggler moves prices every ~10 seconds.
When an ARBITRAGE line appears in the trade log, click it / read the hash.]

> "There — the pools diverged by over one and a half percent, and the agent
> bought the cheap pool and sold the dear one in a single atomic transaction.
> The vault checks the profit on-chain before it lets the trade happen — if
> the spread closes mid-flight, the transaction reverts instead of losing
> money. We saw exactly that happen once in testing."

[Switch to the explorer tab, paste the trade hash.]

> "And here it is on the HSK testnet explorer — a real transaction, real
> gas, real contracts."

### 1:35–2:05 — Risk limits are on-chain, not a promise (terminal / code)

[Show `contracts/src/SentinelVault.sol` — the limits, briefly.]

> "The risk limits live in the vault contract: maximum trade size, a daily
> loss cap, a five-percent stop-loss, a slippage cap. The agent cannot exceed
> them even if its own logic misbehaves — and anyone can force-close a
> stopped-out position, verified against the five-minute TWAP, not against
> a price the agent reports."

[Show the TWAP line on the dashboard.]

> "The TWAP oracle is fed by the pools themselves after every swap, so a
> single-block price spike can't trigger a false stop."

### 2:05–2:30 — The honest AI + close

> "The decision model is multi-factor and statistical — momentum, TWAP
> mean-reversion, cross-pool spread, volatility — and it explains every
> decision in plain language. We don't pretend an LLM is deciding when it
> isn't. Two pools, real arbitrage, on-chain risk, a chat that actually
> drives the agent — that's HSK Sentinel. The code, the contracts and the
> tests are all in the repo linked below."

[End on the dashboard with the PnL chart visible.]

## Shot list (for the edit)

1. Dashboard wide (prices, spread, TWAP, PnL, chart, trade log, chat).
2. Chat close-up: `positions`, `pnl`, `set risk low`.
3. Trade log close-up as an ARBITRAGE lands.
4. Explorer: the arbitrage transaction hash.
5. `SentinelVault.sol` limits (brief, 5 seconds).
6. Closing wide on the dashboard.

## Notes

- Do NOT show any private key, `.env` file, or wallet seed on screen.
  The operator key is testnet-only, but it is never part of the video.
- If no arbitrage fires during the take, let it run longer — do not fake
  one. The wiggler guarantees spreads open within a minute or two.
- Keep the video under 3 minutes; judges watch many.
