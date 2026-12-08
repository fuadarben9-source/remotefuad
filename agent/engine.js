'use strict';

/**
 * Menyiapkan engine C# FarDesk (agent/bin/FarDeskEngine.exe).
 * Engine dikompilasi sekali memakai csc.exe bawaan .NET Framework,
 * sehingga tidak membutuhkan Visual Studio atau toolchain tambahan.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SRC = path.join(__dirname, 'engine.cs');
const BIN_DIR = path.join(__dirname, 'bin');
const EXE = path.join(BIN_DIR, 'FarDeskEngine.exe');

let cached = null;

function findCsc() {
  if (process.env.FARDESK_CSC && fs.existsSync(process.env.FARDESK_CSC)) {
    return process.env.FARDESK_CSC;
  }
  const windir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function compile(log) {
  if (!fs.existsSync(SRC)) {
    throw new Error(`Sumber engine tidak ditemukan: ${SRC}`);
  }

  const csc = findCsc();
  if (!csc) {
    throw new Error(
      'csc.exe (.NET Framework 4.x) tidak ditemukan. ' +
      'Windows 10/11 biasanya sudah menyertakannya; pastikan .NET Framework aktif.'
    );
  }

  fs.mkdirSync(BIN_DIR, { recursive: true });
  log('Menyiapkan engine (kompilasi pertama, sekali saja)...');

  const args = [
    '/nologo',
    '/target:exe',
    '/platform:anycpu',
    '/optimize+',
    `/out:${EXE}`,
    '/reference:System.Drawing.dll',
    '/reference:System.Windows.Forms.dll',
    SRC,
  ];

  const result = spawnSync(csc, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120_000,
  });

  if (result.error) throw result.error;

  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || '').trim().slice(0, 600);
    throw new Error(`Kompilasi engine gagal${detail ? `: ${detail}` : '.'}`);
  }

  if (!fs.existsSync(EXE)) {
    throw new Error('Kompilasi selesai tetapi FarDeskEngine.exe tidak ditemukan.');
  }
}

function ensureEngine(options) {
  const opts = options || {};
  const log = opts.log || (() => {});

  if (process.env.FARDESK_ENGINE) {
    if (fs.existsSync(process.env.FARDESK_ENGINE)) return process.env.FARDESK_ENGINE;
    throw new Error(`FARDESK_ENGINE menunjuk file yang tidak ada: ${process.env.FARDESK_ENGINE}`);
  }

  if (cached && fs.existsSync(cached)) return cached;

  if (fs.existsSync(EXE)) {
    const sourceTime = fs.existsSync(SRC) ? fs.statSync(SRC).mtimeMs : 0;
    const binaryTime = fs.statSync(EXE).mtimeMs;
    if (binaryTime >= sourceTime) {
      cached = EXE;
      return EXE;
    }
  }

  compile(log);
  cached = EXE;
  return EXE;
}

module.exports = { ensureEngine, EXE, SRC };
