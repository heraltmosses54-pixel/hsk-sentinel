// HSK Sentinel — configuration. All values come from the environment with
// sane defaults; nothing secret is ever committed (see .env.example).
// Testnet-first: the agent runs against HSK Chain Testnet (chain 133) until a
// mainnet deployment is explicitly configured.
const fs = require('fs');
const path = require('path');

// Load the repo-root .env (the key lives there, next to deployments.json).
try {
  require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
} catch {
  // dotenv is optional when env vars are already set.
}

function loadDeployments() {
  const p = path.join(__dirname, '..', '..', 'deployments.json');
  if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  const testnet = path.join(__dirname, '..', '..', 'deployments.testnet.json');
  if (fs.existsSync(testnet)) return JSON.parse(fs.readFileSync(testnet, 'utf8'));
  return null;
}

const deployments = loadDeployments();

const config = {
  // Network — HSK Chain Testnet (133). Mainnet is 177; switch only via env.
  rpcUrl: process.env.HSK_RPC_URL || 'https://testnet.hsk.xyz',
  chainId: Number(process.env.HSK_CHAIN_ID || 133),
  explorer: process.env.HSK_EXPLORER || 'https://testnet-explorer.hskchain.net',

  // Operator key (the agent's wallet). NEVER commit a real key; testnet only.
  privateKey: process.env.HSK_OPERATOR_KEY || null,

  // Contract addresses (from deployments.json after `node scripts/deploy.js`).
  contracts: deployments ? deployments.contracts : {},

  // Agent operating parameters — adjustable live from the chat UI. These are
  // the agent's own settings and can never exceed the vault's on-chain caps.
  settings: {
    positionSizeUsd: Number(process.env.SENTINEL_POSITION_SIZE || 50), // mUSDC per trade
    tickSeconds: Number(process.env.SENTINEL_TICK_SECONDS || 15),
    riskAppetite: process.env.SENTINEL_RISK || 'medium', // low | medium | high
    targetAssets: (process.env.SENTINEL_ASSETS || 'mHSK').split(','),
    paused: false,
  },

  // Signal thresholds (fractions, e.g. 0.015 = 1.5%).
  thresholds: {
    arbMinSpread: 0.015, // cross-pool spread needed before an arb is attempted
    momentumBuy: 0.01, // spot above TWAP by this -> buy signal
    momentumSell: 0.04, // spot above TWAP by this -> take-profit sell
    meanRevertSell: -0.02, // spot below TWAP by this -> fade / sell signal
    minEdge: 0.003, // ignore moves smaller than this (noise)
  },

  // Risk appetite maps to the agent's own operating fraction of the vault caps.
  riskFractions: { low: 0.25, medium: 0.5, high: 1.0 },

  server: { port: Number(process.env.SENTINEL_PORT || 8787), host: '127.0.0.1' },
  stateFile: path.join(__dirname, '..', 'state.json'),
};

module.exports = config;
