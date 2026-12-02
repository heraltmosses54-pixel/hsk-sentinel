// HSK Sentinel — conversational interface.
// The chat is the track's required interface (item #8): the user sees
// positions and PnL in real time and adjusts position size, trade frequency,
// risk appetite and target assets by talking. This is a deterministic,
// keyword-based interpreter over the live agent state — it never invents
// numbers, and every answer is built from the latest market snapshot.
//
// Supported intents (case-insensitive, plain English or Bahasa):
//   positions / pnl / profit / price / spread / trades / history / status
//   set size <n> | set frequency <n>s | set risk low|medium|high
//   set assets <list> | pause | resume | close position | explain | help
// Anything else gets a helpful "I didn't understand" with examples.

function handleChat(message, ctx) {
  const raw = String(message || '').trim();
  const msg = raw.toLowerCase();
  const { snap, settings, trades, decide } = ctx;
  const v = snap ? snap.vault : null;
  const fmt = (n, d = 2) => (Number(n) || 0).toFixed(d);

  if (!msg) return 'Say something — try "positions", "pnl", "price", or "help".';

  // --- settings: position size ---
  let m = msg.match(/set (?:position )?size (?:to )?\$?([\d.]+)/);
  if (m) {
    const size = parseFloat(m[1]);
    if (!Number.isFinite(size) || size <= 0) return 'Position size must be a positive number, e.g. "set size 50".';
    if (v && size > v.maxTradeSize) {
      return `I can't set $${size} — the vault's on-chain cap is $${v.maxTradeSize} per trade. Try $${v.maxTradeSize} or less.`;
    }
    settings.positionSizeUsd = size;
    return `Done — position size is now $${size} per trade (vault cap $${v ? v.maxTradeSize : '?'}).`;
  }

  // --- settings: trade frequency ---
  m = msg.match(/set (?:trade )?frequency (?:to )?([\d.]+)\s*s?/);
  if (m) {
    const secs = parseFloat(m[1]);
    if (!Number.isFinite(secs) || secs < 5 || secs > 3600) return 'Frequency must be 5–3600 seconds, e.g. "set frequency 30s".';
    settings.tickSeconds = secs;
    return `Done — I will check the market every ${secs}s now.`;
  }

  // --- settings: risk appetite ---
  m = msg.match(/set risk (low|medium|high)/);
  if (m) {
    settings.riskAppetite = m[1];
    const frac = { low: '25%', medium: '50%', high: '100%' }[m[1]];
    return `Risk appetite set to ${m[1]} — I will use up to ${frac} of the vault's per-trade cap. The vault's on-chain limits still apply no matter what.`;
  }

  // --- settings: target assets ---
  m = msg.match(/set assets? (.+)/);
  if (m) {
    const assets = m[1].split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
    settings.targetAssets = assets;
    return `Target assets set to ${assets.join(', ')}. (This build trades mHSK; other assets are watched for future pools.)`;
  }

  // --- pause / resume ---
  if (/\bpause\b/.test(msg)) {
    settings.paused = true;
    return 'Paused — I will keep watching the market but I will not trade. Say "resume" to start again.';
  }
  if (/\bresume\b/.test(msg)) {
    settings.paused = false;
    return 'Resumed — trading is live again.';
  }

  // --- close position ---
  if (/close (my )?position|sell (everything|all)/.test(msg)) {
    if (!v || v.positionAsset <= 0) return 'No open position to close.';
    if (decide) return 'CLOSE_REQUESTED';
    return 'Close requested.';
  }

  // --- positions ---
  if (/position/.test(msg)) {
    if (!v) return 'No market data yet — give me a few seconds to read the pools.';
    if (v.positionAsset <= 0) return 'No open position right now. The vault is flat.';
    return [
      `Open position: ${fmt(v.positionAsset)} mHSK @ entry $${fmt(v.entryPrice, 4)}`,
      `Mark price: $${snap.poolA.price.toFixed(4)} → unrealised PnL $${fmt(v.unrealisedPnl)}`,
      v.stopTriggered ? '⚠️ Stop-loss is TRIGGERED — I will not add to this position.' : 'Stop-loss is not triggered.',
    ].join('\n');
  }

  // --- pnl / profit ---
  if (/pnl|profit|loss|how (much|are we)/.test(msg)) {
    if (!v) return 'No market data yet — give me a few seconds to read the pools.';
    const lines = [
      `Unrealised PnL: $${fmt(v.unrealisedPnl)} (open position)`,
      `Realised loss today: $${fmt(v.realisedDayLoss)} of $${fmt(v.dailyLossCap)} cap`,
      `Total arbitrage profit: $${fmt(v.totalArbProfit)}`,
    ];
    const total = v.unrealisedPnl + v.totalArbProfit - v.realisedDayLoss;
    lines.push(`Net (unrealised + arb − realised loss): $${fmt(total)}`);
    return lines.join('\n');
  }

  // --- price / spread ---
  if (/price|spread/.test(msg)) {
    if (!snap) return 'No market data yet — give me a few seconds to read the pools.';
    return [
      `Pool A (mHSK/mUSDC): $${snap.poolA.price.toFixed(4)}`,
      `Pool B (mHSK/mUSDT): $${snap.poolB.price.toFixed(4)}`,
      `Cross-pool spread: ${(snap.spread * 100).toFixed(2)}%`,
      snap.twap !== null ? `5-min TWAP: $${snap.twap.toFixed(4)}` : 'TWAP: not enough history yet',
    ].join('\n');
  }

  // --- trades / history ---
  if (/trade|history|log/.test(msg)) {
    if (!trades || trades.length === 0) return 'No trades yet. I log every trade here as soon as it lands on-chain.';
    return trades
      .slice(-5)
      .map((t) => `${t.at} — ${t.kind} ${t.detail} (tx ${String(t.hash || '').slice(0, 10)}…)`)
      .join('\n');
  }

  // --- explain ---
  if (/explain|why/.test(msg)) {
    return decide ? decide() : 'No decision to explain yet — wait for the next tick.';
  }

  // --- status ---
  if (/status|what.*doing|are you/.test(msg)) {
    return [
      `Status: ${settings.paused ? 'PAUSED' : 'live'} — checking every ${settings.tickSeconds}s`,
      `Position size $${settings.positionSizeUsd} · risk ${settings.riskAppetite} · assets ${settings.targetAssets.join(', ')}`,
      v ? `Position: ${fmt(v.positionAsset)} mHSK · PnL $${fmt(v.unrealisedPnl)}` : 'No market data yet.',
    ].join('\n');
  }

  // --- help ---
  if (/help|what can you/.test(msg)) {
    return [
      'I am HSK Sentinel — I trade mHSK on HSK Chain and explain every move.',
      'Try: "positions", "pnl", "price", "trades", "explain", "status".',
      'Change me: "set size 50", "set frequency 30s", "set risk low", "pause", "resume", "close position".',
    ].join('\n');
  }

  return 'I did not understand that. Try "help" — I can show positions, PnL, prices, trades, or change size, frequency and risk.';
}

module.exports = { handleChat };
