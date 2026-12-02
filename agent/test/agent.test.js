// Agent unit tests — signals, risk, chat. Pure functions, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const { scoreMarket, explain } = require('../src/signals');
const { checkTrade } = require('../src/risk');
const { handleChat } = require('../src/chat');

const T = {
  arbMinSpread: 0.015,
  momentumBuy: 0.01,
  momentumSell: 0.04,
  meanRevertSell: -0.02,
  minEdge: 0.003,
};
const RISK = { low: 0.25, medium: 0.5, high: 1.0 };

function snap(over = {}) {
  const { vault: vOver, poolA: aOver, poolB: bOver, ...rest } = over;
  return {
    poolA: { price: 2.0, ...(aOver || {}) },
    poolB: { price: 2.0, ...(bOver || {}) },
    twap: 2.0,
    spread: 0,
    vault: {
      positionAsset: 0,
      entryPrice: 0,
      unrealisedPnl: 0,
      realisedDayLoss: 0,
      dailyLossCap: 50,
      maxTradeSize: 500,
      stopLossBps: 500,
      stopTriggered: false,
      totalArbProfit: 0,
      ...(vOver || {}),
    },
    ...rest,
  };
}
function settings(over = {}) {
  return { positionSizeUsd: 50, tickSeconds: 15, riskAppetite: 'medium', targetAssets: ['mHSK'], paused: false, ...over };
}

// ---- signals ----

test('signals: HOLD on a flat market', () => {
  const d = scoreMarket(snap(), T);
  assert.equal(d.action, 'HOLD');
});

test('signals: BUY on momentum above TWAP', () => {
  const d = scoreMarket(snap({ poolA: { price: 2.04 } }), T); // +2% vs TWAP
  assert.equal(d.action, 'BUY');
  assert.ok(d.reasons.length > 0);
});

test('signals: SELL when spot is far above TWAP (overextended)', () => {
  // Vault is long-only: SELL needs an open position to close.
  const d = scoreMarket(snap({ poolA: { price: 2.1 }, vault: { positionAsset: 25, entryPrice: 2.0 } }), T); // +5% vs TWAP
  assert.equal(d.action, 'SELL');
});

test('signals: HOLD (not SELL) when flat and spot is above TWAP', () => {
  const d = scoreMarket(snap({ poolA: { price: 2.1 } }), T); // +5% vs TWAP, no position
  assert.equal(d.action, 'HOLD');
  assert.ok(d.reasons.join(' ').includes('shorting is not supported'));
});

test('signals: SELL on a downtrend below TWAP', () => {
  const d = scoreMarket(snap({ poolA: { price: 1.94 }, vault: { positionAsset: 25, entryPrice: 2.0 } }), T); // -3% vs TWAP
  assert.equal(d.action, 'SELL');
});

test('signals: ARBITRAGE when pool B is dearer', () => {
  const d = scoreMarket(snap({ poolB: { price: 2.05 }, spread: 0.025 }), T);
  assert.equal(d.action, 'ARBITRAGE');
  assert.ok(d.reasons.join(' ').includes('buy A, sell B'));
});

test('signals: ARBITRAGE in the reverse direction', () => {
  const d = scoreMarket(snap({ poolB: { price: 1.95 }, spread: -0.025 }), T);
  assert.equal(d.action, 'ARBITRAGE');
});

test('signals: HOLD with no price data', () => {
  const d = scoreMarket(snap({ poolA: { price: 0 } }), T);
  assert.equal(d.action, 'HOLD');
});

test('signals: explain() names the action and a reason', () => {
  const d = scoreMarket(snap({ poolA: { price: 2.04 } }), T);
  const text = explain(d, snap({ poolA: { price: 2.04 } }));
  assert.match(text, /BUY/);
  assert.match(text, /TWAP/);
});

// ---- risk ----

test('risk: blocks everything when paused', () => {
  const r = checkTrade({ action: 'BUY', sizeUsd: 50, snap: snap(), settings: settings({ paused: true }), riskFractions: RISK });
  assert.equal(r.allowed, false);
});

test('risk: blocks a BUY above the operating cap', () => {
  // medium risk = 50% of the 500 vault cap = 250.
  const r = checkTrade({ action: 'BUY', sizeUsd: 300, snap: snap(), settings: settings(), riskFractions: RISK });
  assert.equal(r.allowed, false);
});

test('risk: blocks a BUY when the stop-loss is triggered', () => {
  const r = checkTrade({ action: 'BUY', sizeUsd: 50, snap: snap({ vault: { stopTriggered: true } }), settings: settings(), riskFractions: RISK });
  assert.equal(r.allowed, false);
});

test('risk: blocks a BUY when the daily loss cap is hit', () => {
  const r = checkTrade({ action: 'BUY', sizeUsd: 50, snap: snap({ vault: { realisedDayLoss: 50 } }), settings: settings(), riskFractions: RISK });
  assert.equal(r.allowed, false);
});

test('risk: allows a BUY inside all limits', () => {
  const r = checkTrade({ action: 'BUY', sizeUsd: 50, snap: snap(), settings: settings(), riskFractions: RISK });
  assert.equal(r.allowed, true);
});

test('risk: blocks a SELL with no open position', () => {
  const r = checkTrade({ action: 'SELL', sizeUsd: 0, snap: snap(), settings: settings(), riskFractions: RISK });
  assert.equal(r.allowed, false);
});

test('risk: blocks a SELL that would breach the daily loss cap', () => {
  const s = snap({
    poolA: { price: 1.0 },
    vault: { positionAsset: 50, entryPrice: 2.0, realisedDayLoss: 40 },
  });
  const r = checkTrade({ action: 'SELL', sizeUsd: 0, snap: s, settings: settings(), riskFractions: RISK });
  assert.equal(r.allowed, false);
});

test('risk: allows an ARBITRAGE inside the cap', () => {
  const r = checkTrade({ action: 'ARBITRAGE', sizeUsd: 50, snap: snap(), settings: settings(), riskFractions: RISK });
  assert.equal(r.allowed, true);
});

// ---- chat ----

function ctx(over = {}) {
  return {
    snap: snap(over.snap || {}),
    settings: settings(over.settings || {}),
    trades: over.trades || [],
    decide: over.decide,
  };
}

test('chat: positions with no open position', () => {
  assert.match(handleChat('positions', ctx()), /No open position/);
});

test('chat: pnl shows all three numbers', () => {
  const reply = handleChat('pnl', ctx({ snap: { vault: { totalArbProfit: 12.5 } } }));
  assert.match(reply, /Unrealised PnL/);
  assert.match(reply, /arbitrage profit/i);
});

test('chat: set size works and persists', () => {
  const c = ctx();
  const reply = handleChat('set size 75', c);
  assert.match(reply, /75/);
  assert.equal(c.settings.positionSizeUsd, 75);
});

test('chat: set size above the vault cap is refused', () => {
  assert.match(handleChat('set size 900', ctx()), /on-chain cap/);
});

test('chat: set risk low works', () => {
  const c = ctx();
  assert.match(handleChat('set risk low', c), /low/);
  assert.equal(c.settings.riskAppetite, 'low');
});

test('chat: pause and resume toggle', () => {
  const c = ctx();
  handleChat('pause', c);
  assert.equal(c.settings.paused, true);
  handleChat('resume', c);
  assert.equal(c.settings.paused, false);
});

test('chat: help lists commands', () => {
  assert.match(handleChat('help', ctx()), /positions/);
});

test('chat: unknown input gets a helpful fallback', () => {
  assert.match(handleChat('blorp', ctx()), /did not understand/);
});
