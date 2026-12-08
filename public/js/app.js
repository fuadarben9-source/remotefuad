'use strict';

/* ==========================================================================
   FarDesk viewer
   ========================================================================== */

(() => {
  const $ = (id) => document.getElementById(id);

  const els = {
    landing: $('landing'),
    viewer: $('viewer'),
    serverPillText: $('serverPillText'),
    connectCard: $('connectCard'),
    codeBoxes: $('codeBoxes'),
    pasteCodeBtn: $('pasteCodeBtn'),
    passwordToggle: $('passwordToggle'),
    passwordToggleText: $('passwordToggleText'),
    passwordWrap: $('passwordWrap'),
    passwordInput: $('passwordInput'),
    connectBtn: $('connectBtn'),
    connectStatus: $('connectStatus'),
    connectStatusText: $('connectStatusText'),
    cardError: $('cardError'),
    cardNote: $('cardNote'),
    lastCodeBtn: $('lastCodeBtn'),

    agentServerUrl: $('agentServerUrl'),
    serverUrls: $('serverUrls'),
    copyAgentCmd: $('copyAgentCmd'),

    vHostName: $('vHostName'),
    vCodeLabel: $('vCodeLabel'),
    vMode: $('vMode'),
    qualitySelect: $('qualitySelect'),
    pasteTextBtn: $('pasteTextBtn'),
    snapshotBtn: $('snapshotBtn'),
    fullscreenBtn: $('fullscreenBtn'),
    disconnectBtn: $('disconnectBtn'),

    stage: $('stage'),
    canvas: $('screenCanvas'),
    stageOverlay: $('stageOverlay'),
    stageSpinner: $('stageSpinner'),
    overlayTitle: $('overlayTitle'),
    overlayText: $('overlayText'),
    overlayAction: $('overlayAction'),
    controlBadge: $('controlBadge'),
    statFps: $('statFps'),
    statRate: $('statRate'),
    statRes: $('statRes'),
    statPing: $('statPing'),
    statTimer: $('statTimer'),
    controlHint: $('controlHint'),
    keyboardBtn: $('keyboardBtn'),

    textDialog: $('textDialog'),
    closeTextDialog: $('closeTextDialog'),
    textPayload: $('textPayload'),
    readClipboardBtn: $('readClipboardBtn'),
    sendTextBtn: $('sendTextBtn'),

    toast: $('toast'),
  };

  const ctx = els.canvas.getContext('2d', { alpha: false });

  const boxes = Array.from(els.codeBoxes.querySelectorAll('input'));

  const PRESETS = {
    fast: { fps: 8, width: 1280, quality: 50 },
    balanced: { fps: 12, width: 1600, quality: 60 },
    sharp: { fps: 18, width: 1920, quality: 75 },
  };

  const state = {
    view: 'landing',
    ws: null,
    active: false,
    pending: false,
    connecting: false,
    control: true,
    viewOnly: false,
    code: '',
    hostName: '',
    startedAt: 0,
    connectTimer: null,
    ping: null,
    screenMeta: null,
    gotFrame: false,
    lastFrameAt: 0,
    decoding: false,
    latestFrame: null,
    pressed: new Map(),
    buttons: new Set(),
    mouse: null,
    mouseDirty: false,
    lastMoveAt: 0,
    agentServer: location.origin,
    toastTimer: null,
  };

  const meter = { frames: 0, bytes: 0, last: performance.now(), fps: 0, mbps: 0 };

  /* ------------------------------------------------------------------ */
  /* Util                                                               */
  /* ------------------------------------------------------------------ */

  function formatCode(code) {
    const digits = String(code || '').replace(/\D/g, '');
    if (!digits) return '—';
    return digits.replace(/(\d{3})(?=\d)/g, '$1 ');
  }

  function wsProto() {
    return location.protocol === 'https:' ? 'wss:' : 'ws:';
  }

  function toast(message, type) {
    els.toast.textContent = message;
    els.toast.classList.toggle('error', type === 'error');
    els.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 3400);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Disalin ke clipboard.');
      return true;
    } catch {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      helper.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      helper.remove();
      toast(ok ? 'Disalin ke clipboard.' : 'Gagal menyalin. Salin manual dari terminal.', ok ? undefined : 'error');
      return ok;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Code input                                                         */
  /* ------------------------------------------------------------------ */

  function getCode() {
    return boxes.map((box) => box.value.replace(/\D/g, '')).join('');
  }

  function setBoxValue(box, value) {
    box.value = value;
    box.classList.toggle('filled', Boolean(value));
  }

  function fillFrom(index, text) {
    const digits = String(text).replace(/\D/g, '');
    let cursor = index;
    for (const digit of digits) {
      if (cursor >= boxes.length) break;
      setBoxValue(boxes[cursor], digit);
      cursor += 1;
    }
    const focusIndex = Math.min(cursor, boxes.length - 1);
    boxes[focusIndex].focus();
    boxes[focusIndex].select();
    hideError();
  }

  function fillCodeBoxes(code) {
    fillFrom(0, code);
  }

  function updateFilledState() {
    for (const box of boxes) box.classList.toggle('filled', Boolean(box.value));
  }

  boxes.forEach((box, index) => {
    box.addEventListener('input', () => {
      const digits = box.value.replace(/\D/g, '');
      if (digits.length > 1) {
        setBoxValue(box, '');
        fillFrom(index, digits);
        return;
      }
      box.value = digits.slice(-1);
      box.classList.toggle('filled', Boolean(box.value));
      hideError();
      if (box.value && index < boxes.length - 1) {
        boxes[index + 1].focus();
        boxes[index + 1].select();
      }
    });

    box.addEventListener('keydown', (event) => {
      if (event.key === 'Backspace' && !box.value && index > 0) {
        setBoxValue(boxes[index - 1], '');
        boxes[index - 1].focus();
        event.preventDefault();
      } else if (event.key === 'ArrowLeft' && index > 0) {
        boxes[index - 1].focus();
        boxes[index - 1].select();
        event.preventDefault();
      } else if (event.key === 'ArrowRight' && index < boxes.length - 1) {
        boxes[index + 1].focus();
        boxes[index + 1].select();
        event.preventDefault();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        startConnection();
      }
    });

    box.addEventListener('paste', (event) => {
      const text = (event.clipboardData || window.clipboardData || {}).getData
        ? (event.clipboardData || window.clipboardData).getData('text')
        : '';
      if (!text) return;
      event.preventDefault();
      fillFrom(index, text);
    });

    box.addEventListener('focus', () => box.select());
  });

  els.pasteCodeBtn.addEventListener('click', async () => {
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = window.prompt('Tempel kode akses:') || '';
    }
    const digits = String(text).replace(/\D/g, '').slice(0, boxes.length);
    if (!digits) {
      toast('Clipboard tidak berisi kode angka.', 'error');
      return;
    }
    fillCodeBoxes(digits);
  });

  els.passwordToggle.addEventListener('click', () => {
    const show = els.passwordWrap.hidden;
    els.passwordWrap.hidden = !show;
    els.passwordToggleText.textContent = show ? 'Sembunyikan' : 'Tambah';
    if (show) {
      els.passwordInput.focus();
    } else {
      els.passwordInput.value = '';
    }
  });

  els.passwordInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') startConnection();
  });

  /* ------------------------------------------------------------------ */
  /* Last code                                                          */
  /* ------------------------------------------------------------------ */

  function readLastCode() {
    try {
      return localStorage.getItem('fardesk.lastCode') || '';
    } catch {
      return '';
    }
  }

  function saveLastCode(code) {
    try {
      localStorage.setItem('fardesk.lastCode', code);
    } catch {
      /* abaikan */
    }
    renderLastCode();
  }

  function renderLastCode() {
    const code = readLastCode();
    if (!code) {
      els.lastCodeBtn.hidden = true;
      return;
    }
    els.lastCodeBtn.hidden = false;
    els.lastCodeBtn.textContent = 'Lanjutkan kode terakhir: ';
    const strong = document.createElement('strong');
    strong.textContent = formatCode(code);
    els.lastCodeBtn.appendChild(strong);
  }

  els.lastCodeBtn.addEventListener('click', () => {
    const code = readLastCode();
    if (!code) return;
    fillCodeBoxes(code);
  });

  /* ------------------------------------------------------------------ */
  /* Error / status                                                     */
  /* ------------------------------------------------------------------ */

  function showError(message) {
    els.cardError.textContent = message;
    els.cardError.hidden = false;
  }

  function hideError() {
    els.cardError.hidden = true;
    els.cardError.textContent = '';
  }

  function shakeCard() {
    els.connectCard.classList.remove('shake');
    // restart animasi
    void els.connectCard.offsetWidth;
    els.connectCard.classList.add('shake');
    setTimeout(() => els.connectCard.classList.remove('shake'), 500);
  }

  function setConnecting(on, text) {
    state.connecting = on;
    els.connectBtn.disabled = on;
    els.connectStatus.hidden = !on;
    if (text) els.connectStatusText.textContent = text;
    els.connectBtn.querySelector('.btn-label').textContent = on ? 'Menghubungkan…' : 'Hubungkan';
    for (const box of boxes) box.disabled = on;
    els.pasteCodeBtn.disabled = on;
    els.passwordInput.disabled = on;
    els.passwordToggle.disabled = on;
  }

  function clearConnectTimer() {
    if (state.connectTimer) {
      clearTimeout(state.connectTimer);
      state.connectTimer = null;
    }
  }

  function failConnect(message) {
    if (!state.pending) return;
    state.pending = false;
    clearConnectTimer();
    setConnecting(false);
    showError(message);
    shakeCard();
    const ws = state.ws;
    state.ws = null;
    if (ws) {
      try {
        ws.close();
      } catch {
        /* abaikan */
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Connection                                                         */
  /* ------------------------------------------------------------------ */

  function currentPassword() {
    return els.passwordInput.value;
  }

  function startConnection() {
    if (state.connecting) return;

    const code = getCode();
    if (code.length !== boxes.length) {
      showError(`Kode akses terdiri dari ${boxes.length} digit.`);
      shakeCard();
      const empty = boxes.find((box) => !box.value);
      if (empty) empty.focus();
      return;
    }

    const password = currentPassword();
    hideError();
    saveLastCode(code);
    closeSocket();

    state.pending = true;
    state.active = false;
    state.code = code;
    setConnecting(true, 'Menghubungkan ke server…');

    let ws;
    try {
      ws = new WebSocket(`${wsProto()}//${location.host}/ws?role=viewer`);
    } catch {
      failConnect('Tidak bisa membuka koneksi ke server.');
      return;
    }

    ws.binaryType = 'blob';
    state.ws = ws;

    state.connectTimer = setTimeout(() => {
      if (state.pending) failConnect('Server tidak merespons. Periksa koneksi Anda lalu coba lagi.');
    }, 70_000);

    ws.addEventListener('open', () => {
      if (state.ws !== ws) return;
      setConnecting(true, 'Menunggu persetujuan di PC tujuan…');
      try {
        ws.send(JSON.stringify({ type: 'connect', code, password }));
      } catch {
        failConnect('Gagal mengirim permintaan koneksi.');
      }
    });

    ws.addEventListener('message', (event) => {
      if (state.ws !== ws) return;
      const data = event.data;
      if (typeof data === 'string') {
        let msg;
        try {
          msg = JSON.parse(data);
        } catch {
          return;
        }
        handleServerMessage(msg);
      } else {
        queueFrame(data);
      }
    });

    ws.addEventListener('close', () => {
      if (state.ws !== ws) return;
      state.ws = null;
      if (state.active) {
        remoteEnded('Koneksi berakhir', 'Server menutup sesi. PC tujuan mungkin dimatikan atau kehilangan jaringan.');
      } else if (state.pending) {
        failConnect('Koneksi ke server ditutup sebelum sesi dimulai.');
      }
    });

    ws.addEventListener('error', () => {
      if (state.ws !== ws) return;
      if (state.pending) failConnect('Tidak dapat terhubung ke server FarDesk.');
    });
  }

  function closeSocket() {
    const ws = state.ws;
    state.ws = null;
    if (ws) {
      try {
        ws.close();
      } catch {
        /* abaikan */
      }
    }
  }

  function handleServerMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'waiting': {
        if (state.pending) {
          setConnecting(true, msg.message || 'Menunggu persetujuan di PC tujuan…');
        }
        break;
      }
      case 'connected': {
        onConnected(msg);
        break;
      }
      case 'error': {
        if (state.pending) {
          failConnect(msg.message || 'Tidak dapat memulai sesi.');
        } else if (state.active) {
          remoteEnded('Sesi dihentikan', msg.message || 'Server menghentikan sesi.');
        } else {
          toast(msg.message || 'Terjadi kesalahan.', 'error');
        }
        break;
      }
      case 'host-left': {
        if (state.active) {
          remoteEnded('PC tujuan terputus', 'Agent di PC tujuan berhenti atau kehilangan koneksi.');
        }
        break;
      }
      case 'pong': {
        if (typeof msg.t === 'number') state.ping = Date.now() - msg.t;
        break;
      }
      case 'notice': {
        toast(String(msg.message || 'Pesan dari PC tujuan.').slice(0, 180));
        break;
      }
      case 'meta': {
        if (msg.data && msg.data.width && msg.data.height) {
          state.screenMeta = msg.data;
          els.statRes.textContent = `${msg.data.width}×${msg.data.height}`;
        }
        break;
      }
      default:
        break;
    }
  }

  function onConnected(msg) {
    state.pending = false;
    state.active = true;
    state.control = true;
    state.viewOnly = msg.viewOnly === true;
    state.hostName = msg.host || 'PC';
    state.code = msg.code || state.code;
    state.startedAt = Date.now();
    state.gotFrame = false;
    state.lastFrameAt = 0;
    state.screenMeta = null;
    state.ping = null;
    state.pressed.clear();
    state.buttons.clear();
    state.latestFrame = null;
    meter.frames = 0;
    meter.bytes = 0;
    meter.last = performance.now();

    clearConnectTimer();
    setConnecting(false);
    hideError();

    document.body.classList.toggle('view-only', state.viewOnly);
    document.body.classList.remove('control-off');

    els.vHostName.textContent = state.hostName;
    els.vCodeLabel.textContent = formatCode(state.code);
    els.vMode.textContent = state.viewOnly ? 'Hanya lihat' : 'Mengontrol';
    els.vMode.classList.toggle('view-only', state.viewOnly);
    els.keyboardBtn.disabled = state.viewOnly;
    els.pasteTextBtn.disabled = state.viewOnly;
    els.controlBadge.hidden = state.viewOnly;
    els.controlHint.textContent = state.viewOnly
      ? 'Sesi hanya lihat'
      : 'Kontrol aktif · Ctrl+Alt+Shift+Q untuk lepas';
    els.keyboardBtn.classList.remove('is-off');
    els.keyboardBtn.textContent = 'Keyboard: aktif';
    els.statFps.textContent = '0';
    els.statRate.textContent = '0';
    els.statRes.textContent = '—';
    els.statPing.textContent = '—';
    els.statTimer.textContent = '00:00';

    saveLastCode(state.code);
    setView('viewer');
    showOverlay('Menyiapkan layar…', 'Menunggu frame pertama dari PC tujuan.', false, true);
    sendConfig();
    els.stage.focus({ preventScroll: true });
  }

  function remoteEnded(title, text) {
    releaseInputs();
    state.active = false;
    state.pending = false;
    closeSocket();
    clearConnectTimer();
    showOverlay(title, text, true, false);
    els.statFps.textContent = '0';
    els.statRate.textContent = '0';
    els.statPing.textContent = '—';
    els.controlBadge.hidden = true;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  }

  function teardownSession() {
    releaseInputs();
    state.active = false;
    state.pending = false;
    state.gotFrame = false;
    state.latestFrame = null;
    state.screenMeta = null;
    state.pressed.clear();
    state.buttons.clear();
    state.control = true;
    state.viewOnly = false;
    closeSocket();
    clearConnectTimer();

    document.body.classList.remove('view-only', 'control-off');
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }

    els.vMode.classList.remove('view-only');
    els.keyboardBtn.classList.remove('is-off');
    els.keyboardBtn.textContent = 'Keyboard: aktif';
    els.keyboardBtn.disabled = false;
    els.pasteTextBtn.disabled = false;
    els.controlBadge.hidden = false;
    els.controlHint.textContent = 'Kontrol aktif · Ctrl+Alt+Shift+Q untuk lepas';
  }

  function resetToLanding(options) {
    const opts = options || {};
    const code = state.code || getCode();
    teardownSession();
    setConnecting(false);
    setView('landing');
    if (opts.fill && code) fillCodeBoxes(code);
    updateFilledState();
    renderLastCode();
    setTimeout(() => {
      const firstEmpty = boxes.find((box) => !box.value) || boxes[0];
      firstEmpty.focus();
      firstEmpty.select();
    }, 80);
  }

  els.connectBtn.addEventListener('click', startConnection);

  els.disconnectBtn.addEventListener('click', () => {
    if (state.active && state.ws && state.ws.readyState === WebSocket.OPEN) {
      releaseInputs();
      try {
        state.ws.send(JSON.stringify({ type: 'disconnect' }));
      } catch {
        /* abaikan */
      }
    }
    const code = state.code;
    teardownSession();
    setConnecting(false);
    setView('landing');
    state.code = code;
    if (code) fillCodeBoxes(code);
    updateFilledState();
    renderLastCode();
    toast('Sesi diakhiri.');
  });

  els.overlayAction.addEventListener('click', () => {
    resetToLanding({ fill: true });
  });

  /* ------------------------------------------------------------------ */
  /* Frame rendering                                                    */
  /* ------------------------------------------------------------------ */

  function queueFrame(blob) {
    state.latestFrame = blob;
    if (!state.decoding) pumpFrames();
  }

  async function pumpFrames() {
    state.decoding = true;
    try {
      while (state.latestFrame) {
        const blob = state.latestFrame;
        state.latestFrame = null;
        await drawFrame(blob);
      }
    } finally {
      state.decoding = false;
    }
  }

  async function drawFrame(blob) {
    if (!state.active) return;
    const bytes = blob.size || 0;
    let bitmap = null;

    if (window.createImageBitmap) {
      try {
        bitmap = await createImageBitmap(blob);
      } catch {
        bitmap = null;
      }
    }

    if (bitmap) {
      if (els.canvas.width !== bitmap.width || els.canvas.height !== bitmap.height) {
        els.canvas.width = bitmap.width;
        els.canvas.height = bitmap.height;
      }
      ctx.drawImage(bitmap, 0, 0);
      if (bitmap.close) bitmap.close();
    } else {
      await drawViaImage(blob);
    }

    markFrame(bytes);
  }

  function drawViaImage(blob) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        if (els.canvas.width !== img.width || els.canvas.height !== img.height) {
          els.canvas.width = img.width;
          els.canvas.height = img.height;
        }
        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        resolve();
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve();
      };
      img.src = url;
    });
  }

  function markFrame(bytes) {
    meter.frames += 1;
    meter.bytes += bytes;
    state.lastFrameAt = Date.now();

    if (!state.gotFrame) {
      state.gotFrame = true;
      hideOverlay();
      if (!state.screenMeta) {
        els.statRes.textContent = `${els.canvas.width}×${els.canvas.height}`;
      }
    }
  }

  function showOverlay(title, text, action, spinner) {
    els.overlayTitle.textContent = title;
    els.overlayText.textContent = text;
    els.overlayAction.hidden = !action;
    els.stageSpinner.hidden = !spinner;
    els.stageOverlay.hidden = false;
  }

  function hideOverlay() {
    els.stageOverlay.hidden = true;
  }

  /* ------------------------------------------------------------------ */
  /* Input mouse + keyboard                                             */
  /* ------------------------------------------------------------------ */

  function canControl() {
    return state.active && state.control && !state.viewOnly && Boolean(state.ws);
  }

  function sendRaw(payload) {
    if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return;
    try {
      state.ws.send(JSON.stringify(payload));
    } catch {
      /* abaikan */
    }
  }

  function sendConfig() {
    if (!state.active) return;
    const preset = PRESETS[els.qualitySelect.value] || PRESETS.balanced;
    sendRaw({ t: 'config', ...preset });
  }

  els.qualitySelect.addEventListener('change', () => {
    sendConfig();
    const label = els.qualitySelect.options[els.qualitySelect.selectedIndex].text;
    toast(`Kualitas layar: ${label}.`);
    setTimeout(() => els.stage.focus({ preventScroll: true }), 10);
  });

  function normPosition(event) {
    const rect = els.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    return {
      x: Math.max(0, Math.min(1, x)),
      y: Math.max(0, Math.min(1, y)),
    };
  }

  els.canvas.addEventListener('pointerdown', (event) => {
    if (!canControl()) return;
    event.preventDefault();
    els.stage.focus({ preventScroll: true });
    const pos = normPosition(event);
    state.mouse = pos;
    state.mouseDirty = false;
    state.buttons.add(event.button);
    sendRaw({
      t: 'btn',
      b: buttonName(event.button),
      d: true,
      x: round4(pos.x),
      y: round4(pos.y),
    });
    try {
      els.canvas.setPointerCapture(event.pointerId);
    } catch {
      /* abaikan */
    }
  });

  els.canvas.addEventListener('pointermove', (event) => {
    if (!canControl()) return;
    state.mouse = normPosition(event);
    state.mouseDirty = true;
  });

  window.addEventListener('pointerup', (event) => {
    if (!state.active) return;
    if (!state.buttons.has(event.button)) return;
    state.buttons.delete(event.button);
    const pos = state.mouse || { x: 0, y: 0 };
    sendRaw({
      t: 'btn',
      b: buttonName(event.button),
      d: false,
      x: round4(pos.x),
      y: round4(pos.y),
    });
  });

  window.addEventListener('pointercancel', () => {
    if (!state.active) return;
    for (const button of state.buttons) {
      sendRaw({ t: 'btn', b: buttonName(button), d: false });
    }
    state.buttons.clear();
  });

  els.canvas.addEventListener('wheel', (event) => {
    if (!canControl()) return;
    event.preventDefault();
    const raw = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY;
    const dy = -Math.max(-480, Math.min(480, raw));
    if (Math.abs(dy) < 1) return;
    sendRaw({ t: 'wheel', dy: Math.round(dy) });
  }, { passive: false });

  els.stage.addEventListener('contextmenu', (event) => event.preventDefault());

  function buttonName(button) {
    if (button === 1) return 'middle';
    if (button === 2) return 'right';
    return 'left';
  }

  function round4(value) {
    return Math.round(value * 10000) / 10000;
  }

  function isUiTarget(target) {
    if (!target || !(target instanceof Element)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  window.addEventListener('keydown', (event) => {
    if (!state.active) return;

    // Lepas kontrol: Ctrl + Alt + Shift + Q
    if (event.ctrlKey && event.altKey && event.shiftKey && event.code === 'KeyQ') {
      event.preventDefault();
      event.stopPropagation();
      setControl(false);
      toast('Kontrol dilepas. Klik tombol Keyboard untuk mengaktifkan lagi.');
      return;
    }

    if (!state.control || state.viewOnly) return;
    if (isUiTarget(event.target)) return;
    if (event.key === 'Dead' || event.key === 'Process') return;

    event.preventDefault();
    event.stopPropagation();

    sendRaw({
      t: 'key',
      code: event.code,
      key: event.key,
      d: true,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      meta: event.metaKey,
    });
    state.pressed.set(event.code, event.key);
  }, true);

  window.addEventListener('keyup', (event) => {
    if (!state.active) return;
    if (!state.pressed.has(event.code)) return;

    event.preventDefault();
    event.stopPropagation();

    sendRaw({
      t: 'key',
      code: event.code,
      key: event.key,
      d: false,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      meta: event.metaKey,
    });
    state.pressed.delete(event.code);
  }, true);

  function releaseInputs() {
    if (!state.active) {
      state.pressed.clear();
      state.buttons.clear();
      return;
    }
    for (const [code, key] of state.pressed) {
      sendRaw({ t: 'key', code, key, d: false, ctrl: false, alt: false, meta: false });
    }
    if (state.pressed.size) sendRaw({ t: 'releaseall' });
    state.pressed.clear();
    state.buttons.clear();
  }

  function setControl(on) {
    state.control = on;
    if (!on) releaseInputs();
    document.body.classList.toggle('control-off', !on);
    els.keyboardBtn.classList.toggle('is-off', !on);
    els.controlBadge.hidden = !on || state.viewOnly;
    els.controlHint.textContent = on
      ? 'Kontrol aktif · Ctrl+Alt+Shift+Q untuk lepas'
      : 'Kontrol dilepas · klik Keyboard untuk aktifkan';
    els.keyboardBtn.textContent = on ? 'Keyboard: aktif' : 'Keyboard: lepas';
  }

  els.keyboardBtn.addEventListener('click', () => {
    if (!state.active || state.viewOnly) return;
    setControl(!state.control);
    els.stage.focus({ preventScroll: true });
  });

  window.addEventListener('blur', () => {
    if (state.active && state.control) releaseInputs();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.active) releaseInputs();
  });

  /* ------------------------------------------------------------------ */
  /* Mouse move loop                                                    */
  /* ------------------------------------------------------------------ */

  function tickInput() {
    if (canControl() && state.mouseDirty && state.mouse) {
      const now = performance.now();
      if (now - state.lastMoveAt >= 25) {
        sendRaw({ t: 'move', x: round4(state.mouse.x), y: round4(state.mouse.y) });
        state.mouseDirty = false;
        state.lastMoveAt = now;
      }
    }
    requestAnimationFrame(tickInput);
  }
  requestAnimationFrame(tickInput);

  /* ------------------------------------------------------------------ */
  /* View helpers                                                       */
  /* ------------------------------------------------------------------ */

  function setView(view) {
    state.view = view;
    document.body.dataset.view = view;
    els.landing.hidden = view !== 'landing';
    els.viewer.hidden = view !== 'viewer';
  }

  /* ------------------------------------------------------------------ */
  /* Fullscreen, snapshot, text                                         */
  /* ------------------------------------------------------------------ */

  els.fullscreenBtn.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (els.stage.requestFullscreen) {
        await els.stage.requestFullscreen();
      }
    } catch {
      toast('Layar penuh tidak tersedia di browser ini.', 'error');
    }
    els.stage.focus({ preventScroll: true });
  });

  document.addEventListener('fullscreenchange', () => {
    const active = Boolean(document.fullscreenElement);
    els.fullscreenBtn.title = active ? 'Keluar layar penuh' : 'Layar penuh';
    if (state.active) els.stage.focus({ preventScroll: true });
  });

  els.snapshotBtn.addEventListener('click', () => {
    if (!state.gotFrame) {
      toast('Belum ada gambar layar untuk disimpan.', 'error');
      return;
    }
    els.canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      link.href = url;
      link.download = `fardesk-${state.code}-${stamp}.jpg`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('Gambar layar disimpan.');
    }, 'image/jpeg', 0.92);
  });

  function openTextDialog() {
    if (!state.active || state.viewOnly) {
      toast('Sesi tidak mengizinkan input.', 'error');
      return;
    }
    if (typeof els.textDialog.showModal === 'function') {
      els.textDialog.showModal();
      setTimeout(() => els.textPayload.focus(), 60);
    } else {
      els.textDialog.setAttribute('open', '');
    }
  }

  els.pasteTextBtn.addEventListener('click', openTextDialog);
  els.closeTextDialog.addEventListener('click', () => els.textDialog.close());

  els.textDialog.addEventListener('click', (event) => {
    if (event.target === els.textDialog) els.textDialog.close();
  });

  els.textDialog.addEventListener('close', () => {
    if (state.active) els.stage.focus({ preventScroll: true });
  });

  els.readClipboardBtn.addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        toast('Clipboard kosong.', 'error');
        return;
      }
      els.textPayload.value = text;
    } catch {
      toast('Browser menolak akses clipboard. Tempel manual dengan Ctrl+V.', 'error');
      els.textPayload.focus();
    }
  });

  els.sendTextBtn.addEventListener('click', () => {
    const text = els.textPayload.value;
    if (!text) {
      toast('Tulis atau tempel teks terlebih dahulu.', 'error');
      return;
    }
    if (state.viewOnly) {
      toast('Sesi hanya lihat.', 'error');
      return;
    }
    sendRaw({ t: 'text', text: text.slice(0, 2000) });
    els.textDialog.close();
    toast('Teks dikirim ke PC tujuan.');
  });

  /* ------------------------------------------------------------------ */
  /* Stats                                                              */
  /* ------------------------------------------------------------------ */

  function updateMeter() {
    const now = performance.now();
    const elapsed = (now - meter.last) / 1000;
    if (elapsed < 0.45) return;

    meter.fps = meter.frames / elapsed;
    meter.mbps = (meter.bytes * 8) / elapsed / 1_000_000;

    if (state.active) {
      els.statFps.textContent = String(Math.round(meter.fps));
      els.statRate.textContent = meter.mbps >= 10
        ? String(Math.round(meter.mbps))
        : meter.mbps.toFixed(1);
    }

    meter.frames = 0;
    meter.bytes = 0;
    meter.last = now;
  }
  setInterval(updateMeter, 500);

  setInterval(() => {
    if (!state.active) return;

    const seconds = Math.floor((Date.now() - state.startedAt) / 1000);
    const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
    const ss = String(seconds % 60).padStart(2, '0');
    els.statTimer.textContent = `${mm}:${ss}`;

    if (state.ping !== null) {
      els.statPing.textContent = `${Math.max(1, Math.round(state.ping))} ms`;
    }

    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      sendRaw({ type: 'ping', t: Date.now() });
    }

    if (!state.gotFrame && Date.now() - state.startedAt > 9000) {
      showOverlay(
        'Menunggu gambar layar…',
        'PC tujuan belum mengirim frame. Pastikan agent masih berjalan dan tidak terkunci layar.',
        false,
        true
      );
    }
  }, 1000);

  /* ------------------------------------------------------------------ */
  /* Server info                                                        */
  /* ------------------------------------------------------------------ */

  let infoTimer = null;

  async function refreshServerInfo() {
    try {
      const response = await fetch('/api/info', { cache: 'no-store' });
      if (!response.ok) throw new Error('bad response');
      const info = await response.json();
      applyServerInfo(info);
    } catch {
      els.serverPillText.textContent = 'Server tidak dikenal';
    }
  }

  function applyServerInfo(info) {
    const urls = Array.isArray(info.urls) ? info.urls : [];
    const lan = urls.find((url) => !url.includes('localhost')) || urls[0] || location.origin;
    const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    const target = localHost ? lan : location.origin;
    state.agentServer = target;

    if (els.agentServerUrl) els.agentServerUrl.textContent = target;
    if (els.serverUrls) {
      const hostsCount = Number(info.activeHosts) || 0;
      els.serverUrls.textContent = `${urls.join(' · ')} — ${hostsCount} PC online`;
    }

    const count = Number(info.activeHosts) || 0;
    els.serverPillText.textContent = count > 0 ? `Server aktif · ${count} PC` : 'Server aktif';
  }

  els.copyAgentCmd.addEventListener('click', () => {
    copyText(`start-agent.bat ${state.agentServer}`);
  });

  /* ------------------------------------------------------------------ */
  /* Misc UI                                                            */
  /* ------------------------------------------------------------------ */

  const header = document.querySelector('.site-header');
  window.addEventListener('scroll', () => {
    if (header) header.classList.toggle('is-stuck', window.scrollY > 8);
  }, { passive: true });

  els.stage.addEventListener('focus', () => {
    /* fokusvisual saja */
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && event.target === document.body && state.view === 'landing') {
      /* biarkan */
    }
  });

  /* ------------------------------------------------------------------ */
  /* Init                                                               */
  /* ------------------------------------------------------------------ */

  function init() {
    renderLastCode();
    updateFilledState();

    const params = new URLSearchParams(location.search);
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
    const presetCode = String(params.get('code') || hashParams.get('code') || '')
      .replace(/\D/g, '')
      .slice(0, boxes.length);
    if (presetCode.length) fillCodeBoxes(presetCode);

    const presetPassword = String(params.get('password') || hashParams.get('password') || '')
      .slice(0, 128);
    if (presetPassword) {
      els.passwordInput.value = presetPassword;
      toast('Kode dan password terisi dari tautan. Tekan Hubungkan.');
    }

    if (location.hash) {
      history.replaceState(null, '', location.pathname + location.search);
    }

    refreshServerInfo();
    infoTimer = setInterval(refreshServerInfo, 20_000);

    setTimeout(() => {
      const first = boxes.find((box) => !box.value) || boxes[0];
      first.focus();
      first.select();
    }, 200);
  }

  window.addEventListener('beforeunload', () => {
    clearInterval(infoTimer);
    releaseInputs();
  });

  init();
})();
