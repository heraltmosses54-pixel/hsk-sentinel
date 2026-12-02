// HSK Sentinel — off-chain risk module.
// Mirrors the vault's on-chain limits BEFORE a trade is submitted, so the
// agent never wastes gas on a transaction the vault would revert. The vault
// remains the final authority: even if this module is wrong, the contract
// enforces max size, daily loss cap, stop-loss and slippage on-chain.
//
// The agent's own operating size is a fraction of the vault cap, set by the
// user's risk appetite in the chat (low 25% / medium 50% / high 100%).
// The chat can never raise the agent above the vault's on-chain caps.

function checkTrade({ action, sizeUsd, snap, settings, riskFractions }) {
  const reasons = [];
  const v = snap.vault;
  const fraction = riskFractions[settings.riskAppetite] ?? 0.5;
  const operatingCap = v.maxTradeSize * fraction;

  if (settings.paused) {
    return { allowed: false, reasons: ['Agent is paused (set by chat). Resume to trade.'] };
  }
  if (action === 'HOLD') {
    return { allowed: false, reasons: ['Signal says HOLD — no trade proposed.'] };
  }
  if (action === 'ARBITRAGE') {
    if (sizeUsd > operatingCap) {
      return { allowed: false, reasons: [`Arb size $${sizeUsd} exceeds the ${settings.riskAppetite}-risk operating cap of $${operatingCap.toFixed(2)} (vault cap $${v.maxTradeSize}).`] };
    }
    return { allowed: true, reasons: [`Arb size $${sizeUsd} is within the operating cap $${operatingCap.toFixed(2)}.`] };
  }
  if (action === 'BUY') {
    if (sizeUsd > operatingCap) {
      return { allowed: false, reasons: [`Buy size $${sizeUsd} exceeds the ${settings.riskAppetite}-risk operating cap of $${operatingCap.toFixed(2)} (vault cap $${v.maxTradeSize}).`] };
    }
    if (v.stopTriggered) {
      return { allowed: false, reasons: ['Stop-loss is triggered — the vault will not let the agent add to this position.'] };
    }
    if (v.realisedDayLoss >= v.dailyLossCap) {
      return { allowed: false, reasons: [`Daily loss cap hit ($${v.realisedDayLoss.toFixed(2)} of $${v.dailyLossCap}) — no new buys today.`] };
    }
    reasons.push(`Buy $${sizeUsd} is within the operating cap $${operatingCap.toFixed(2)}.`);
    return { allowed: true, reasons };
  }
  if (action === 'SELL') {
    if (v.positionAsset <= 0) {
      return { allowed: false, reasons: ['Nothing to sell — no open position.'] };
    }
    // A sell that would realise a loss beyond the remaining daily cap is
    // blocked here; full closes bypass the cap on-chain (exits are sacred).
    const estProceeds = v.positionAsset * snap.poolA.price;
    const costBasis = v.positionAsset * v.entryPrice;
    const estLoss = Math.max(0, costBasis - estProceeds);
    if (estLoss > 0 && v.realisedDayLoss + estLoss > v.dailyLossCap) {
      return {
        allowed: false,
        reasons: [
          `This sell would realise ~$${estLoss.toFixed(2)} of loss; with $${v.realisedDayLoss.toFixed(2)} already lost today that breaks the $${v.dailyLossCap} daily cap.`,
          'A full close is still possible from the chat — exits are never blocked.',
        ],
      };
    }
    reasons.push(`Sell is within risk limits (est. proceeds $${estProceeds.toFixed(2)}).`);
    return { allowed: true, reasons };
  }
  return { allowed: false, reasons: [`Unknown action ${action}.`] };
}

module.exports = { checkTrade };
