async function fetchState() {
  const r = await fetch('/api/state');
  return r.json();
}

function fmt(n, d = 2) {
  return (Number(n) || 0).toFixed(d);
}

function drawChart(history) {
  const c = document.getElementById('chart');
  const ctx = c.getContext('2d');
  const W = c.width, H = c.height;
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = '#e5e7eb';
  ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
  if (!history || history.length < 2) {
    ctx.fillStyle = '#6b7280';
    ctx.font = '14px sans-serif';
    ctx.fillText('PnL history will appear as the agent trades.', 16, H / 2);
    return;
  }
  const vals = history.map((p) => p.value);
  let min = Math.min(...vals, 0), max = Math.max(...vals, 0);
  if (max - min < 1e-9) { max += 1; min -= 1; }
  const x = (i) => (i / (history.length - 1)) * (W - 16) + 8;
  const y = (v) => H - 12 - ((v - min) / (max - min)) * (H - 24);
  ctx.strokeStyle = '#2563eb';
  ctx.lineWidth = 2;
  ctx.beginPath();
  history.forEach((p, i) => { i === 0 ? ctx.moveTo(x(i), y(p.value)) : ctx.lineTo(x(i), y(p.value)); });
  ctx.stroke();
  ctx.fillStyle = '#6b7280';
  ctx.font = '12px sans-serif';
  ctx.fillText(`max $${fmt(max)}`, 8, 14);
  ctx.fillText(`min $${fmt(min)}`, 8, H - 6);
}

function render(s) {
  document.getElementById('ticks').textContent = s.ticks;
  document.getElementById('status').textContent = s.settings.paused ? 'PAUSED' : 'live';
  document.getElementById('updated').textContent = s.snap ? 'updated ' + new Date(s.snap.at).toLocaleTimeString() : '';
  if (!s.snap) return;
  const snap = s.snap, v = snap.vault;
  document.getElementById('priceA').textContent = '$' + fmt(snap.poolA.price, 4);
  document.getElementById('resA').textContent = `${fmt(snap.poolA.reserve0)} / ${fmt(snap.poolA.reserve1)} reserves`;
  document.getElementById('priceB').textContent = '$' + fmt(snap.poolB.price, 4);
  document.getElementById('resB').textContent = `${fmt(snap.poolB.reserve0)} / ${fmt(snap.poolB.reserve1)} reserves`;
  const sp = document.getElementById('spread');
  sp.textContent = (snap.spread * 100).toFixed(2) + '%';
  sp.style.color = Math.abs(snap.spread) >= 0.015 ? '#b91c1c' : '';
  document.getElementById('twap').textContent = snap.twap === null ? 'warming up…' : '$' + fmt(snap.twap, 4);
  document.getElementById('decision').textContent = s.lastDecision
    ? `last: ${s.lastDecision.action} (score ${s.lastDecision.score})` : '';
  document.getElementById('position').textContent = `${fmt(v.positionAsset)} mHSK`;
  document.getElementById('entry').textContent = v.positionAsset > 0 ? `entry $${fmt(v.entryPrice, 4)}` : 'flat — no open position';
  const pnlEl = document.getElementById('pnl');
  pnlEl.textContent = '$' + fmt(v.unrealisedPnl);
  pnlEl.style.color = v.unrealisedPnl >= 0 ? '#15803d' : '#b91c1c';
  document.getElementById('stop').textContent = v.stopTriggered ? '⚠️ stop-loss TRIGGERED' : `stop-loss ${v.stopLossBps / 100}% · daily cap $${fmt(v.dailyLossCap)}`;
  document.getElementById('arb').textContent = '$' + fmt(v.totalArbProfit);
  document.getElementById('dayloss').textContent = `realised loss today $${fmt(v.realisedDayLoss)}`;
  const net = v.unrealisedPnl + v.totalArbProfit - v.realisedDayLoss;
  const netEl = document.getElementById('netpnl');
  netEl.textContent = '$' + fmt(net);
  netEl.style.color = net >= 0 ? '#15803d' : '#b91c1c';
  drawChart(s.pnlHistory);
  const tradesEl = document.getElementById('trades');
  tradesEl.innerHTML = s.trades.length === 0
    ? 'No trades yet.'
    : s.trades.slice().reverse().map((t) =>
        `<div class="trade"><strong>${t.kind}</strong> — ${t.detail}<br><span class="small">${t.at} · tx ${String(t.hash || '').slice(0, 18)}…</span></div>`).join('');
  document.getElementById('settings').textContent =
    `size $${s.settings.positionSizeUsd} · every ${s.settings.tickSeconds}s · risk ${s.settings.riskAppetite} · assets ${s.settings.targetAssets.join(', ')}`;
}

async function tick() {
  try {
    const s = await fetchState();
    render(s);
  } catch (e) {
    document.getElementById('status').textContent = 'agent unreachable';
  }
}

function addMsg(who, text) {
  const log = document.getElementById('chatlog');
  const div = document.createElement('div');
  div.className = 'msg ' + who;
  div.textContent = (who === 'you' ? 'You: ' : 'Sentinel: ') + text;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

async function sendChat() {
  const input = document.getElementById('chatinput');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  addMsg('you', text);
  try {
    const r = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text }),
    });
    const data = await r.json();
    addMsg('bot', data.reply);
  } catch {
    addMsg('bot', 'The agent is unreachable right now.');
  }
}

document.getElementById('chatsend').addEventListener('click', sendChat);
document.getElementById('chatinput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendChat();
});
addMsg('bot', 'Hi — I am Sentinel. Ask me "positions", "pnl", "price", or "help".');
tick();
setInterval(tick, 3000);
