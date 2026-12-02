// HSK Sentinel — tiny HTTP server (Node built-in http, no framework).
// Serves the dashboard (web/) and a small JSON API the dashboard polls.
//   GET  /api/state          — full public state (prices, position, PnL, trades)
//   POST /api/chat {message} — talk to the agent; {reply} (or {action:"close"})
//   POST /api/close          — close the position now (used by the chat)
//   GET  /                   — dashboard
const http = require('http');
const fs = require('fs');
const path = require('path');
const { handleChat } = require('./chat');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

function createServer({ config, state, onClosePosition }) {
  const webRoot = path.join(__dirname, '..', '..', 'web');

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('Access-Control-Allow-Origin', '*');

    if (req.method === 'GET' && url.pathname === '/api/state') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state.toPublic()));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/chat') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        let message = '';
        try {
          message = JSON.parse(body || '{}').message || '';
        } catch {
          message = '';
        }
        const decide = () => {
          const d = state.lastDecision;
          if (!d) return 'No decision to explain yet — wait for the next tick.';
          return [`Last decision: ${d.action} (score ${d.score}).`, ...d.reasons].join('\n');
        };
        const reply = handleChat(message, {
          snap: state.snap,
          settings: state.settings,
          trades: state.trades,
          decide,
        });
        if (reply === 'CLOSE_REQUESTED') {
          onClosePosition()
            .then((r) => {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ reply: `Position closed on-chain (tx ${r.hash}).` }));
            })
            .catch((e) => {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ reply: `Close failed: ${e.shortMessage || e.message}` }));
            });
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ reply }));
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/close') {
      onClosePosition()
        .then((r) => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, hash: r.hash }));
        })
        .catch((e) => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: e.shortMessage || e.message }));
        });
      return;
    }

    // Static files (dashboard).
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const filePath = path.join(webRoot, file);
    if (!filePath.startsWith(webRoot) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  return server;
}

module.exports = { createServer };
