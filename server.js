'use strict';

const http = require('http');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 3000);
const BIND = process.env.BIND || '0.0.0.0';
const APPROVAL_TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 12;
const ATTEMPT_WINDOW_MS = 60_000;
const MAX_FRAME_BUFFER = 5 * 1024 * 1024;

/* ------------------------------------------------------------------ */
/* Web server                                                          */
/* ------------------------------------------------------------------ */

const app = express();
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: 0 }));
app.use('/agent', express.static(path.join(__dirname, 'agent'), { maxAge: 0 }));

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 4 * 1024 * 1024,
  perMessageDeflate: false,
});

const hosts = new Map(); // code -> entry
const attempts = new Map(); // ip -> { start, count }

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function lanUrls(port) {
  const urls = [`http://localhost:${port}`];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return [...new Set(urls)];
}

function clientIp(ws) {
  const raw = (ws && ws._socket && ws._socket.remoteAddress) || 'unknown';
  return raw.replace(/^::ffff:/, '');
}

function safeSend(ws, payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function cleanName(value) {
  return String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 60);
}

function newCode() {
  for (let i = 0; i < 100; i += 1) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!hosts.has(code)) return code;
  }
  throw new Error('Tidak dapat membuat kode unik');
}

function log(...args) {
  const stamp = new Date().toLocaleTimeString('id-ID', { hour12: false });
  console.log(`[${stamp}]`, ...args);
}

function recordAttempt(ip) {
  const now = Date.now();
  let rec = attempts.get(ip);
  if (!rec || now - rec.start > ATTEMPT_WINDOW_MS) {
    rec = { start: now, count: 0 };
    attempts.set(ip, rec);
  }
  rec.count += 1;
  return rec.count <= MAX_ATTEMPTS;
}

function formatCode(code) {
  return code.replace(/(\d{3})(\d{3})/, '$1 $2');
}

/* ------------------------------------------------------------------ */
/* HTTP routes                                                         */
/* ------------------------------------------------------------------ */

app.get('/api/info', (req, res) => {
  res.json({
    app: 'FarDesk',
    version: '1.0.0',
    port: PORT,
    urls: lanUrls(PORT),
    activeHosts: hosts.size,
  });
});

app.get('/health', (req, res) => {
  res.json({ ok: true, hosts: hosts.size, uptime: Math.round(process.uptime()) });
});

/* ------------------------------------------------------------------ */
/* WebSocket hub                                                       */
/* ------------------------------------------------------------------ */

wss.on('connection', (ws, req) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  const url = new URL(req.url, 'http://localhost');
  const role = url.searchParams.get('role');

  if (role === 'host') {
    handleHost(ws, url);
  } else if (role === 'viewer') {
    handleViewer(ws);
  } else {
    ws.close(1008, 'role tidak dikenal');
  }
});

/* ------------------------------- host ----------------------------- */

function handleHost(ws, url) {
  const name = cleanName(url.searchParams.get('name')) || 'PC Tanpa Nama';
  const desired = String(url.searchParams.get('code') || '')
    .replace(/\D/g, '')
    .slice(0, 9);

  let code;
  if (desired.length >= 4) {
    if (hosts.has(desired)) {
      safeSend(ws, { type: 'error', message: 'Kode yang diminta sedang dipakai.' });
      ws.close(4001, 'kode dipakai');
      return;
    }
    code = desired;
  } else {
    code = newCode();
  }

  const entry = {
    code,
    name,
    ws,
    viewer: null,
    pending: null,
    createdAt: Date.now(),
    ip: clientIp(ws),
  };
  hosts.set(code, entry);
  ws.entry = entry;

  safeSend(ws, { type: 'registered', code, name, serverTime: Date.now() });
  log(`HOST terdaftar  kode ${formatCode(code)}  "${name}"  dari ${entry.ip}`);

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      // Frame layar dari agent -> teruskan ke viewer
      const viewer = entry.viewer;
      if (!viewer || viewer.readyState !== WebSocket.OPEN) return;
      if (viewer.bufferedAmount > MAX_FRAME_BUFFER) return;
      try {
        viewer.send(data, { binary: true });
      } catch {
        /* abaikan */
      }
      return;
    }

    if (data.length > 256 * 1024) return;
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }

    if (msg.type === 'approval') {
      resolveApproval(entry, msg);
    } else if (msg.type === 'meta' && entry.viewer) {
      safeSend(entry.viewer, { type: 'meta', data: msg.data || {} });
    } else if (msg.type === 'notice' && entry.viewer) {
      safeSend(entry.viewer, { type: 'notice', message: String(msg.message || '').slice(0, 200) });
    }
  });

  ws.on('close', () => {
    hosts.delete(code);
    log(`HOST keluar     kode ${formatCode(code)}`);
    if (entry.pending) {
      clearTimeout(entry.pending.timer);
      safeSend(entry.pending.viewer, { type: 'error', message: 'PC tujuan memutus koneksi.' });
      entry.pending = null;
    }
    if (entry.viewer) {
      safeSend(entry.viewer, { type: 'host-left' });
      entry.viewer = null;
    }
  });
}

function resolveApproval(entry, msg) {
  const pending = entry.pending;
  if (!pending) return;

  clearTimeout(pending.timer);
  entry.pending = null;

  const viewer = pending.viewer;

  if (msg.approve !== true) {
    safeSend(viewer, { type: 'error', message: msg.reason || 'Permintaan ditolak oleh PC tujuan.' });
    try {
      viewer.close(4003, 'ditolak');
    } catch {
      /* abaikan */
    }
    return;
  }

  if (viewer.readyState !== WebSocket.OPEN) return;

  entry.viewer = viewer;
  viewer.entry = entry;

  safeSend(viewer, {
    type: 'connected',
    host: entry.name,
    code: entry.code,
    viewOnly: msg.viewOnly === true,
    serverTime: Date.now(),
  });
  safeSend(entry.ws, { type: 'viewer-joined' });
  log(`VIEWER tersambung ke kode ${formatCode(entry.code)}`);
}

/* ------------------------------ viewer ---------------------------- */

function handleViewer(ws) {
  ws.ip = clientIp(ws);

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    if (data.length > 128 * 1024) return;

    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      safeSend(ws, { type: 'pong', t: msg.t });
      return;
    }

    if (!ws.entry) {
      if (msg.type === 'connect') handleConnect(ws, msg);
      return;
    }

    const entry = ws.entry;
    if (entry.viewer !== ws) return;

    if (msg.type === 'disconnect') {
      entry.viewer = null;
      safeSend(entry.ws, { type: 'viewer-left' });
      safeSend(ws, { type: 'disconnected' });
      log(`VIEWER memutus   kode ${formatCode(entry.code)}`);
      return;
    }

    // Teruskan event kontrol ke agent
    safeSend(entry.ws, { type: 'control', msg });
  });

  ws.on('close', () => {
    const entry = ws.entry || ws.pendingEntry;
    if (!entry) return;

    if (entry.pending && entry.pending.viewer === ws) {
      clearTimeout(entry.pending.timer);
      entry.pending = null;
      safeSend(entry.ws, { type: 'approval-cancelled' });
      return;
    }

    if (entry.viewer === ws) {
      entry.viewer = null;
      safeSend(entry.ws, { type: 'viewer-left' });
      log(`VIEWER terputus  kode ${formatCode(entry.code)}`);
    }
  });
}

function handleConnect(ws, msg) {
  const code = String(msg.code || '').replace(/\D/g, '');
  if (code.length < 4) {
    safeSend(ws, { type: 'error', message: 'Kode tidak valid. Masukkan kode yang tampil di PC tujuan.' });
    return;
  }

  if (!recordAttempt(ws.ip)) {
    safeSend(ws, { type: 'error', message: 'Terlalu banyak percobaan. Tunggu satu menit lalu coba lagi.' });
    try {
      ws.close(4029, 'rate limit');
    } catch {
      /* abaikan */
    }
    return;
  }

  const entry = hosts.get(code);
  if (!entry) {
    safeSend(ws, {
      type: 'error',
      message: 'Kode tidak ditemukan. Pastikan agent di PC tujuan masih berjalan.',
    });
    return;
  }

  if (entry.ws.readyState !== WebSocket.OPEN) {
    safeSend(ws, { type: 'error', message: 'PC tujuan tidak merespons.' });
    return;
  }

  if (entry.viewer) {
    safeSend(ws, { type: 'error', message: 'PC ini sedang dikendalikan oleh pengguna lain.' });
    return;
  }

  if (entry.pending) {
    safeSend(ws, { type: 'error', message: 'PC ini sedang menunggu persetujuan pengguna lain.' });
    return;
  }

  const password = typeof msg.password === 'string' ? msg.password.slice(0, 128) : '';
  const viewerName = cleanName(msg.name) || 'Pengguna';

  const timer = setTimeout(() => {
    if (entry.pending && entry.pending.viewer === ws) {
      entry.pending = null;
      safeSend(ws, { type: 'error', message: 'Waktu persetujuan habis. Silakan coba lagi.' });
      try {
        ws.close(4008, 'approval timeout');
      } catch {
        /* abaikan */
      }
    }
  }, APPROVAL_TIMEOUT_MS);

  entry.pending = { viewer: ws, timer };
  ws.pendingEntry = entry;

  safeSend(entry.ws, {
    type: 'approval-request',
    viewer: viewerName,
    ip: ws.ip,
    password,
    at: Date.now(),
  });

  safeSend(ws, {
    type: 'waiting',
    message: 'Menunggu persetujuan di PC tujuan…',
  });

  log(`PERMINTAAN      kode ${formatCode(code)}  dari ${ws.ip}`);
}

/* ------------------------------------------------------------------ */
/* Heartbeat + housekeeping                                            */
/* ------------------------------------------------------------------ */

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {
      /* abaikan */
    }
  }
}, 30_000);
heartbeat.unref();

const janitor = setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of attempts) {
    if (now - rec.start > ATTEMPT_WINDOW_MS * 2) attempts.delete(ip);
  }
}, 120_000);
janitor.unref();

/* ------------------------------------------------------------------ */
/* Start                                                               */
/* ------------------------------------------------------------------ */

server.listen(PORT, BIND, () => {
  const urls = lanUrls(PORT);
  console.log('');
  console.log('  ============================================');
  console.log('   FarDesk - Remote PC lewat browser');
  console.log('  ============================================');
  console.log('');
  for (const url of urls) {
    console.log(`  Buka: ${url}`);
  }
  console.log('');
  console.log('  Jalankan agent di PC/laptop yang ingin diakses:');
  console.log(`  npm run agent -- --server http://localhost:${PORT}`);
  console.log('');
  console.log('  Tekan Ctrl+C untuk berhenti.');
  console.log('');
});

process.on('SIGINT', () => {
  console.log('\n  Server dihentikan.');
  for (const ws of wss.clients) {
    try {
      ws.terminate();
    } catch {
      /* abaikan */
    }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
});
