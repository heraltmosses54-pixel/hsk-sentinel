// HSK Sentinel — state store. Keeps the agent's memory (trades, PnL history,
// settings, last decision) in memory and persists it to state.json so a
// restart does not lose the trade log or the user's chat settings.
const fs = require('fs');

class State {
  constructor(file, settings) {
    this.file = file;
    this.settings = settings;
    this.snap = null;
    this.trades = [];
    this.pnlHistory = []; // { at, value } — net PnL over time for the chart
    this.lastDecision = null;
    this.startedAt = new Date().toISOString();
    this.ticks = 0;
    this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.file)) return;
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.trades = d.trades || [];
      this.pnlHistory = d.pnlHistory || [];
      Object.assign(this.settings, d.settings || {});
    } catch {
      // Corrupt state file: start fresh rather than crash.
    }
  }

  save() {
    try {
      fs.writeFileSync(
        this.file,
        JSON.stringify(
          { settings: this.settings, trades: this.trades, pnlHistory: this.pnlHistory.slice(-500) },
          null,
          2
        )
      );
    } catch {
      // Disk errors must not kill the trading loop.
    }
  }

  recordTrade(trade) {
    this.trades.push({ at: new Date().toISOString(), ...trade });
    if (this.trades.length > 500) this.trades = this.trades.slice(-500);
    this.save();
  }

  recordPnl(value) {
    this.pnlHistory.push({ at: new Date().toISOString(), value });
    if (this.pnlHistory.length > 500) this.pnlHistory = this.pnlHistory.slice(-500);
  }

  toPublic() {
    return {
      startedAt: this.startedAt,
      ticks: this.ticks,
      settings: this.settings,
      snap: this.snap,
      lastDecision: this.lastDecision,
      trades: this.trades.slice(-20),
      pnlHistory: this.pnlHistory.slice(-120),
    };
  }
}

module.exports = { State };
