// HSK Sentinel — multi-factor signal engine (pure functions, no I/O).
//
// The "AI" in this agent is a statistical, explainable scoring model: it
// combines four market factors into one score and explains every decision in
// plain language. The README says exactly this — no LLM is pretended.
// (An LLM adapter can replace `explain()` later; the score itself stays
// deterministic and testable.)
//
// Factors:
//  1. Momentum — spot vs 5-min TWAP. Above TWAP = uptrend.
//  2. Mean reversion — a spot far above TWAP is read as overextended (sell).
//  3. Cross-pool arbitrage — pool B dearer than pool A by more than fees.
//  4. Volatility filter — tiny moves are noise; the agent holds.

function scoreMarket(snap, thresholds) {
  const reasons = [];
  const priceA = snap.poolA.price;
  const twap = snap.twap;
  const spread = snap.spread;

  if (!priceA || priceA <= 0) {
    return { action: 'HOLD', score: 0, size: 0, reasons: ['No price data yet — waiting for the pools.'] };
  }

  let score = 0; // -100 (strong sell) .. +100 (strong buy)

  // 1. Arbitrage dominates: a real cross-pool spread is the highest-value signal.
  if (Math.abs(spread) >= thresholds.arbMinSpread) {
    const dir = spread > 0 ? 'buy A, sell B' : 'buy B, sell A';
    return {
      action: 'ARBITRAGE',
      score: spread > 0 ? 100 : -100,
      size: 1,
      reasons: [
        `Cross-pool spread is ${(spread * 100).toFixed(2)}% (${dir}) — above the ${(thresholds.arbMinSpread * 100).toFixed(1)}% bar after fees.`,
        `Pool A mHSK is $${priceA.toFixed(4)}; pool B is $${snap.poolB.price.toFixed(4)}.`,
      ],
    };
  }

  // 2. Momentum vs TWAP (only when a TWAP exists).
  if (twap !== null && twap > 0) {
    const mom = (priceA - twap) / twap;
    if (mom >= thresholds.momentumSell) {
      score -= 60;
      reasons.push(`Spot $${priceA.toFixed(4)} is ${(mom * 100).toFixed(1)}% above the 5-min TWAP $${twap.toFixed(4)} — overextended, taking profit.`);
    } else if (mom >= thresholds.momentumBuy) {
      score += 45;
      reasons.push(`Spot $${priceA.toFixed(4)} is ${(mom * 100).toFixed(1)}% above the 5-min TWAP $${twap.toFixed(4)} — uptrend forming.`);
    } else if (mom <= thresholds.meanRevertSell) {
      score -= 40;
      reasons.push(`Spot $${priceA.toFixed(4)} is ${(mom * 100).toFixed(1)}% below the 5-min TWAP $${twap.toFixed(4)} — downtrend, no buy.`);
    } else if (Math.abs(mom) < thresholds.minEdge) {
      reasons.push(`Spot is within ${(thresholds.minEdge * 100).toFixed(1)}% of TWAP — noise, no edge.`);
    }
  } else {
    reasons.push('TWAP has no history yet — trading on spot momentum only.');
  }

  // 3. Spread is small but non-zero: a mild tilt, not an arb.
  if (Math.abs(spread) >= thresholds.minEdge && Math.abs(spread) < thresholds.arbMinSpread) {
    score += spread > 0 ? 10 : -10;
    reasons.push(`Small cross-pool spread ${(spread * 100).toFixed(2)}% — a mild tilt, not an arbitrage.`);
  }

  // 4. Decide. The vault is long-only (no shorting): a SELL signal with no
  //    open position is a HOLD, not a trade — the agent must not spam SELL
  //    decisions it can never execute.
  let action = 'HOLD';
  let size = 0;
  if (score >= 40) {
    action = 'BUY';
    size = 1;
  } else if (score <= -40) {
    if (snap.vault.positionAsset > 0) {
      action = 'SELL';
      size = 1;
    } else {
      reasons.push('Price is above TWAP, but the vault is flat and shorting is not supported — holding.');
    }
  }
  if (action === 'HOLD') {
    reasons.push(`Score ${score} is inside the ±40 trade band — holding.`);
  }
  return { action, score, size, reasons };
}

// Plain-language explanation of a decision, used by the chat UI.
function explain(decision, snap) {
  const lines = [`Score ${decision.score} → ${decision.action}.`];
  for (const r of decision.reasons) lines.push(`• ${r}`);
  if (snap && snap.vault) {
    lines.push(
      `Position: ${snap.vault.positionAsset.toFixed(2)} mHSK @ $${snap.vault.entryPrice.toFixed(4)} (unrealised PnL $${snap.vault.unrealisedPnl.toFixed(2)}).`
    );
  }
  return lines.join('\n');
}

module.exports = { scoreMarket, explain };
