'use strict';

/**
 * FarDesk Agent
 * Dijalankan di PC/laptop yang ingin diakses dari jarak jauh.
 * Menghubungi server FarDesk, menampilkan kode akses, lalu meneruskan
 * frame layar + event mouse/keyboard.
 */

const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const readline = require('readline');
const WebSocket = require('ws');
const { ensureEngine } = require('./engine');

const VERSION = '1.0.0';
const CONFIG = loadConfig(path.join(__dirname, 'agent.conf'));
const args = parseArgs(process.argv.slice(2));

if (args.help || args.h) {
  printHelp();
  process.exit(0);
}

const SERVER = normalizeServer(
  args.server || process.env.FARDESK_SERVER || CONFIG.server || 'http://localhost:3000'
);
const NAME = String(
  args.name || process.env.FARDESK_NAME || CONFIG.name || os.hostname()
).slice(0, 60);
const PASSWORD =
  args.password !== undefined
    ? String(args.password)
    : String(process.env.FARDESK_PASSWORD || CONFIG.password || '');
const RAW_FIXED_CODE = String(
  args.code || process.env.FARDESK_CODE || CONFIG.code || ''
).replace(/\D/g, '');
const FIXED_CODE = RAW_FIXED_CODE.length === 6 ? RAW_FIXED_CODE : '';
const VIEW_ONLY = Boolean(args['view-only'] || isOn(CONFIG['view-only']));
const AUTO_APPROVE = Boolean(
  args.yes || args['auto-approve'] || isOn(CONFIG.yes) || isOn(CONFIG['auto-approve'])
);
const VERBOSE = Boolean(args.verbose || args.v);

const rl = process.stdin.isTTY
  ? readline.createInterface({ input: process.stdin, output: process.stdout })
  : null;

let ws = null;
let stopping = false;
let reconnectTimer = null;
let sessionActive = false;
let approvedInfo = null;
let pendingApproval = null;

let quality = { fps: 12, width: 1600, quality: 60 };
let screen = null;

/* ------------------------------------------------------------------ */
/* Argumen                                                             */
/* ------------------------------------------------------------------ */

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const eq = key.indexOf('=');
    if (eq >= 0) {
      out[key.slice(0, eq)] = key.slice(eq + 1);
    } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
      out[key] = argv[i + 1];
      i += 1;
    } else {
      out[key] = true;
    }
  }
  return out;
}

function loadConfig(file) {
  const out = {};
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return out;
  }

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const value = line.slice(eq + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

function isOn(value) {
  return /^(1|true|yes|ya|on)$/i.test(String(value || '').trim());
}

function normalizeServer(value) {
  let s = String(value || '').trim();
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  return s.replace(/\/+$/, '');
}

function printHelp() {
  console.log(`
FarDesk Agent ${VERSION} - PC tujuan remote

Pemakaian:
  node agent/agent.js --server http://localhost:3000 [opsi]

Opsi:
  --server <url>     Alamat server FarDesk (default http://localhost:3000)
  --name <teks>      Nama PC yang tampil di viewer
  --code <angka>     Pakai kode tetap (6 digit)
  --password <teks>  Setujui otomatis jika viewer mengirim password ini
  --yes              Setujui otomatis setiap koneksi (gunakan hati-hati)
  --view-only        Hanya berbagi layar, mouse/keyboard dinonaktifkan
  --verbose          Tampilkan log engine
  --help             Tampilkan bantuan ini

Konfigurasi tetap:
  Simpan opsi di agent.conf (satu folder dengan agent.js), misalnya:
    code=123456
    password=rahasia123
  Nilai dari argumen tetap menimpa isi agent.conf.

Contoh:
  npm run agent -- --server http://192.168.1.10:3000 --name "Laptop Kantor"
`);
}

/* ------------------------------------------------------------------ */
/* Tampilan terminal                                                   */
/* ------------------------------------------------------------------ */

function stamp() {
  return new Date().toLocaleTimeString('id-ID', { hour12: false });
}

function status(message) {
  console.log(`  [${stamp()}] ${message}`);
}

function printBanner(code, name) {
  const pretty = formatCode(code);
  const label = `KODE AKSES: ${pretty}`;
  const width = Math.max(label.length + 6, 32);
  const line = '+'.padEnd(1) + '-'.repeat(width) + '+';
  const pad = (text) => `|  ${text}${' '.repeat(width - text.length - 3)} |`;

  console.log('');
  console.log(`  ${line}`);
  console.log(`  |${' '.repeat(width)}|`);
  console.log(`  ${pad(label)}`);
  console.log(`  ${pad(name)}`);
  console.log(`  |${' '.repeat(width)}|`);
  console.log(`  ${line}`);
  console.log('');
  console.log('  Buka website FarDesk di browser, lalu masukkan kode di atas.');
  if (PASSWORD) {
    console.log('  Viewer yang mengirim password benar tersambung tanpa persetujuan.');
    printQuickLink(code);
  } else {
    console.log('  Setiap koneksi baru harus Anda setujui di terminal ini.');
  }
  if (VIEW_ONLY) console.log('  Mode: HANYA LIHAT (input dari viewer diabaikan).');
  console.log('');
  console.log('  Tekan Ctrl+C untuk berhenti.');
  console.log('');
}

function printQuickLink(code) {
  const base = SERVER.replace(/\/+$/, '');
  const link = `${base}/#code=${encodeURIComponent(code)}&password=${encodeURIComponent(PASSWORD)}`;
  console.log('');
  console.log('  Tautan cepat (kode + password terisi otomatis):');
  console.log(`  ${link}`);
  console.log('  Rahasiakan tautan ini; siapa pun yang memilikinya bisa masuk.');
  console.log('');
}

function formatCode(code) {
  if (/^\d{6,}$/.test(code)) return code.replace(/(\d{3})(?=\d)/g, '$1 ').trim();
  return code;
}

/* ------------------------------------------------------------------ */
/* Koneksi ke server                                                   */
/* ------------------------------------------------------------------ */

function wsUrl() {
  const url = new URL(SERVER);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = '/ws';
  const params = new URLSearchParams({ role: 'host', name: NAME });
  if (FIXED_CODE.length >= 4) {
    params.set('code', FIXED_CODE);
  }
  url.search = params.toString();
  return url.toString();
}

function connect() {
  if (stopping) return;
  status(`Menghubungkan ke ${SERVER} ...`);

  let socket;
  try {
    socket = new WebSocket(wsUrl(), { handshakeTimeout: 10_000 });
  } catch (err) {
    status(`Alamat server tidak valid: ${err.message}`);
    process.exit(1);
  }
  ws = socket;

  socket.on('open', () => {
    if (ws !== socket) return;
    status('Tersambung ke server.');
  });

  socket.on('message', (data, isBinary) => {
    if (isBinary) return;
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
    handleMessage(msg);
  });

  socket.on('close', (code) => {
    if (ws !== socket) return;
    ws = null;
    if (sessionActive) {
      sessionActive = false;
      approvedInfo = null;
      stopCapture();
      status('Sesi berakhir karena koneksi server terputus.');
    }
    if (stopping) return;
    status(`Koneksi server tertutup (kode ${code}). Mencoba lagi dalam 3 detik...`);
    scheduleReconnect();
  });

  socket.on('error', (err) => {
    if (VERBOSE) status(`WS error: ${err.message}`);
  });
}

function scheduleReconnect() {
  if (reconnectTimer || stopping) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, 3000);
}

function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return;

  switch (msg.type) {
    case 'registered': {
      status(
        FIXED_CODE
          ? 'Agent siap. Kode akses tetap aktif.'
          : 'Agent siap. Kode akses diberikan server.'
      );
      printBanner(String(msg.code || ''), NAME);
      break;
    }
    case 'approval-request': {
      handleApprovalRequest(msg);
      break;
    }
    case 'approval-cancelled': {
      if (pendingApproval) {
        pendingApproval = null;
        console.log('');
        status('Permintaan koneksi dibatalkan oleh pengguna.');
      }
      break;
    }
    case 'viewer-joined': {
      sessionActive = true;
      console.log('');
      status('Viewer tersambung.');
      if (approvedInfo) {
        status(`Dari ${approvedInfo.ip || 'jaringan'}. Layar mulai dibagikan.`);
      }
      startCapture();
      console.log('  (Tekan Ctrl+C untuk menghentikan agent.)');
      console.log('');
      break;
    }
    case 'viewer-left': {
      sessionActive = false;
      approvedInfo = null;
      stopCapture();
      console.log('');
      status('Viewer keluar. Menunggu koneksi baru...');
      console.log('');
      break;
    }
    case 'control': {
      handleControl(msg.msg);
      break;
    }
    case 'error': {
      status(`Server: ${msg.message || 'terjadi kesalahan'}`);
      if (msg.message && /kode yang diminta/i.test(msg.message)) {
        stopping = true;
        process.exit(1);
      }
      break;
    }
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* Persetujuan koneksi                                                 */
/* ------------------------------------------------------------------ */

function handleApprovalRequest(msg) {
  const from = msg.ip || 'tidak diketahui';

  if (PASSWORD && secureEqual(String(msg.password || ''), PASSWORD)) {
    console.log('');
    status(`Permintaan dari ${from} - password cocok, disetujui otomatis.`);
    approve(true, { ip: from });
    return;
  }

  if (AUTO_APPROVE) {
    console.log('');
    status(`Permintaan dari ${from} - mode --yes, disetujui otomatis.`);
    approve(true, { ip: from });
    return;
  }

  if (!rl) {
    sendApproval(false, 'Koneksi ditolak: agent berjalan tanpa terminal interaktif. Gunakan --yes atau --password.');
    return;
  }

  if (pendingApproval) {
    sendApproval(false, 'PC tujuan sedang menangani permintaan lain.');
    return;
  }

  pendingApproval = { msg, from };

  console.log('');
  console.log('  ==========================================');
  console.log('   PERMINTAAN KONEKSI MASUK');
  console.log(`   Dari     : ${from}`);
  console.log(`   Password : ${msg.password ? (PASSWORD ? 'salah' : 'dikirim') : '-'}`);
  console.log('  ==========================================');
  if (VIEW_ONLY) console.log('   Mode     : hanya lihat (input dinonaktifkan)');
  console.log('');

  rl.question('  Izinkan koneksi ini? (y/n) ', (answer) => {
    if (!pendingApproval) {
      // Dibatalkan / kedaluwarsa saat menunggu jawaban
      return;
    }
    pendingApproval = null;
    const ok = /^y(es|a)?$/i.test(String(answer).trim());
    if (ok) {
      approve(true, { ip: from });
    } else {
      sendApproval(false, 'Koneksi ditolak oleh pengguna PC tujuan.');
      status('Koneksi ditolak.');
    }
  });
}

function approve(ok, info) {
  if (ok) approvedInfo = info || {};
  sendApproval(ok);
}

function sendApproval(ok, reason) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify({
      type: 'approval',
      approve: ok,
      reason,
      viewOnly: VIEW_ONLY,
    }));
  } catch {
    /* abaikan */
  }
}

function secureEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  try {
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Engine C# (capture + input)                                         */
/* ------------------------------------------------------------------ */

let engine = null;
let engineReady = false;
let engineQueue = [];
let engineRestarts = 0;

function startEngine() {
  if (engine) return;

  let exe;
  try {
    exe = ensureEngine({ log: (message) => status(message) });
  } catch (err) {
    status(`Gagal menyiapkan engine: ${err.message}`);
    return;
  }

  status('Menjalankan engine layar...');

  let proc;
  try {
    proc = spawn(exe, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (err) {
    status(`Gagal menjalankan engine: ${err.message}`);
    return;
  }

  engine = proc;
  engineReady = false;
  engineQueue = [];

  let buffer = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      if (line) handleEngineLine(line);
    }
    if (buffer.length > 8 * 1024 * 1024) buffer = '';
  });

  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (chunk) => {
    if (VERBOSE) process.stderr.write(`[engine] ${chunk}`);
  });

  proc.on('error', (err) => {
    status(`Engine error: ${err.message}`);
  });

  proc.on('exit', (code) => {
    const wasReady = engineReady;
    if (engine === proc) {
      engine = null;
      engineReady = false;
      engineQueue = [];
    }
    if (!stopping) {
      if (wasReady) status(`Engine layar berhenti (kode ${code}).`);
      if (sessionActive && engineRestarts < 3) {
        engineRestarts += 1;
        setTimeout(() => {
          if (sessionActive && !stopping) {
            startEngine();
            startCapture();
          }
        }, 1200);
      }
    }
  });
}

function handleEngineLine(line) {
  if (line === 'READY') {
    engineReady = true;
    engineRestarts = 0;
    const queued = engineQueue;
    engineQueue = [];
    for (const queuedLine of queued) writeEngine(queuedLine);
    return;
  }

  if (line === 'PONG') return;

  if (line.startsWith('FRAME:')) {
    onFrame(line.slice(6));
    return;
  }

  if (line.startsWith('INFO ')) {
    const parts = line.split(' ');
    const width = Number(parts[1]);
    const height = Number(parts[2]);
    if (width > 0 && height > 0) {
      screen = {
        width,
        height,
        captureWidth: Number(parts[3]) || width,
        captureHeight: Number(parts[4]) || height,
      };
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'meta', data: screen }));
      }
    }
  }
}

function writeEngine(line) {
  if (!engine) return;
  try {
    engine.stdin.write(`${line}\n`);
  } catch {
    /* abaikan */
  }
}

function engineSend(line) {
  if (!engine) startEngine();
  if (!engine) return;
  if (!engineReady) {
    if (engineQueue.length < 500) engineQueue.push(line);
    return;
  }
  writeEngine(line);
}

function startCapture() {
  engineSend(`START ${quality.fps} ${quality.width} ${quality.quality}`);
}

function stopCapture() {
  engineSend('STOP');
  engineSend('RELEASEALL');
}

function onFrame(base64) {
  if (!sessionActive) return;
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > 4 * 1024 * 1024) return;
  try {
    const frame = Buffer.from(base64, 'base64');
    ws.send(frame, { binary: true });
  } catch {
    /* abaikan */
  }
}

/* ------------------------------------------------------------------ */
/* Kontrol dari viewer                                                 */
/* ------------------------------------------------------------------ */

function handleControl(msg) {
  if (!msg || typeof msg !== 'object') return;

  if (msg.t === 'config') {
    applyConfig(msg);
    return;
  }

  if (VIEW_ONLY) return;
  if (!sessionActive) return;

  switch (msg.t) {
    case 'move': {
      if (!screen) return;
      const x = toPx(msg.x, screen.width);
      const y = toPx(msg.y, screen.height);
      if (x === null || y === null) return;
      engineSend(`MOVE ${x} ${y}`);
      break;
    }
    case 'btn': {
      if (!screen) {
        engineSend(`BTN ${msg.b === 'right' ? 'right' : msg.b === 'middle' ? 'middle' : 'left'} ${msg.d === true ? 'down' : 'up'}`);
        return;
      }
      const x = toPx(msg.x, screen.width);
      const y = toPx(msg.y, screen.height);
      const button = msg.b === 'right' ? 'right' : msg.b === 'middle' ? 'middle' : 'left';
      const command = `BTN ${button} ${msg.d === true ? 'down' : 'up'}`;
      engineSend(x === null || y === null ? command : `${command} ${x} ${y}`);
      break;
    }
    case 'wheel': {
      const delta = Math.max(-600, Math.min(600, Math.round(Number(msg.dy) || 0)));
      if (delta !== 0) engineSend(`WHEEL ${delta}`);
      break;
    }
    case 'key': {
      handleKey(msg);
      break;
    }
    case 'text': {
      const text = String(msg.text || '').slice(0, 2000);
      if (text) {
        const encoded = Buffer.from(text, 'utf8').toString('base64');
        if (encoded.length <= 8192) engineSend(`TEXT ${encoded}`);
      }
      break;
    }
    case 'releaseall': {
      engineSend('RELEASEALL');
      break;
    }
    default:
      break;
  }
}

function applyConfig(msg) {
  const next = {
    fps: clampInt(msg.fps, 1, 20, quality.fps),
    width: clampInt(msg.width, 640, 2560, quality.width),
    quality: clampInt(msg.quality, 30, 90, quality.quality),
  };
  quality = next;
  if (sessionActive) {
    engineSend(`START ${next.fps} ${next.width} ${next.quality}`);
  }
  if (VERBOSE) status(`Kualitas: ${next.fps} fps, ${next.width}px, q${next.quality}`);
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function toPx(value, size) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const ratio = Math.max(0, Math.min(1, number));
  return Math.round(ratio * (size - 1));
}

/* ------------------------------------------------------------------ */
/* Virtual key map                                                     */
/* ------------------------------------------------------------------ */

const VK = {
  Backspace: 0x08,
  Tab: 0x09,
  Enter: 0x0d,
  NumpadEnter: 0x0d,
  ShiftLeft: 0xa0,
  ShiftRight: 0xa1,
  ControlLeft: 0xa2,
  ControlRight: 0xa3,
  AltLeft: 0xa4,
  AltRight: 0xa5,
  MetaLeft: 0x5b,
  MetaRight: 0x5c,
  Escape: 0x1b,
  Space: 0x20,
  CapsLock: 0x14,
  NumLock: 0x90,
  ScrollLock: 0x91,
  PrintScreen: 0x2c,
  Pause: 0x13,
  ContextMenu: 0x5d,
  Insert: 0x2d,
  Delete: 0x2e,
  Home: 0x24,
  End: 0x23,
  PageUp: 0x21,
  PageDown: 0x22,
  ArrowLeft: 0x25,
  ArrowUp: 0x26,
  ArrowRight: 0x27,
  ArrowDown: 0x28,
  Minus: 0xbd,
  Equal: 0xbb,
  BracketLeft: 0xdb,
  BracketRight: 0xdd,
  Backslash: 0xdc,
  Semicolon: 0xba,
  Quote: 0xde,
  Backquote: 0xc0,
  Comma: 0xbc,
  Period: 0xbe,
  Slash: 0xbf,
  NumpadAdd: 0x6b,
  NumpadSubtract: 0x6d,
  NumpadMultiply: 0x6a,
  NumpadDivide: 0x6f,
  NumpadDecimal: 0x6e,
};

for (let i = 0; i < 10; i += 1) {
  VK[`Digit${i}`] = 0x30 + i;
  VK[`Numpad${i}`] = 0x60 + i;
}
for (let i = 0; i < 26; i += 1) {
  VK[`Key${String.fromCharCode(65 + i)}`] = 0x41 + i;
}
for (let i = 1; i <= 12; i += 1) {
  VK[`F${i}`] = 0x6f + i;
}

function handleKey(msg) {
  const code = typeof msg.code === 'string' ? msg.code : '';
  const key = typeof msg.key === 'string' ? msg.key : '';
  const down = msg.d === true;
  const hasModifier = msg.ctrl === true || msg.alt === true || msg.meta === true;

  if (key === 'Dead' || key === 'Process' || key === 'Unidentified') return;

  if (!hasModifier && key.length === 1) {
    const cp = key.codePointAt(0);
    if (cp && cp >= 32) {
      engineSend(`UNI ${cp} ${down ? 'down' : 'up'}`);
      return;
    }
  }

  const vk = VK[code];
  if (typeof vk === 'number') {
    engineSend(`KEY ${vk} ${down ? 'down' : 'up'}`);
    return;
  }

  if (key.length === 1) {
    const cp = key.codePointAt(0);
    if (cp && cp >= 32) engineSend(`UNI ${cp} ${down ? 'down' : 'up'}`);
  }
}

/* ------------------------------------------------------------------ */
/* Mulai / berhenti                                                    */
/* ------------------------------------------------------------------ */

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  try {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'notice', message: 'Agent di PC tujuan dimatikan.' }));
      ws.close(1000, 'agent berhenti');
    }
  } catch {
    /* abaikan */
  }
  if (engine) {
    try {
      engine.stdin.write('EXIT\n');
    } catch {
      /* abaikan */
    }
    setTimeout(() => {
      try {
        engine.kill();
      } catch {
        /* abaikan */
      }
      process.exit(code);
    }, 300).unref();
  }
  if (rl) rl.close();
  setTimeout(() => process.exit(code), 500).unref();
}

process.on('SIGINT', () => {
  console.log('\n  Menghentikan agent...');
  shutdown(0);
});
process.on('SIGTERM', () => shutdown(0));
process.on('uncaughtException', (err) => {
  status(`Kesalahan tak terduga: ${err.message}`);
});

console.log('');
console.log(`  FarDesk Agent v${VERSION}`);
console.log(`  Nama PC : ${NAME}`);
console.log(`  Server  : ${SERVER}`);
if (RAW_FIXED_CODE && !FIXED_CODE) {
  console.log('  Peringatan: kode tetap harus tepat 6 digit. Kode acak akan dipakai.');
}
if (FIXED_CODE) console.log(`  Kode    : tetap ${formatCode(FIXED_CODE)}`);
if (PASSWORD) console.log('  Password: aktif (password benar = tanpa persetujuan)');
if (AUTO_APPROVE) console.log('  Otomatis: ya (setiap koneksi disetujui)');
console.log('');

startEngine();
connect();
