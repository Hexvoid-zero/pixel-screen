'use strict';

const { app, BrowserWindow, Tray, Menu, screen, nativeImage, ipcMain, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');
const { spawn } = require('child_process');

if (!app.requestSingleInstanceLock()) app.quit();

// ---- optional global input hook (keyboard + scroll). Degrades gracefully. ----
// uiohook-napi can emit a FATAL native crash that bypasses JS try/catch.
// Guard: write a "starting" flag before start(); if we crash, it persists
// and we skip uiohook on the next launch.
const HOOK_FLAG_PATH = path.join(app.getPath('userData'), 'uiohook-ok.flag');
const hookCrashedBefore = fs.existsSync(HOOK_FLAG_PATH + '.crashed');

let uiohook = null;
if (!hookCrashedBefore && !process.env.COMNYANG_NO_HOOK) {
  try {
    const mod = require('uiohook-napi');
    uiohook = mod.uIOhook;
  } catch (e) {
    console.warn('[comnyang] uiohook-napi load failed (renderer keydown fallback active):', e.message);
  }
} else if (hookCrashedBefore) {
  console.warn('[comnyang] uiohook skipped (crashed on previous run — renderer fallback active)');
}

// ---- window geometry ----
// Always derive size from config (never win.getSize()): on fractional-DPI displays
// getSize() drifts up a little each tick, and feeding that back into setBounds during
// a drag makes the window compound bigger. The intended size is fixed per `size`.
function getWindowSize() {
  const size = config.size || 'medium';
  if (size === 'small') return { w: 120, h: 160 };
  if (size === 'large') return { w: 240, h: 320 };
  return { w: 180, h: 240 }; // medium
}

function getMascotBounds() {
  const { w } = getWindowSize();
  const U = w / 60;
  return {
    ox: 9.5 * U,
    oy: 10 * U,
    w: 42.5 * U,
    h: 61.25 * U,
    headX: 30 * U,
    headY: 29.5 * U
  };
}

let win = null;          // mascot overlay
let settingsWin = null;  // settings panel
let tray = null;

let cursorTimer = null;
let stretchTimer = null;
let reminderTimer = null;
let pomoTimer = null;
let agentServer = null;
let statusWatcher = null;

let dragging = false;
let dragStartWinPos = null;
let lastIgnore = null;
let lastCursor = { x: 0, y: 0, t: 0 };

// ---- config ----
const CONFIG_PATH = path.join(app.getPath('userData'), 'config.json');
const STATUS_FILE = path.join(app.getPath('userData'), 'agent-status.txt');
const DEFAULTS = {
  agentPort: 7842,
  sleepDelayMin: 1,
  corner: 'bottom-right',
  size: 'medium',
  character: 'claudecode',
  assistant: 'claude',
  stretchIntervalMin: 60,
  userName: '',
  fixedMessage: '',
  soundEnabled: true,
  pomodoroFocusMin: 25,
  pomodoroBreakMin: 5,
  reminders: [], // { id, time:"HH:MM", text }
  hidden: false,
  startOnLogin: true
};
function normalizeAssistantId(id) {
  const v = String(id || '').trim().toLowerCase();
  if (v === 'preplexity') return 'perplexity';
  return v;
}
function applyLoginItemSettings(enabled) {
  if (!app.isPackaged) return;
  if (process.platform === 'win32' || process.platform === 'darwin') {
    try {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        path: process.execPath
      });
    } catch (e) {
      console.warn('[comnyang] failed to set login item settings:', e.message);
    }
  }
}
const CHARACTERS = [
  { id: 'claudecode', label: 'Claude Code' },
  { id: 'claude', label: 'Claude' },
  { id: 'chatgpt', label: 'ChatGPT' },
  { id: 'ollama', label: 'Ollama' },
  { id: 'copilot', label: 'GitHub Copilot' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'openclaw', label: 'OpenClaw' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'perplexity', label: 'Perplexity' },
  { id: 'vscode', label: 'VS Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'codewiki', label: 'Code Wiki' }
];
function cycleCharacter() {
  const currentIndex = CHARACTERS.findIndex(c => c.id === (config.character));
  const nextIndex = (currentIndex + 1) % CHARACTERS.length;
  const nextChar = CHARACTERS[nextIndex];
  setConfig({ character: nextChar.id });
  sendMascot('announce', { text: `Active: ${nextChar.label}`, chime: true });
}
function normalizeConfig(c) {
  const out = Object.assign({}, c);
  out.character = CHARACTERS.find(c => c.id === normalizeAssistantId(out.character))?.id || DEFAULTS.character;
  delete out.color;
  delete out.pattern;
  out.agentPort = Number(out.agentPort) || DEFAULTS.agentPort;
  out.assistant = normalizeAssistantId(out.assistant) || DEFAULTS.assistant;
  out.pomodoroFocusMin = Number(out.pomodoroFocusMin) || DEFAULTS.pomodoroFocusMin;
  out.pomodoroBreakMin = Number(out.pomodoroBreakMin) || DEFAULTS.pomodoroBreakMin;
  out.stretchIntervalMin = Number(out.stretchIntervalMin) || DEFAULTS.stretchIntervalMin;
  out.sleepDelayMin = Number(out.sleepDelayMin) || DEFAULTS.sleepDelayMin;
  out.startOnLogin = c.startOnLogin !== undefined ? !!c.startOnLogin : DEFAULTS.startOnLogin;
  return out;
}
function loadConfig() {
  try { return normalizeConfig(Object.assign({}, DEFAULTS, JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')))); }
  catch { return normalizeConfig(Object.assign({}, DEFAULTS)); }
}
function saveConfig(c) {
  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(c, null, 2));
  } catch (e) { console.warn('[comnyang] save config failed:', e.message); }
}
let config = loadConfig();

function broadcast(channel, payload) {
  for (const w of [win, settingsWin]) {
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  }
}
function sendMascot(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

const appIcon = path.join(__dirname, 'renderer', 'icon.png');

function positionFor(corner) {
  const wa = screen.getPrimaryDisplay().workArea;
  const m = 8;
  const { w, h } = getWindowSize();
  let x = wa.x + wa.width - w - m;
  let y = wa.y + wa.height - h - m;
  if (corner.includes('top')) y = wa.y + m;
  if (corner.includes('left')) x = wa.x + m;
  return { x, y };
}
function positionForConfig() {
  // Use saved position if valid, otherwise fall back to corner
  if (config.winX != null && config.winY != null) {
    const { w, h } = getWindowSize();
    const wa = screen.getPrimaryDisplay().workArea;
    // clamp in case display resolution changed
    const x = Math.max(wa.x - w + 48, Math.min(config.winX, wa.x + wa.width - 48));
    const y = Math.max(wa.y, Math.min(config.winY, wa.y + wa.height - 48));
    return { x, y };
  }
  return positionFor(config.corner);
}

function createWindow() {
  const { w, h } = getWindowSize();
  const pos = positionForConfig();
  win = new BrowserWindow({
    width: w, height: h, x: pos.x, y: pos.y,
    frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, movable: false, minimizable: false, maximizable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: false,
    fullscreenable: false, show: false,
    type: process.platform === 'win32' ? 'toolbar' : undefined,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(true);
  lastIgnore = true;
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (!mascotHidden) win.showInactive(); broadcast('config', config); });
}

// ---- global cursor loop: eye tracking, petting, mouse-hunt speed, click-through toggle ----
function startCursorLoop() {
  if (cursorTimer) clearInterval(cursorTimer);
  cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    const mascot = getMascotBounds();
    const cx = b.x + mascot.headX;
    const cy = b.y + mascot.headY;
    const inMascot = p.x >= b.x + mascot.ox && p.x <= b.x + mascot.ox + mascot.w &&
                  p.y >= b.y + mascot.oy && p.y <= b.y + mascot.oy + mascot.h;

    const now = Date.now();
    const dt = Math.max(1, now - lastCursor.t);
    const speed = Math.hypot(p.x - lastCursor.x, p.y - lastCursor.y) / dt * 1000; // px/sec
    lastCursor = { x: p.x, y: p.y, t: now };

    // toggle pass-through: opaque only while pointer is on the mascot, dragging, or over the active pomodoro timer (top-right corner)
    let hoveringInteractive = inMascot;
    if (pomo.running) {
      const rx = p.x - b.x;
      const ry = p.y - b.y;
      const { w } = getWindowSize();
      // Pomodoro timer is in top-right: cover range x: w - 90 to w, y: 0 to 35
      if (rx >= w - 90 && rx <= w && ry >= 0 && ry <= 35) {
        hoveringInteractive = true;
      }
    }
    const wantIgnore = !(hoveringInteractive || dragging);
    if (wantIgnore !== lastIgnore) {
      win.setIgnoreMouseEvents(wantIgnore);
      lastIgnore = wantIgnore;
    }
    sendMascot('cursor', { dx: p.x - cx, dy: p.y - cy, hovering: inMascot, speed });
  }, 33);
}

// ---- stretch reminder ----
function startStretchTimer() {
  if (stretchTimer) clearInterval(stretchTimer);
  const ms = Math.max(1, config.stretchIntervalMin) * 60 * 1000;
  stretchTimer = setInterval(() => sendMascot('stretch'), ms);
}

// ---- keyboard kneading + scroll paper ----
function startInputHooks() {
  if (!uiohook) return;
  try {
    uiohook.on('keydown', () => { lastKeydownTs = Date.now(); sendMascot('type'); });
    uiohook.on('wheel', (e) => sendMascot('scroll', { dir: (e && e.rotation < 0) ? -1 : 1 }));
    // Write crash guard BEFORE start() — if start() causes a fatal crash,
    // the flag file persists and we skip uiohook on next launch.
    try { fs.mkdirSync(path.dirname(HOOK_FLAG_PATH), { recursive: true }); } catch {}
    try { fs.writeFileSync(HOOK_FLAG_PATH + '.crashed', 'crashed'); } catch {}
    uiohook.start();
    // start() succeeded — remove the crash flag
    try { fs.unlinkSync(HOOK_FLAG_PATH + '.crashed'); } catch {}
    console.log('[comnyang] uiohook started successfully');
  } catch (e) {
    console.warn('[comnyang] input hook start failed (renderer keydown fallback active):', e.message);
    uiohook = null;
  }
}

// ---- reminders ----
function startReminderTimer() {
  if (reminderTimer) clearInterval(reminderTimer);
  const fired = new Set();
  reminderTimer = setInterval(() => {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const cur = `${hh}:${mm}`;
    const dayKey = d.toDateString();
    for (const r of config.reminders || []) {
      if (r.time === cur) {
        const key = `${r.id}@${dayKey}@${cur}`;
        if (!fired.has(key)) {
          fired.add(key);
          sendMascot('reminder', { text: personalize(r.text) });
        }
      }
    }
  }, 15000);
}
function personalize(text) {
  if (!text) return text;
  return config.userName ? text.replace(/\{name\}/gi, config.userName) : text.replace(/,?\s*\{name\}/gi, '');
}

// ---- pomodoro ----
let pomo = { running: false, phase: 'focus', endTs: 0 };
function pomoStart() {
  pomo.running = true;
  pomo.phase = 'focus';
  pomo.endTs = Date.now() + config.pomodoroFocusMin * 60 * 1000;
  pomoTick();
  if (pomoTimer) clearInterval(pomoTimer);
  pomoTimer = setInterval(pomoTick, 1000);
  refreshTrayMenu();
}
function pomoStop() {
  pomo.running = false;
  if (pomoTimer) { clearInterval(pomoTimer); pomoTimer = null; }
  broadcast('pomodoro', { running: false });
  refreshTrayMenu();
}
function pomoTick() {
  if (!pomo.running) return;
  let remaining = Math.round((pomo.endTs - Date.now()) / 1000);
  if (remaining <= 0) {
    pomo.phase = pomo.phase === 'focus' ? 'break' : 'focus';
    const mins = pomo.phase === 'focus' ? config.pomodoroFocusMin : config.pomodoroBreakMin;
    pomo.endTs = Date.now() + mins * 60 * 1000;
    remaining = mins * 60;
    const who = config.userName ? `, ${config.userName}` : '';
    const msg = pomo.phase === 'break' ? `Break time${who}!` : `Back to focus${who}!`;
    sendMascot('announce', { text: msg, chime: true });
    refreshTrayMenu();
  }
  broadcast('pomodoro', { running: true, phase: pomo.phase, remaining });
}

// ---- agent status (thinking / done) via localhost server + status file ----
let thinkWatchdog = null;
function setAgent(state, assistant) {
  if (!['thinking', 'done', 'idle'].includes(state)) return;
  const activeAssistant = CHARACTERS.find(c => c.id === normalizeAssistantId(assistant || config.assistant))?.label;
  sendMascot('agent', { state, assistant: activeAssistant });
  // watchdog: if a 'thinking' is never followed by done/idle (agent crashed,
  // hook missed), fall back to idle after 12 min so the mascot never gets stuck.
  if (thinkWatchdog) { clearTimeout(thinkWatchdog); thinkWatchdog = null; }
  if (state === 'thinking') thinkWatchdog = setTimeout(() => sendMascot('agent', { state: 'idle' }), 12 * 60 * 1000);
}

// ---- Claude Code integration: install hooks that ping our endpoint ----
// UserPromptSubmit -> /thinking (mascot concentrates) ; Stop/SubagentStop -> /done (hop+chime)
function claudeSettingsPath() { return path.join(os.homedir(), '.claude', 'settings.json'); }
function hookCommand(route) {
  const port = config.agentPort || 7842;
  // node one-liner: fire-and-forget GET, swallow errors, always exit 0. Marker = comnyang-cat
  return `node -e "require('http').get('http://127.0.0.1:${port}/${route}?assistant=claudecode',r=>r.resume()).on('error',()=>{}) /*comnyang-cat*/"`;
}
function connectClaude() {
  const p = claudeSettingsPath();
  let s = {};
  try { s = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { s = {}; }
  if (!s.hooks || typeof s.hooks !== 'object') s.hooks = {};
  const add = (event, route) => {
    const groups = Array.isArray(s.hooks[event]) ? s.hooks[event] : [];
    // drop any prior comnyang entries, then add a fresh one (idempotent)
    const cleaned = groups.filter((g) => !JSON.stringify(g).includes('comnyang-cat'));
    cleaned.push({ hooks: [{ type: 'command', command: hookCommand(route) }] });
    s.hooks[event] = cleaned;
  };
  add('UserPromptSubmit', 'thinking');
  add('Stop', 'done');
  add('SubagentStop', 'done');
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    if (fs.existsSync(p)) fs.copyFileSync(p, p + '.comnyang-backup');
    fs.writeFileSync(p, JSON.stringify(s, null, 2));
    sendMascot('announce', { text: 'Claude Code connected!', chime: true });
    return { ok: true, path: p };
  } catch (e) {
    sendMascot('announce', { text: 'Could not write Claude settings', chime: false });
    return { ok: false, error: e.message };
  }
}
function disconnectClaude() {
  const p = claudeSettingsPath();
  try {
    const s = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (s.hooks) for (const ev of Object.keys(s.hooks)) {
      if (Array.isArray(s.hooks[ev])) s.hooks[ev] = s.hooks[ev].filter((g) => !JSON.stringify(g).includes('comnyang-cat'));
      if (s.hooks[ev].length === 0) delete s.hooks[ev];
    }
    fs.writeFileSync(p, JSON.stringify(s, null, 2));
  } catch {}
}
function startAgentServer() {
  if (agentServer) { try { agentServer.close(); } catch {} agentServer = null; }
  agentServer = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const parts = u.pathname.replace(/^\/+|\/+$/g, '').toLowerCase().split('/');
    const action = parts[0];
    if (['thinking', 'done', 'idle'].includes(action)) {
      const assistant = u.searchParams.get('assistant') || parts[1] || null;
      setAgent(action, assistant);
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`pixel-screen: ${action}${assistant ? ' (' + assistant + ')' : ''}\n`);
    } else if (action === 'muelle') {
      const act = (u.searchParams.get('act') || parts[1] || 'greeting').toLowerCase();
      const provider = u.searchParams.get('provider') || null;
      if (win && !win.isDestroyed()) {
        if (mascotHidden) setMascotHidden(false);
        win.showInactive();
      }
      sendMascot('muelle-act', { act, provider });
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`pixel-screen: muelle ${act}\n`);
    } else if (action === 'character') {
      const id = normalizeAssistantId(u.searchParams.get('id') || parts[1] || '');
      if (id && CHARACTERS.some((c) => c.id === id)) {
        setConfig({ character: id });
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(`pixel-screen: character ${id}\n`);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ character: config.character, characters: CHARACTERS }));
      }
    } else if (action === 'ping') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, character: config.character }));
    } else {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('Pixel Screen agent endpoint. POST/GET /thinking | /done | /idle | /muelle?act=... | /character?id=...\n');
    }
  });
  agentServer.on('error', (e) => console.warn('[comnyang] agent server:', e.message));
  try { agentServer.listen(config.agentPort, '127.0.0.1'); } catch (e) { console.warn(e.message); }

  // A port change only replaces the HTTP listener.
  if (statusWatcher) return;
  // status-file fallback
  try {
    fs.writeFileSync(STATUS_FILE, fs.existsSync(STATUS_FILE) ? fs.readFileSync(STATUS_FILE) : 'idle');
    statusWatcher = fs.watch(STATUS_FILE, { persistent: false }, () => {
      try { setAgent(fs.readFileSync(STATUS_FILE, 'utf8').trim()); } catch {}
    });
  } catch (e) { /* file watch optional */ }
}

// ---- perch on the focused text box (best-effort; needs a real OS text caret,
// e.g. Notepad, search fields, rename boxes. Browsers/Electron render their own
// carets and won't expose one, so the mascot just stays in its corner there). ----
let lastKeydownTs = 0;
let caretProc = null;
let latestCaret = { x: 0, y: 0, h: 16, t: 0 };
let perchActive = false;
let perchTimer = null;

// UI-Automation helper: stream the focused text box rectangle (x,y,w,h physical px).
// Works in browsers, chat inputs, modern Notepad, etc. — far more apps than the
// legacy Win32 caret. Emits "none" when the focused element isn't text-like.
const CARET_PS = [
  '$ErrorActionPreference = "SilentlyContinue"',
  'Add-Type -AssemblyName UIAutomationClient',
  'Add-Type -AssemblyName UIAutomationTypes',
  'while ($true) {',
  '  try {',
  '    $el = [System.Windows.Automation.AutomationElement]::FocusedElement',
  '    if ($el) {',
  '      $ct = $el.Current.ControlType.ProgrammaticName',
  '      if ($ct -match "Edit|Document|ComboBox") {',
  '        $r = $el.Current.BoundingRectangle',
  '        if ($r.Width -gt 0 -and $r.Width -lt 100000) {',
  '          [Console]::Out.WriteLine(("{0},{1},{2},{3}" -f [int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height))',
  '        } else { [Console]::Out.WriteLine("none") }',
  '      } else { [Console]::Out.WriteLine("none") }',
  '    } else { [Console]::Out.WriteLine("none") }',
  '  } catch { [Console]::Out.WriteLine("none") }',
  '  [Console]::Out.Flush()',
  '  Start-Sleep -Milliseconds 200',
  '}'
].join('\n');

function startPerch() {
  if (process.platform !== 'win32' || caretProc) return;
  const tmp = path.join(app.getPath('temp'), 'comnyang-caret.ps1');
  try { fs.writeFileSync(tmp, CARET_PS); } catch {}
  try {
    caretProc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', tmp], { windowsHide: true });
    let bufd = '';
    caretProc.stdout.on('data', (d) => {
      bufd += d.toString();
      let i;
      while ((i = bufd.indexOf('\n')) >= 0) {
        const line = bufd.slice(0, i).trim(); bufd = bufd.slice(i + 1);
        if (!line || line === 'none') continue;
        const p = line.split(',').map(Number);
        if (p.length >= 4 && p.every((n) => !isNaN(n))) latestCaret = { x: p[0], y: p[1], w: p[2], h: p[3] || 20, t: Date.now() };
      }
    });
    caretProc.on('exit', () => { caretProc = null; });
  } catch (e) { console.warn('[comnyang] perch helper failed:', e.message); }
  if (perchTimer) clearInterval(perchTimer);
  perchTimer = setInterval(perchTick, 110);
}
function stopPerch() {
  if (perchTimer) { clearInterval(perchTimer); perchTimer = null; }
  try { if (caretProc) caretProc.kill(); } catch {}
  caretProc = null;
  if (perchActive) { perchActive = false; sendMascot('perch', { on: false }); returnToCorner(); }
}
function returnToCorner() {
  if (win && !win.isDestroyed()) { const p = positionFor(config.corner); win.setPosition(p.x, p.y); }
}
function perchTick() {
  if (!config.perchOnText || !win || win.isDestroyed() || dragging || mascotHidden) return;
  const now = Date.now();
  // perch whenever a text box is focused (fresh box from UIA); un-perch when you leave it
  const fresh = now - latestCaret.t < 1200 && latestCaret.w > 0;
  if (fresh) {
    const { w, h } = getWindowSize();
    const toDip = (x, y) => (screen.screenToDipPoint ? screen.screenToDipPoint({ x, y }) : { x, y });
    const tl = toDip(latestCaret.x, latestCaret.y);
    const br = toDip(latestCaret.x + latestCaret.w, latestCaret.y);
    const boxW = Math.max(8, br.x - tl.x);
    let tx = Math.round(tl.x + boxW / 2 - w / 2);  // centred on the text box
    let ty = Math.round(tl.y - h * 0.82);          // paws resting on the top edge
    const a = screen.getDisplayNearestPoint({ x: Math.round(tl.x), y: Math.round(tl.y) }).workArea;
    tx = Math.max(a.x, Math.min(tx, a.x + a.width - w));
    ty = Math.max(a.y, Math.min(ty, a.y + a.height - h));
    const b = win.getBounds();
    if (Math.abs(b.x - tx) > 3 || Math.abs(b.y - ty) > 3) win.setPosition(tx, ty);
    if (!perchActive) { perchActive = true; sendMascot('perch', { on: true }); }
  } else if (perchActive) {
    perchActive = false; sendMascot('perch', { on: false }); returnToCorner();
  }
}

// ---- hide / show the mascot (remove it from the screen without quitting) ----
let mascotHidden = !!config.hidden;
function setMascotHidden(h) {
  mascotHidden = !!h;
  config.hidden = mascotHidden;
  saveConfig(config);
  if (win && !win.isDestroyed()) {
    if (mascotHidden) win.hide();
    else { ensureVisible(true); }
  }
  if (tray) tray.setToolTip(mascotHidden ? 'Pixel Screen — hidden (click tray to show)' : 'Pixel Screen — desktop companion');
  refreshTrayMenu();
  broadcast('config', config);
}

// ---- always-visible watchdog: keep the mascot on top, on-screen, and shown ----
let visibilityTimer = null;
function isOnScreen(b) {
  return screen.getAllDisplays().some((d) => {
    const wa = d.workArea;
    return b.x < wa.x + wa.width && b.x + b.width > wa.x && b.y < wa.y + wa.height && b.y + b.height > wa.y;
  });
}
function ensureVisible(force) {
  if (!win || win.isDestroyed() || mascotHidden) return;
  if (!win.isVisible()) win.showInactive();
  // keep it pinned above other windows (some apps steal the top spot)
  win.setAlwaysOnTop(true, 'screen-saver');
  // if a monitor was unplugged / the window drifted off every display, snap it back
  const b = win.getBounds();
  if (force || !isOnScreen(b)) {
    const p = positionFor(config.corner);
    win.setPosition(p.x, p.y);
  }
}
function startVisibilityWatchdog() {
  if (visibilityTimer) clearInterval(visibilityTimer);
  visibilityTimer = setInterval(() => ensureVisible(false), 3000);
  screen.on('display-removed', () => ensureVisible(true));
  screen.on('display-metrics-changed', () => ensureVisible(true));
}

// ---- tray ----
function buildTray() {
  tray = new Tray(nativeImage.createFromPath(appIcon).resize({ width: 20 }));
  tray.setToolTip('Pixel Screen — desktop companion');
  tray.on('click', () => {
    setMascotHidden(false);
  });
  tray.on('double-click', () => {
    openSettings();
  });
  refreshTrayMenu();
}
function refreshTrayMenu() {
  const sizes = ['small', 'medium', 'large'];
  const characters = CHARACTERS;
  const menu = Menu.buildFromTemplate([
    { label: 'Pixel Screen — desktop companion', enabled: false },
    { type: 'separator' },
    { label: 'Character', submenu: characters.map((c) => ({ label: c.label, type: 'radio', checked: (config.character) === c.id, click: () => setConfig({ character: c.id }) })) },
    { label: 'Size', submenu: sizes.map((s) => ({ label: s.charAt(0).toUpperCase() + s.slice(1), type: 'radio', checked: (config.size || 'medium') === s, click: () => setConfig({ size: s }) })) },
    {
      label: pomo.running ? `Pomodoro: stop (${pomo.phase})` : 'Pomodoro: start',
      click: () => (pomo.running ? pomoStop() : pomoStart())
    },
    {
      label: 'AI agent reactions',
      submenu: [
        { label: 'Connect Claude Code (auto-react)', click: () => connectClaude() },
        { label: 'Disconnect Claude Code', click: () => disconnectClaude() },
        { type: 'separator' },
        { label: 'Test: Thinking', click: () => setAgent('thinking') },
        { label: 'Test: Done (hop + chime)', click: () => setAgent('done') },
        { label: 'Test: Idle', click: () => setAgent('idle') }
      ]
    },
    { label: 'Sit on my text box (beta)', type: 'checkbox', checked: !!config.perchOnText, click: () => setConfig({ perchOnText: !config.perchOnText }) },
    { label: 'Start on system startup', type: 'checkbox', checked: !!config.startOnLogin, click: () => setConfig({ startOnLogin: !config.startOnLogin }) },
    { label: 'Stretch now', click: () => sendMascot('stretch') },
    { type: 'separator' },
    { label: mascotHidden ? 'Show mascot' : 'Hide mascot', click: () => setMascotHidden(!mascotHidden) },
    { label: 'Settings…', click: openSettings },
    { label: 'Quit Pixel Screen', click: () => { cleanup(); app.quit(); } }
  ]);
  tray.setContextMenu(menu);
}

function setConfig(patch) {
  patch = Object.assign({}, patch || {});
  if (patch.character !== undefined) patch.character = normalizeAssistantId(patch.character);
  if (patch.assistant !== undefined) patch.assistant = normalizeAssistantId(patch.assistant);
  const sizeChanged = patch.size && patch.size !== config.size;
  if (patch.corner || sizeChanged) patch.winX = patch.winY = null;
  config = normalizeConfig({ ...config, ...patch });
  saveConfig(config);
  if (patch.color && tray) tray.setImage(nativeImage.createFromPath(appIcon).resize({ width: 20 }));
  if (win && !win.isDestroyed() && (patch.corner || sizeChanged)) {
    const { w, h } = getWindowSize();
    win.setResizable(true);
    win.setSize(w, h);
    win.setResizable(false);
    const pos = positionFor(config.corner);
    win.setPosition(pos.x, pos.y);
  }
  if (patch.stretchIntervalMin) startStretchTimer();
  if (patch.reminders) startReminderTimer();
  if (patch.agentPort) startAgentServer();
  if ('startOnLogin' in patch) applyLoginItemSettings(config.startOnLogin);
  if ('perchOnText' in patch) { if (config.perchOnText) startPerch(); else stopPerch(); }
  if (patch.hidden !== undefined) {
    setMascotHidden(patch.hidden);
  }
  broadcast('config', config);
  refreshTrayMenu();
}

// ---- settings window ----
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 510, height: 638, useContentSize: true, resizable: false,
    title: 'Pixel Screen', frame: false, icon: appIcon,
    autoHideMenuBar: true, backgroundColor: '#121419',
    webPreferences: { preload: path.join(__dirname, 'settings-preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  settingsWin.removeMenu();
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWin.on('closed', () => { settingsWin = null; });
}

ipcMain.handle('get-characters', () => CHARACTERS);
ipcMain.on('close-settings', () => settingsWin?.close());
ipcMain.handle('get-timer', () => ({ ...pomo, remaining: Math.max(0, Math.round((pomo.endTs - Date.now()) / 1000)) }));
ipcMain.handle('get-config', () => config);
ipcMain.on('set-config', (_e, patch) => setConfig(patch || {}));
ipcMain.on('request-config', () => sendMascot('config', config));
ipcMain.on('drag-start', () => {
  dragging = true;
  if (win && !win.isDestroyed()) {
    win.setResizable(true); // Allow programmatic resizing during drag to prevent DPI scaling lock/glitches
    const b = win.getBounds();
    dragStartWinPos = { x: b.x, y: b.y };
  }
});
ipcMain.on('drag-move', (_e, p) => {
  if (!(dragging && win && !win.isDestroyed() && p && dragStartWinPos)) return;
  const dx = p.x !== undefined ? p.x : (p.dx !== undefined ? p.dx : 0);
  const dy = p.y !== undefined ? p.y : (p.dy !== undefined ? p.dy : 0);
  const { w, h } = getWindowSize();
  const a = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  // clamp so the mascot can never be dragged fully off-screen and lost
  const nx = Math.max(a.x - w + 48, Math.min(dragStartWinPos.x + dx, a.x + a.width - 48));
  const ny = Math.max(a.y, Math.min(dragStartWinPos.y + dy, a.y + a.height - 48));
  // Use setBounds to enforce size AND position simultaneously, preventing DPI-induced window growth
  win.setBounds({
    x: Math.round(nx),
    y: Math.round(ny),
    width: w,
    height: h
  });
});
ipcMain.on('drag-end', () => {
  dragging = false;
  if (win && !win.isDestroyed()) {
    const b = win.getBounds();
    config.winX = b.x;
    config.winY = b.y;
    saveConfig(config);
    // Re-assert correct size and restore resizable status
    const sz = config.size || 'medium';
    const ew = sz === 'small' ? 120 : sz === 'large' ? 240 : 180;
    const eh = sz === 'small' ? 160 : sz === 'large' ? 320 : 240;
    win.setBounds({ x: b.x, y: b.y, width: ew, height: eh });
    win.setResizable(false);
  }
  dragStartWinPos = null;
});
ipcMain.on('reset-position', () => {
  config.winX = null; config.winY = null;
  saveConfig(config);
  if (win && !win.isDestroyed()) {
    const pos = positionFor(config.corner);
    win.setPosition(pos.x, pos.y);
  }
});
ipcMain.on('hide-mascot', () => {
  setMascotHidden(true);
});
ipcMain.on('resize-window', (_e, p) => {
  if (win && !win.isDestroyed() && p && p.w && p.h) {
    win.setResizable(true);
    win.setSize(p.w, p.h);
    win.setResizable(false);
    const pos = positionFor(config.corner);
    win.setPosition(pos.x, pos.y);
  }
});
ipcMain.on('pomodoro-toggle', () => (pomo.running ? pomoStop() : pomoStart()));
ipcMain.on('show-context-menu', (event) => {
  const menu = Menu.buildFromTemplate([
    {
      label: pomo.running ? `Pomodoro: stop (${pomo.phase})` : 'Pomodoro: start',
      click: () => (pomo.running ? pomoStop() : pomoStart())
    },
    { type: 'separator' },
    { label: mascotHidden ? 'Show Pixel Screen' : 'Hide Pixel Screen', click: () => setMascotHidden(!mascotHidden) },
    { label: 'Settings…', click: openSettings },
    { type: 'separator' },
    { label: 'Quit Pixel Screen', click: () => { cleanup(); app.quit(); } }
  ]);
  const browserWindow = BrowserWindow.fromWebContents(event.sender);
  if (browserWindow) {
    menu.popup({ window: browserWindow });
  }
});

function cleanup() {
  for (const t of [cursorTimer, stretchTimer, reminderTimer, pomoTimer, visibilityTimer]) if (t) clearInterval(t);
  try { if (uiohook) uiohook.stop(); } catch {}
  try { if (agentServer) agentServer.close(); } catch {}
  stopPerch();
  try { globalShortcut.unregisterAll(); } catch {}
}

app.on('second-instance', () => {
  if (win && !win.isDestroyed()) {
    win.showInactive();
    sendMascot('announce', { text: "I'm already here!", chime: true });
  }
  openSettings();
});
app.whenReady().then(() => {
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  applyLoginItemSettings(config.startOnLogin);
  createWindow();
  buildTray();
  startCursorLoop();
  startStretchTimer();
  startReminderTimer();
  startInputHooks();
  startAgentServer();
  if (config.perchOnText) startPerch();
  startVisibilityWatchdog();
  
  try {
    globalShortcut.register('CommandOrControl+/', cycleCharacter);
  } catch (e) {
    console.warn('[comnyang] failed to register global shortcut:', e.message);
  }
});
app.on('window-all-closed', () => { /* keep running in tray */ });
app.on('before-quit', cleanup);
