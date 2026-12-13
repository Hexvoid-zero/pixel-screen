'use strict';

// ===========================================================================
// Pixel Screen renderer — TRUE pixel art on a 60x80 grid with a white outline,
// blitted to the window with nearest-neighbour scaling so it is NEVER blurry.
// ===========================================================================

const GW = 60, GH = 80;                 // logical pixel grid (matches main.js units)
const ANCHOR = { gx: 30, gy: 70 };       // transform pivot (bottom-centre of sprite)

const display = document.getElementById('sprite');
const dctx = display.getContext('2d');
const bubbleEl = document.getElementById('bubble');
const noteEl = document.getElementById('note');
const timerEl = document.getElementById('timer');

// offscreen sprite buffer at high resolution
const buf = document.createElement('canvas');
buf.width = GW * 4; buf.height = GH * 4;
const bctx = buf.getContext('2d');
bctx.scale(4, 4);

const codexImg = new Image();
codexImg.src = 'codex.png';


window.addEventListener('error', (e) => { window.__spriteError = `${e.message} @ ${(e.filename || '').split('/').pop()}:${e.lineno}`; });

let K = 1; // display pixels per grid pixel (render 1:1 at logical GWxGH, scale via CSS)
function resize() {
  const dpr = window.devicePixelRatio || 1;
  display.width = display.clientWidth * dpr;
  display.height = display.clientHeight * dpr;
  K = display.width / GW;
  dctx.imageSmoothingEnabled = false;
}
window.addEventListener('resize', resize);

const api = (window.companion && typeof window.companion.onConfig === 'function') ? window.companion : {
  onCursor() {}, onType() {}, onScroll() {}, onStretch() {}, onConfig() {},
  onAgent() {}, onPomodoro() {}, onReminder() {}, onAnnounce() {}, onPerch() {}, onMuelleAct() {},
  requestConfig() {}, dragStart() {}, dragMove() {}, dragEnd() {}, resizeWindow() {},
  showContextMenu() {}
};

const OUTLINE = '#ffffff';

// ---- live state ----
let cfg = { size: 'medium', character: 'claudecode', assistant: 'claude', fixedMessage: '', userName: '', soundEnabled: true };
let cursor = { dx: 0, dy: 0, hovering: false, speed: 0 };
let pupil = { x: 0, y: 0 };
let lastType = -9999, keyTimes = [], heat = 0;
let hoverStart = 0, delighted = false;
let stretchStart = 0; const STRETCH_MS = 3400;
let jumpStart = 0; const JUMP_MS = 760;
let agentState = 'idle', agentLabel = 'Agent';
let agentDoneStart = 0; const AGENT_DONE_MS = 1200;
let perched = false;
let huntUntil = 0;
let lastScroll = -9999, paperLen = 0, paperTarget = 0;
let dragging = false, grab = { x: 0, y: 0 }, lastDrag = { x: 0, y: 0, t: 0 };
let dragVX = 0, dragVY = 0, shake = 0, lastVXSign = 0;
let hearts = [], lastHeart = 0, steam = [], lastSteam = 0;
let pomo = { running: false, phase: 'focus', remaining: 0 };
let bubbleText = '', bubbleUntil = 0;
let NOW = 0;
let lastActivity = 0;   // timestamp of last mouse-near / key / scroll event
let zzs = [];           // floating z particles
let lastZ = 0;
function sleepAfterMs() { return Math.max(10000, (cfg.sleepDelayMin || 1) * 60 * 1000); }
function normalizeAssistantId(id) {
  let v = String(id || '').trim().toLowerCase();
  if (v === 'preplexity') v = 'perplexity';
  if (v === 'aider') v = 'chatgpt';
  if (v === 'claude-code') v = 'claudecode';
  return v;
}
function normalizeConfig(c) {
  const out = Object.assign({}, c || {});
  out.character = normalizeAssistantId(out.character) || 'claudecode';
  out.assistant = normalizeAssistantId(out.assistant) || 'claude';
  return out;
}

api.onConfig((c) => { cfg = normalizeConfig(c); applySizeClass(); });
api.onCursor((d) => { cursor = d; if (d.hovering || d.speed > 400) lastActivity = NOW; });
api.onType(() => { lastType = performance.now(); keyTimes.push(performance.now()); lastActivity = NOW; });
api.onScroll(() => { lastScroll = performance.now(); paperTarget = Math.min(34, paperTarget + 8); lastActivity = NOW; });
api.onStretch(() => { stretchStart = performance.now(); announce(nameIn('Stretch time{n}!'), true); });
api.onAgent((d) => {
  lastActivity = NOW;
  agentLabel = d.assistant || 'Agent';
  if (d.state === 'thinking') { agentState = 'thinking'; agentDoneStart = 0; }
  else if (d.state === 'done') {
    agentState = 'idle';
    agentDoneStart = performance.now();
    announce('Task complete', true);
  }
  else { agentState = 'idle'; agentDoneStart = 0; }
});
api.onPomodoro((d) => { pomo = d.running ? d : { running: false, phase: 'focus', remaining: 0 }; });
timerEl.addEventListener('click', (e) => {
  e.stopPropagation();
  if (typeof api.togglePomodoro === 'function') api.togglePomodoro();
});
api.onReminder((d) => announce(d.text || 'Reminder', true));
api.onAnnounce((d) => announce(d.text, !!d.chime));
api.onPerch((d) => { perched = !!(d && d.on); });
api.onMuelleAct((d) => {
  const act = String((d && d.act) || 'greeting').toLowerCase();
  const provider = d && d.provider ? String(d.provider) : '';
  const now = performance.now();
  lastActivity = now;

  const burstHearts = (count = 3) => {
    for (let i = 0; i < count; i++) {
      setTimeout(() => {
        hearts.push({ x: 30 + (Math.random() * 18 - 9), y: 14, born: performance.now() });
      }, i * 240);
    }
  };
  const burstSteam = (count = 3) => {
    for (let i = 0; i < count; i++) {
      setTimeout(() => {
        steam.push({ x: 30 + [-9, 0, 9][i % 3], y: 12, born: performance.now() });
      }, i * 240);
    }
  };
  const burstZzz = (count = 3) => {
    for (let i = 0; i < count; i++) {
      setTimeout(() => {
        zzs.push({ x: 38 + i * 2, y: 14, born: performance.now(), size: 1 + (i % 3) });
      }, i * 380);
    }
  };
  const multiHop = (count = 2) => {
    for (let i = 0; i < count; i++) {
      setTimeout(() => { jumpStart = performance.now(); }, i * 620);
    }
  };

  switch (act) {
    case 'fresh':
      multiHop(3);
      burstHearts(4);
      announce(provider ? `${provider} plan reset!` : 'AI plan reset!', true);
      break;
    case 'nervous':
      shake = 0.85;
      burstSteam(3);
      announce(provider ? `${provider} over 90%!` : 'AI usage over 90%!', false);
      break;
    case 'exhausted':
      burstZzz(3);
      announce(provider ? `${provider} limit reached` : 'AI limit reached (100%)', false);
      break;
    case 'charging':
      multiHop(2);
      burstHearts(3);
      announce('Charging! ⚡', true);
      break;
    case 'unplugged':
      jumpStart = now;
      announce('On battery 🔋', false);
      break;
    case 'sleepy':
      burstZzz(3);
      announce('Energy saver on…', false);
      break;
    case 'battery_low':
      shake = 0.9;
      burstSteam(2);
      announce('Battery low! ⚡', true);
      break;
    case 'battery_full':
      multiHop(2);
      burstHearts(4);
      announce('Battery 100% full! ✨', true);
      break;
    case 'offline':
      shake = 0.7;
      burstSteam(2);
      announce('Offline…', false);
      break;
    case 'online':
      multiHop(2);
      burstHearts(2);
      announce('Back online! 🌐', true);
      break;
    case 'greeting':
      multiHop(2);
      burstHearts(3);
      announce(nameIn('Welcome back{n}!'), true);
      break;
    case 'tidy':
      multiHop(2);
      burstHearts(3);
      announce('All tidy! ✨', true);
      break;
    case 'updated':
      multiHop(3);
      burstHearts(5);
      announce('Muelle updated! 🎉', true);
      break;
    case 'rest':
      stretchStart = now;
      announce(nameIn('Stretch time{n}!'), true);
      break;
    default:
      jumpStart = now;
      burstHearts(2);
      announce('Hello!', true);
      break;
  }
});
api.requestConfig();

function applySizeClass() { document.body.className = 'size-' + (cfg.size || 'medium'); }
function nameIn(t) { return cfg.userName ? t.replace(/\{n\}/g, `, ${cfg.userName}`) : t.replace(/\{n\}/g, ''); }
function announce(text, withChime) { bubbleText = text; bubbleUntil = NOW + 2600; if (withChime) chime(); }

// ---- chime (WebAudio) ----
let actx = null;
function chime() {
  if (!cfg.soundEnabled) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(660, t);
    o.frequency.setValueAtTime(990, t + 0.10);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);
    o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + 0.38);
  } catch {}
}

// ---- drag (renderer moves the window; enables mochi + shake) ----
display.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return; // Only drag on left-click
  dragging = true; grab = { x: e.screenX, y: e.screenY }; // screen-space anchor → true delta
  lastDrag = { x: e.screenX, y: e.screenY, t: performance.now() };
  display.classList.add('grabbing'); api.dragStart();
  if (actx && actx.state === 'suspended') actx.resume();
});
window.addEventListener('mousemove', (e) => {
  if (!dragging) return;
  api.dragMove(e.screenX - grab.x, e.screenY - grab.y);
  const t = performance.now(), dt = Math.max(1, t - lastDrag.t);
  dragVX = (e.screenX - lastDrag.x) / dt * 1000;
  dragVY = (e.screenY - lastDrag.y) / dt * 1000;
  const sign = Math.sign(dragVX);
  if (sign && lastVXSign && sign !== lastVXSign && Math.abs(dragVX) > 300) shake = Math.min(1, shake + 0.55);
  if (sign) lastVXSign = sign;
  lastDrag = { x: e.screenX, y: e.screenY, t };
});
window.addEventListener('mouseup', () => {
  if (!dragging) return;
  dragging = false; dragVX = 0; dragVY = 0; display.classList.remove('grabbing'); api.dragEnd();
});
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  api.showContextMenu();
});

// ---- pixel helpers (operate on the 60x80 buffer; all integer = crisp) ----
function px(x, y, c) { bctx.fillStyle = c; bctx.fillRect(x | 0, y | 0, 1, 1); }
function rect(x, y, w, h, c) { bctx.fillStyle = c; bctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); }
function disc(cx, cy, rx, ry, c) {
  bctx.fillStyle = c;
  const y0 = Math.floor(cy - ry), y1 = Math.ceil(cy + ry);
  for (let y = y0; y <= y1; y++) {
    const t = (y + 0.5 - cy) / ry; if (t < -1 || t > 1) continue;
    const half = Math.floor(Math.sqrt(Math.max(0, 1 - t * t)) * rx + 0.5);
    bctx.fillRect(Math.round(cx - half), y, half * 2, 1);
  }
}
function hexRgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }

function drawPixelZ(x, y, size, color) {
  bctx.fillStyle = color;
  const hx = Math.round(x);
  const hy = Math.round(y);
  if (size === 1) {
    bctx.fillRect(hx - 1, hy - 1, 3, 1);
    bctx.fillRect(hx,     hy,     1, 1);
    bctx.fillRect(hx - 1, hy + 1, 3, 1);
  } else if (size === 2) {
    bctx.fillRect(hx - 2, hy - 2, 4, 1);
    bctx.fillRect(hx,     hy - 1, 1, 1);
    bctx.fillRect(hx - 1, hy,     1, 1);
    bctx.fillRect(hx - 2, hy + 1, 4, 1);
  } else {
    bctx.fillRect(hx - 2, hy - 2, 5, 1);
    bctx.fillRect(hx + 1, hy - 1, 1, 1);
    bctx.fillRect(hx,     hy,     1, 1);
    bctx.fillRect(hx - 1, hy + 1, 1, 1);
    bctx.fillRect(hx - 2, hy + 2, 5, 1);
  }
}

function drawZzzLogical() {
  const sleeping = (NOW - lastActivity) > sleepAfterMs();
  if (!sleeping) { zzs = []; lastZ = 0; return; }
  if (NOW - lastZ > 1600) {
    const idx = zzs.length;
    zzs.push({ x: 38 + idx * 2, y: 14, born: NOW, size: 1 + (idx % 3) });
    lastZ = NOW;
    if (zzs.length > 4) zzs.shift();
  }
  for (const z of zzs) {
    const age = NOW - z.born;
    const life = 3200;
    if (age > life) continue;
    z.y -= 0.05;
    const alpha = age < 400 ? age / 400 : Math.max(0, 1 - (age - 400) / (life - 400));
    bctx.save();
    bctx.globalAlpha = alpha * 0.85;
    drawPixelZ(z.x, z.y, z.size, '#8ab4d8');
    bctx.restore();
  }
}

function drawHeartsLogical() {
  if (delighted && NOW - lastHeart > 520) { hearts.push({ x: 30 + (Math.random() * 16 - 8), y: 14, born: NOW }); lastHeart = NOW; }
  hearts = hearts.filter((h) => NOW - h.born < 1500);
  for (const h of hearts) {
    h.y -= 0.12;
    bctx.save();
    bctx.globalAlpha = Math.max(0, 1 - (NOW - h.born) / 1500);
    bctx.fillStyle = '#ff6b8a';
    const hx = Math.round(h.x);
    const hy = Math.round(h.y);
    bctx.fillRect(hx - 1, hy - 2, 1, 1);
    bctx.fillRect(hx + 1, hy - 2, 1, 1);
    bctx.fillRect(hx - 2, hy - 1, 5, 1);
    bctx.fillRect(hx - 2, hy,     5, 1);
    bctx.fillRect(hx - 1, hy + 1, 3, 1);
    bctx.fillRect(hx,     hy + 2, 1, 1);
    bctx.restore();
  }
}

function drawSteamLogical() {
  if (heat > 0.5 && NOW - lastSteam > 300) { steam.push({ x: 30 + [-9, 0, 9][Math.floor(NOW / 300) % 3], y: 12, born: NOW }); lastSteam = NOW; }
  steam = steam.filter((s) => NOW - s.born < 1000);
  for (const s of steam) {
    const e = (NOW - s.born) / 1100;
    s.y -= 0.15;
    bctx.save();
    bctx.globalAlpha = (1 - e) * 0.45;
    const r = 2.0 + e * 2.5;
    disc(s.x, s.y, r, r, '#e9eef2');
    bctx.restore();
  }
}

let doneParticles = [], lastDoneParticleSpawn = 0;
function drawDoneParticlesLogical() {
  const isDone = agentDoneStart > 0 && (NOW - agentDoneStart) < AGENT_DONE_MS;
  if (!isDone) {
    doneParticles = [];
    return;
  }
  const char = cfg.character || 'claudecode';
  if (NOW - lastDoneParticleSpawn > 120) {
    lastDoneParticleSpawn = NOW;
    if (char === 'claudecode') {
      doneParticles.push({
        x: 18 + Math.random() * 24,
        y: 60,
        vx: (Math.random() - 0.5) * 0.4,
        vy: -0.6 - Math.random() * 0.4,
        born: NOW,
        life: 700,
        type: 'checkmark',
        color: '#E8956F'
      });
    } else if (char === 'claude') {
      doneParticles.push({
        x: 30,
        y: 40,
        born: NOW,
        life: 800,
        radius: 2,
        maxRadius: 24,
        type: 'circle_wave',
        color: '#D97757'
      });
    } else if (char === 'chatgpt') {
      doneParticles.push({
        x: 30 + (Math.random() - 0.5) * 20,
        y: 45 + (Math.random() - 0.5) * 20,
        vx: (Math.random() - 0.5) * 0.8,
        vy: (Math.random() - 0.5) * 0.8,
        born: NOW,
        life: 600,
        type: 'sparkle',
        color: '#10a37f'
      });
    } else if (char === 'ollama') {
      doneParticles.push({
        x: 30 + (Math.random() - 0.5) * 16,
        y: 30,
        vx: 0,
        vy: -0.5 - Math.random() * 0.3,
        born: NOW,
        life: 800,
        type: 'bubble',
        color: '#ffffff'
      });
    } else if (char === 'copilot') {
      doneParticles.push({
        x: 15 + Math.random() * 30,
        y: 50,
        vx: (Math.random() - 0.5) * 0.3,
        vy: -0.5 - Math.random() * 0.4,
        born: NOW,
        life: 800,
        type: 'binary',
        text: Math.random() < 0.5 ? '0' : '1',
        color: '#a066ff'
      });
    } else if (char === 'gemini') {
      const colors = ['#4285F4', '#FBBC05'];
      const flareColor = colors[Math.floor(Math.random() * colors.length)];
      doneParticles.push({ x: 30, y: 44, vx: 0.8, vy: 0, born: NOW, life: 500, type: 'flare', color: flareColor });
      doneParticles.push({ x: 30, y: 44, vx: -0.8, vy: 0, born: NOW, life: 500, type: 'flare', color: flareColor });
      doneParticles.push({ x: 30, y: 44, vx: 0, vy: 0.8, born: NOW, life: 500, type: 'flare', color: flareColor });
      doneParticles.push({ x: 30, y: 44, vx: 0, vy: -0.8, born: NOW, life: 500, type: 'flare', color: flareColor });
    } else if (char === 'openclaw') {
      doneParticles.push({
        x: 10 + Math.random() * 40,
        y: 65,
        vx: (Math.random() - 0.5) * 0.5,
        vy: -0.7 - Math.random() * 0.5,
        born: NOW,
        life: 750,
        type: 'bubble',
        color: '#ff4d4d'
      });
    } else if (char === 'antigravity') {
      const hasPlanets = doneParticles.some(p => p.type === 'planet');
      if (!hasPlanets) {
        doneParticles.push({
          type: 'planet',
          radius: 10,
          speed: 0.008,
          angle: 0,
          color: '#00ffff',
          born: NOW,
          life: AGENT_DONE_MS
        });
        doneParticles.push({
          type: 'planet',
          radius: 14,
          speed: -0.006,
          angle: Math.PI,
          color: '#ffaa66',
          born: NOW,
          life: AGENT_DONE_MS
        });
        doneParticles.push({
          type: 'planet',
          radius: 18,
          speed: 0.004,
          angle: Math.PI * 0.5,
          color: '#50e488',
          born: NOW,
          life: AGENT_DONE_MS
        });
      }
    } else if (char === 'perplexity') {
      doneParticles.push({
        x: 30,
        y: 49,
        born: NOW,
        life: 950,
        radius: 3,
        maxRadius: 28,
        type: 'hex_wave',
        color: '#50e488'
      });
    } else if (char === 'vscode') {
      doneParticles.push({
        x: 15 + Math.random() * 30,
        y: 32 + Math.random() * 30,
        vx: (Math.random() - 0.5) * 0.6,
        vy: -0.4 - Math.random() * 0.4,
        born: NOW,
        life: 600,
        type: 'sparkle',
        color: '#3fa9f5'
      });
    } else if (char === 'codex') {
      doneParticles.push({
        x: 16 + Math.random() * 28,
        y: 34 + Math.random() * 28,
        vx: (Math.random() - 0.5) * 0.4,
        vy: -0.6 - Math.random() * 0.4,
        born: NOW,
        life: 700,
        type: 'bubble',
        color: '#ffffff'
      });
    } else if (char === 'codewiki') {
      const colors = ['#F44844', '#6BB648', '#037AF0', '#E7AB26'];
      doneParticles.push({
        x: 15 + Math.random() * 30,
        y: 32 + Math.random() * 30,
        vx: (Math.random() - 0.5) * 0.6,
        vy: -0.4 - Math.random() * 0.4,
        born: NOW,
        life: 600,
        type: 'sparkle',
        color: colors[Math.floor(Math.random() * colors.length)]
      });
    }
  }

  doneParticles = doneParticles.filter(p => NOW - p.born < p.life);
  for (const p of doneParticles) {
    const age = NOW - p.born;
    const f = age / p.life;
    p.x += p.vx || 0;
    p.y += p.vy || 0;
    bctx.save();
    bctx.globalAlpha = Math.max(0, 1 - f);
    if (p.type === 'checkmark') {
      bctx.fillStyle = p.color;
      const hx = Math.round(p.x);
      const hy = Math.round(p.y);
      px(hx, hy, p.color);
      px(hx - 1, hy - 1, p.color);
      px(hx + 1, hy - 1, p.color);
      px(hx + 2, hy - 2, p.color);
      px(hx + 3, hy - 3, p.color);
    } else if (p.type === 'sparkle') {
      bctx.fillStyle = p.color;
      const hx = Math.round(p.x);
      const hy = Math.round(p.y);
      px(hx, hy, p.color);
      px(hx - 1, hy, p.color);
      px(hx + 1, hy, p.color);
      px(hx, hy - 1, p.color);
      px(hx, hy + 1, p.color);
    } else if (p.type === 'bubble') {
      const hx = Math.round(p.x);
      const hy = Math.round(p.y);
      disc(hx, hy, 1.5, 1.5, p.color);
    } else if (p.type === 'binary') {
      bctx.fillStyle = p.color;
      bctx.font = "6px monospace";
      bctx.fillText(p.text, Math.round(p.x), Math.round(p.y));
    } else if (p.type === 'circle_wave') {
      const rad = p.radius + f * (p.maxRadius - p.radius);
      bctx.strokeStyle = p.color;
      bctx.lineWidth = 1;
      bctx.beginPath();
      bctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      bctx.stroke();
    } else if (p.type === 'hex_wave') {
      const rad = p.radius + f * (p.maxRadius - p.radius);
      bctx.strokeStyle = p.color;
      bctx.lineWidth = 1;
      bctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const angle = (i * Math.PI) / 3 + f * 0.8;
        const hx = p.x + Math.cos(angle) * rad;
        const hy = p.y + Math.sin(angle) * rad;
        if (i === 0) bctx.moveTo(hx, hy);
        else bctx.lineTo(hx, hy);
      }
      bctx.closePath();
      bctx.stroke();
    } else if (p.type === 'flare') {
      bctx.strokeStyle = p.color;
      bctx.lineWidth = 1;
      bctx.beginPath();
      bctx.moveTo(p.x, p.y);
      bctx.lineTo(p.x - p.vx * 3, p.y - p.vy * 3);
      bctx.stroke();
    } else if (p.type === 'planet') {
      const pProgress = (NOW - agentDoneStart) / AGENT_DONE_MS;
      const oy = -pProgress * 15;
      const cx = 30;
      const cy = 49 + oy;
      p.angle += p.speed * 16;
      const px_x = cx + Math.cos(p.angle) * p.radius;
      const px_y = cy + Math.sin(p.angle) * p.radius * 0.4;
      px(Math.round(px_x), Math.round(px_y), p.color);
    }
    bctx.restore();
  }
}

let codeParticles = [];
function spawnCodeParticle(char) {
  const now = performance.now();
  let text = '';
  let color = '#ffffff';
  if (char === 'claude' || char === 'claudecode') {
    const words = ['</>', 'git', 'npm', 'run', 'code', 'deploy', 'fix', 'bug'];
    text = words[Math.floor(Math.random() * words.length)];
    color = '#E8956F';
  } else if (char === 'chatgpt') {
    text = Math.random() > 0.5 ? '1' : '0';
    color = '#ffffff';
  } else if (char === 'ollama') {
    const words = ['run', 'llama', 'prompt', 'api', 'model'];
    text = words[Math.floor(Math.random() * words.length)];
    color = '#CCCCCC';
  } else if (char === 'copilot') {
    const words = ['{ }', '[ ]', '=>', 'func', 'class', 'import'];
    text = words[Math.floor(Math.random() * words.length)];
    color = '#A371F7';
  } else if (char === 'gemini') {
    text = Math.random() > 0.5 ? '✦' : '✧';
    color = '#FFD700';
  } else if (char === 'openclaw') {
    const words = ['claw', 'pinch', 'red', 'rust', 'git', 'run'];
    text = words[Math.floor(Math.random() * words.length)];
    color = '#ff5050';
  } else if (char === 'antigravity') {
    const words = ['anti', 'grav', 'float', 'orbit', 'A', 'space'];
    text = words[Math.floor(Math.random() * words.length)];
    color = '#3392ef';
  }
  
  codeParticles.push({
    x: 15 + Math.random() * 30,
    y: 45,
    text,
    color,
    born: now,
    vy: -0.7 - Math.random() * 0.7,
    vx: (Math.random() - 0.5) * 0.4
  });
}

function drawCodeParticles() {
  const now = performance.now();
  codeParticles = codeParticles.filter(p => now - p.born < 1200);
  bctx.save();
  bctx.font = '6px monospace';
  bctx.textAlign = 'center';
  for (const p of codeParticles) {
    p.x += p.vx;
    p.y += p.vy;
    const age = now - p.born;
    bctx.globalAlpha = Math.max(0, 1 - age / 1200);
    bctx.fillStyle = p.color;
    bctx.fillText(p.text, p.x, p.y);
  }
  bctx.restore();
}

// ---- build the sprite into the buffer for the current frame ----
function buildSprite(face, pawMode, t, st) {
  bctx.save();
  bctx.setTransform(1, 0, 0, 1, 0, 0);
  bctx.clearRect(0, 0, buf.width, buf.height);
  bctx.restore();
  const char = cfg.character || 'claudecode';
  switch (char) {
    case 'claudecode': buildClaudeCodeBody(face, pawMode, t, st); break;
    case 'claude':     buildClaudeBody(face, pawMode, t, st); break;
    case 'chatgpt':    buildChatGPTBody(face, pawMode, t, st); break;
    case 'ollama':  buildOllamaBody(face, pawMode, t, st); break;
    case 'copilot': buildCopilotBody(face, pawMode, t, st); break;
    case 'gemini':  buildGeminiBody(face, pawMode, t, st); break;
    case 'openclaw': buildOpenClawBody(face, pawMode, t, st); break;
    case 'antigravity': buildAntigravityBody(face, pawMode, t, st); break;
    case 'perplexity': buildPerplexityBody(face, pawMode, t, st); break;
    case 'vscode': buildVSCodeBody(face, pawMode, t, st); break;
    case 'codex': buildCodexBody(face, pawMode, t, st); break;
    case 'codewiki': buildCodeWikiBody(face, pawMode, t, st); break;
    default:        buildClaudeCodeBody(face, pawMode, t, st); break;
  }
  if (heat > 0.4) {
    bctx.save();
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.globalCompositeOperation = 'source-atop';
    const intensity = (heat - 0.4) / 0.6;
    const tintOpacity = Math.min(0.65, intensity * 0.45);
    bctx.fillStyle = `rgba(218, 0, 0, ${tintOpacity})`;
    bctx.fillRect(0, 0, buf.width, buf.height);
    bctx.restore();
  }
  applyOutline();
  if (pawMode === 'drum') {
    if (Math.random() < 0.25) spawnCodeParticle(char);
  }
  drawCodeParticles();
  drawZzzLogical();
  drawHeartsLogical();
  drawSteamLogical();
  drawDoneParticlesLogical();
}

function charThinkBubble(t) {
  disc(43, 18, 2, 2, '#e2e6f5'); disc(48, 12, 2, 2, '#e2e6f5'); disc(53, 6, 3, 3, '#dde2f2');
  const d = Math.floor(t / 380) % 4;
  if (d >= 1) px(51, 6, '#3a3a58'); if (d >= 2) px(53, 6, '#3a3a58'); if (d >= 3) px(55, 6, '#3a3a58');
}

// ===========================================================================
// CLAUDE — orange/terracotta sunburst logo matching the reference picture
// ===========================================================================
const CLAUDE_PALETTE = ['#00000000', '#AA6149', '#C26C50', '#7C4B3A', '#654034', '#362A25', '#D97757', '#4D352C', '#935641'];
const CLAUDE_SPRITE = [
  "0000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000",
  "0000000000000123000000045000000000000000000",
  "0000000000003666700000462000000000000000000",
  "0000000000003666800000266000000000000000000",
  "0000000000005666250000266000004400000000000",
  "0000000000000466680000668000016640000000000",
  "0000000000000516620000668000166680000000000",
  "0000000762300076664005664003666670000000000",
  "0000000366630001662004665076666100000000000",
  "0000000566662505666804660566661000000000000",
  "0000000052666240866203680166665000000000000",
  "0000000005366623566688681666670000000000000",
  "0000000000072666216628666666300000000000000",
  "0000000000005366666662666662000005540000000",
  "0000000000000052666666666667573166662000000",
  "0000055500000005366666666666666666624000000",
  "0000066662221183486666666666666233500000000",
  "0000041226666666666666666621370000000000000",
  "0000000000055557736666666621888834450000000",
  "0000000000000005366666666681666666623000000",
  "0000000000000536668266666620548166662000000",
  "0000000000003666271616666662500057330000000",
  "0000000000516663016246266626250000000000000",
  "0000000003666270466736416688625000000000000",
  "0000000086663007664086756627362700000000000",
  "0000000042150002610026503661036230000000000",
  "0000000000000016200066505166305224000000000",
  "0000000000000366700466000566250588000000000",
  "0000000000007667000462000036610000000000000",
  "0000000000002640000861000051610000000000000",
  "0000000000004400000268000005870000000000000",
  "0000000000000000000668000000000000000000000",
  "0000000000000000000327000000000000000000000",
  "0000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000",
];

function buildClaudeBody(face, pawMode, t, st) {
  const startX = 8;
  let startY = 18;
  if (pawMode === 'drum' || pawMode === 'knead') {
    startY += Math.round(Math.sin(t / 80) * 1.5);
  }
  for (let y = 0; y < 45; y++) {
    const row = CLAUDE_SPRITE[y];
    for (let x = 0; x < 43; x++) {
      const idx = Number(row[x]);
      if (idx > 0) {
        const color = CLAUDE_PALETTE[idx];
        px(startX + x, startY + y, color);
      }
    }
  }
  if (face === 'thinking') {
    charThinkBubble(t);
  }
}

// ===========================================================================
// CLAUDE CODE — blocky orange mascot matching the reference pixel art
// ===========================================================================
function buildClaudeCodeBody(face, pawMode, t, st) {
  const body = '#D97757'; // Claude orange
  const eyeCol = '#000000'; // black eyes

  const scale = 3;
  let startX = 8;
  let startY = 46;

  const isDone = agentDoneStart > 0 && (t - agentDoneStart) < AGENT_DONE_MS;

  if (isDone) {
    startX = 13;
    startY += Math.round(Math.sin(t / 50) * 1.5);
  } else if (pawMode === 'drum') {
    startX = 13; // Shift right so the laptop fits on the screen without clipping the right arm/outline
    startY += Math.round(Math.sin(t / 80) * 1.5); // Bobbing animation

    // Draw detailed laptop on the left
    // Lid back (3 pixels wide, 12 pixels high)
    rect(startX - 12, startY + 2, 3, 12, '#333538');
    // Glowing orange logo on the back of the laptop lid
    px(startX - 12, startY + 7, '#d97757');

    // Bezel (2 pixels wide, 10 pixels high)
    rect(startX - 9, startY + 3, 2, 10, '#101216');
    // Screen dark screen base (1 pixel wide, 8 pixels high)
    rect(startX - 8, startY + 4, 1, 8, '#202226');
    
    // Screen close button (red dot)
    px(startX - 8, startY + 4, '#ff5f56');
    // Screen code lines (glowing pixels representing active code terminal)
    rect(startX - 8, startY + 6, 1, 2, '#50e488');
    rect(startX - 8, startY + 9, 1, 2, '#ffaa66');
    // Blinking cursor
    px(startX - 8, startY + 11, (Math.floor(t / 200) % 2 === 0) ? '#80d5ff' : '#202226');

    // Laptop base (12 pixels wide, 3 pixels high)
    rect(startX - 12, startY + 14, 12, 3, '#333538');
    // Dark keyboard tray
    rect(startX - 9, startY + 15, 7, 1, '#1e1f22');
    // Spacebar
    rect(startX - 8, startY + 15, 2, 1, '#50e488');
    // Trackpad
    rect(startX - 5, startY + 15, 3, 1, '#4e5058');
    // Emerald status power LED (1 pixel)
    const ledColor = (Math.floor(t / 300) % 2 === 0) ? '#50c878' : '#2bbb60';
    px(startX - 11, startY + 14, ledColor);
  } else if (pawMode === 'paper') {
    // Parachute string lines (drawn first so they are behind the body)
    startX += Math.round(Math.sin(t / 150) * 2);
    startY += 2;

    bctx.strokeStyle = '#cfd3d9';
    bctx.lineWidth = 1;
    bctx.beginPath();
    bctx.moveTo(16, 16); bctx.lineTo(startX + 3 * scale, startY);
    bctx.moveTo(22, 16); bctx.lineTo(startX + 5 * scale, startY);
    bctx.moveTo(28, 16); bctx.lineTo(startX + 7 * scale, startY);
    bctx.moveTo(32, 16); bctx.lineTo(startX + 8 * scale, startY);
    bctx.moveTo(38, 16); bctx.lineTo(startX + 10 * scale, startY);
    bctx.moveTo(44, 16); bctx.lineTo(startX + 12 * scale, startY);
    bctx.stroke();

    // Draw parachute canopy at the top (rows 8 to 16)
    const drawCanopyPixel = (x, y) => {
      let c = '#ffffff';
      if ((x >= 15 && x <= 19) || (x >= 25 && x <= 29) || (x >= 35 && x <= 39)) {
        c = '#da6054';
      }
      px(x, y, c);
    };

    for (let x = 23; x <= 36; x++) drawCanopyPixel(x, 8);
    for (let x = 20; x <= 39; x++) drawCanopyPixel(x, 9);
    for (let x = 18; x <= 41; x++) drawCanopyPixel(x, 10);
    for (let x = 16; x <= 43; x++) drawCanopyPixel(x, 11);
    for (let y = 12; y <= 15; y++) {
      for (let x = 15; x <= 44; x++) drawCanopyPixel(x, y);
    }
    for (const xs of [15, 16, 17, 21, 22, 23, 27, 28, 29, 33, 34, 35, 39, 40, 41]) {
      drawCanopyPixel(xs, 16);
    }
  }

  // Draw the body (solid orange block)
  rect(startX + 2 * scale, startY + 0 * scale, 11 * scale, 6 * scale, body);

  // Draw arms
  if (isDone) {
    // closed laptop on the ground
    rect(startX - 12, startY + 15, 12, 2, '#333538');
    rect(startX - 12, startY + 15, 12, 1, '#4e5058');
    
    // victory "V" arms
    rect(startX + 1 * scale, startY + 0 * scale, 1 * scale, 2 * scale, body);
    rect(startX + 0 * scale, startY - 1 * scale, 1 * scale, 2 * scale, body);

    rect(startX + 13 * scale, startY + 0 * scale, 1 * scale, 2 * scale, body);
    rect(startX + 14 * scale, startY - 1 * scale, 1 * scale, 2 * scale, body);
  } else if (pawMode === 'drum') {
    // Left arm typing on laptop keyboard
    const leftCycle = Math.floor(t / 100) % 2;
    if (leftCycle === 0) {
      rect(startX - 10, startY + 13, 16, 3, body);
    } else {
      rect(startX - 10, startY + 12, 16, 3, body);
    }
    // Right arm typing/bobbing
    const rightCycle = Math.floor(t / 120) % 2;
    if (rightCycle === 0) {
      rect(startX + 13 * scale, startY + 2.6 * scale, 2 * scale, 2 * scale, body);
    } else {
      rect(startX + 13 * scale, startY + 3.4 * scale, 2 * scale, 2 * scale, body);
    }
  } else {
    // Draw standard arms (solid orange blocks sticking out)
    rect(startX + 0 * scale, startY + 3 * scale, 2 * scale, 2 * scale, body);
    rect(startX + 13 * scale, startY + 3 * scale, 2 * scale, 2 * scale, body);
  }

  // Animate legs when typing/drumming or dangling
  let legY1 = 6, legY2 = 6, legY3 = 6, legY4 = 6;
  let legX1 = 2, legX2 = 4, legX3 = 10, legX4 = 12;

  if (isDone) {
    const cycle = Math.floor(t / 60) % 2;
    if (cycle === 0) {
      legY1 = 5; legY3 = 5;
    } else {
      legY2 = 5; legY4 = 5;
    }
  } else if (pawMode === 'drum' || pawMode === 'knead') {
    const cycle = Math.floor(t / 120) % 2;
    if (cycle === 0) {
      legY1 = 5; legY3 = 5;
    } else {
      legY2 = 5; legY4 = 5;
    }
  } else if (pawMode === 'paper') {
    const swing = Math.round(Math.sin(t / 100) * 1.5);
    legX1 += swing; legX2 += swing; legX3 -= swing; legX4 -= swing;
  } else if (pawMode === 'dangle') {
    const swing = Math.round(Math.sin(t / 150) * 1);
    legX1 += swing; legX2 += swing; legX3 -= swing; legX4 -= swing;
  }

  rect(startX + legX1 * scale, startY + legY1 * scale, scale, (8 - legY1) * scale, body);
  rect(startX + legX2 * scale, startY + legY2 * scale, scale, (8 - legY2) * scale, body);
  rect(startX + legX3 * scale, startY + legY3 * scale, scale, (8 - legY3) * scale, body);
  rect(startX + legX4 * scale, startY + legY4 * scale, scale, (8 - legY4) * scale, body);

  // Draw eyes based on face state
  const currentFace = isDone ? 'happy' : face;
  if (currentFace === 'sleep' || currentFace === 'closed') {
    rect(startX + 3 * scale, startY + 3 * scale, 2 * scale, 1 * scale, eyeCol);
    rect(startX + 9 * scale, startY + 3 * scale, 2 * scale, 1 * scale, eyeCol);
  } else if (currentFace === 'happy') {
    // Happy eyes ^ ^
    px(startX + 3 * scale, startY + 3 * scale, eyeCol);
    px(startX + 4 * scale, startY + 2 * scale, eyeCol);
    px(startX + 5 * scale, startY + 3 * scale, eyeCol);

    px(startX + 9 * scale, startY + 3 * scale, eyeCol);
    px(startX + 10 * scale, startY + 2 * scale, eyeCol);
    px(startX + 11 * scale, startY + 3 * scale, eyeCol);
  } else {
    // Tracking eyes
    let ox = Math.round(pupil.x * 0.7);
    let oy = Math.round(pupil.y * 0.7);
    rect(startX + (4 + ox) * scale, startY + (2 + oy) * scale, scale, 2 * scale, eyeCol);
    rect(startX + (10 + ox) * scale, startY + (2 + oy) * scale, scale, 2 * scale, eyeCol);
  }

  if (face === 'thinking') {
    charThinkBubble(t);
  }
}

// ===========================================================================
// CHATGPT — white OpenAI swirl logo matching the reference picture
// ===========================================================================
const CHATGPT_PALETTE = ['#00000000', '#606060', '#9f9f9f', '#dfdfdf', '#bfbfbf', '#ffffff', '#7f7f7f', '#404040', '#000000', '#202020'];
const CHATGPT_SPRITE = [
  "0000000000000000000000000",
  "0000000000000000000000000",
  "0000000021112000000000000",
  "0000000111111111120000000",
  "0000001122221111111000000",
  "0000001222111222221100000",
  "0000211221122212221100000",
  "0001111211222111122120000",
  "0021211211211122111110000",
  "0011211211111112221110000",
  "0011211211222211222110000",
  "0011211211222211112211000",
  "0011221111222211211211000",
  "0001122111222211211211000",
  "0001112221111111211211000",
  "0001111122111211211212000",
  "0002122111122211211110000",
  "0000122212222112211200000",
  "0000112222211122210000000",
  "0000011111112222110000000",
  "0000002111111111100000000",
  "0000000000021112000000000",
  "0000000000000000000000000",
  "0000000000000000000000000",
  "0000000000000000000000000",
];


function buildChatGPTBody(face, pawMode, t, st) {
  // Center on 60x80 canvas
  const startX = 18;
  let startY = 28;

  // Apply bobbing for typing
  if (pawMode === 'drum' || pawMode === 'knead') {
    startY += Math.round(Math.sin(t / 80) * 1);
  }

  // Draw ChatGPT logo pixel-for-pixel
  const chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (let y = 0; y < 25; y++) {
    const row = CHATGPT_SPRITE[y];
    for (let x = 0; x < 25; x++) {
      const char = row[x];
      const idx = chars.indexOf(char);
      if (idx > 0) { // idx 0 is transparent
        const color = CHATGPT_PALETTE[idx];
        px(startX + x, startY + y, color);
      }
    }
  }

  if (face === 'thinking') {
    charThinkBubble(t);
  }
}

// ===========================================================================
// OPENCLAW — red robot mascot matching the reference picture
// ===========================================================================
const OPENCLAW_PALETTE = ['#00000000', '#3b1214', '#9a3030', '#942728', '#531516', '#d54141', '#d03636', '#ec4343', '#b63535', '#2b0a0b', '#6a1d1d', '#ff5050', '#e13d3d', '#b62929', '#a01e20', '#001618', '#034a43', '#572120', '#005850', '#dd3f40', '#079888', '#02fffd', '#068374', '#881b1c', '#762222', '#093936', '#002020', '#7e1b20', '#c02e2e'];
const OPENCLAW_SPRITE = [
  "0000000000123400000000000000000043210000000000",
  "0000000000356789000000000000009876530000000000",
  "000000000000016719a38666683a917590000000000000",
  "0000000000000005b777777777777b6000000000000000",
  "0000000000000a67777777666666776640000000000000",
  "0000000000008777777776ccc6666666cd000000000000",
  "000000000095777777776ccc666666666c690000000000",
  "00000000097777777776cc666666666666669000000000",
  "000000000577777777c6c6666666cc666666d000000000",
  "0000000087777777ddcc66666666de6666666300000000",
  "0000000a77777774fghc66666664fi1666666640000000",
  "0000000j77777730klgd76666c30mlin666666d0000000",
  "000000o777777730gkf376666c30pkqr66666s64000000",
  "000000677777776100966666666100966666666d000000",
  "0000017777777676336666666666336666666sds900000",
  "004oa37777776c6c77666666666666666666sdd63aa400",
  "06777c666776ccc66666666666666666666sd67777ccd0",
  "d7c66666s676c666666666666666666666sd677c666663",
  "77666666d67c666666666666666666666ssd67c666666d",
  "6c66666dd6cc66666666666666666666sssdsc66666sdd",
  "8c6666sd67c666666666666666666666ssddd66666sdd3",
  "ac666ddd6c666666666666666666666sdddddd666sddd4",
  "0d6ssdd6c666666666666666666666ssddddddd6sddd30",
  "09dsdd6c666666666666666666666ssdddddddddddd300",
  "00090o7666666666666666666666sssdddddddds409000",
  "000001766666666666666666666sssdddddddddd900000",
  "0000006c666666666666666666sssdddddddddd3000000",
  "000000o766666666666666666sssddddddddddd4000000",
  "000000066666666666666666sssdddddddddddd0000000",
  "0000000ac66666666666666sssdddddddddddd40000000",
  "0000000086666666666666sssdddddddddddd300000000",
  "0000000096666666666666ssddddddddddddd900000000",
  "0000000004c666666666sssddddddddddddd4000000000",
  "0000000000a66666666sssddddddddddddd40000000000",
  "00000000000a666666ssssdddddddddddd400000000000",
  "0000000000004666s6ssddddddddddddd4000000000000",
  "00000000000009d66sdddddddddddddn90000000000000",
  "00000000000000043ssdddsddddddn9000000000000000",
  "00000000000000000dddd9999dddd00000000000000000",
  "00000000000000009dddd0000dddd00000000000000000",
  "00000000000000009dddd0000dddd00000000000000000",
  "00000000000000000dddd00003dd300000000000000000",
];

function buildOpenClawBody(face, pawMode, t, st) {
  let startX = 7;
  let startY = 28;

  const isDone = agentDoneStart > 0 && (t - agentDoneStart) < AGENT_DONE_MS;

  if (isDone) {
    startX += Math.round(Math.sin(t / 60) * 3); // sideways shuffle
    startY += Math.round(Math.sin(t / 40) * 1.0); // bounce
  } else if (pawMode === 'paper') {
    startX += Math.round(Math.sin(t / 40) * 3);
  }

  // Apply bobbing for typing
  if (pawMode === 'drum' || pawMode === 'knead') {
    startY += Math.round(Math.sin(t / 80) * 1.5);
  }

  // Draw OpenClaw mascot pixel-for-pixel, with dynamic eye overrides
  const chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  
  for (let y = 0; y < 42; y++) {
    const row = OPENCLAW_SPRITE[y];
    for (let x = 0; x < 46; x++) {
      const char = row[x];
      const idx = chars.indexOf(char);
      if (idx === 0) continue; // transparent

      let color = OPENCLAW_PALETTE[idx];

      // Dynamic Eye Override
      // Left eye is inside x:16..19, y:10..12
      // Right eye is inside x:28..31, y:10..12
      const isLeftEye = (x >= 16 && x <= 19 && y >= 10 && y <= 12);
      const isRightEye = (x >= 28 && x <= 31 && y >= 10 && y <= 12);

      if (isLeftEye || isRightEye) {
        if (!isDone && (face === 'sleep' || face === 'closed')) {
          if (y === 11) {
            color = '#3b1214'; // black/dark eye slit
          } else {
            color = '#942728'; // body dark red shadow
          }
        } else if (face === 'happy' || isDone) {
          const isLeftArc = (x === 16 && y === 12) || (x === 17 && y === 11) || (x === 18 && y === 12);
          const isRightArc = (x === 28 && y === 12) || (x === 29 && y === 11) || (x === 30 && y === 12);
          if (isLeftEye && isLeftArc) color = '#02fffd'; // bright cyan
          else if (isRightEye && isRightArc) color = '#02fffd'; // bright cyan
          else color = '#3b1214'; // black background cavity
        } else {
          let ox = Math.round(pupil.x * 0.7);
          let oy = Math.round(pupil.y * 0.7);
          
          if (face === 'thinking') {
            ox = -1; oy = -1;
          } else if (face === 'lifted') {
            ox = 0; oy = 1;
          }

          const targetX = isLeftEye ? 17 + ox : 29 + ox;
          const targetY = 11 + oy;

          const dx = x - targetX;
          const dy = y - targetY;
          if (dx === 0 && dy === 0) {
            color = '#02fffd'; // bright cyan center
          } else if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
            color = '#079888'; // medium cyan surround
          } else {
            color = '#002020'; // black eye cavity shadow
          }
        }
      }

      // Animate claws during typing (drumming) or done
      if (pawMode === 'drum' || isDone) {
        const cycle = Math.floor(t / 80) % 2;
        if (cycle === 0 && (x < 4 && y >= 15 && y <= 17)) {
          continue;
        }
        if (cycle === 1 && (x >= 42 && y >= 15 && y <= 17)) {
          continue;
        }
      }

      // If shifted claw during typing or done
      if (pawMode === 'drum' || isDone) {
        const cycle = Math.floor(t / 80) % 2;
        if (cycle === 0 && (x < 4 && y >= 13 && y <= 15)) {
          const origChar = OPENCLAW_SPRITE[y + 2][x];
          const origIdx = chars.indexOf(origChar);
          if (origIdx > 0) color = OPENCLAW_PALETTE[origIdx];
          else continue;
        }
        if (cycle === 1 && (x >= 42 && y >= 13 && y <= 15)) {
          const origChar = OPENCLAW_SPRITE[y + 2][x];
          const origIdx = chars.indexOf(origChar);
          if (origIdx > 0) color = OPENCLAW_PALETTE[origIdx];
          else continue;
        }
      }

      // Animate claws during scrolling (paper) - rapid snapping in sync
      if (pawMode === 'paper') {
        const cycle = Math.floor(t / 50) % 2;
        if (cycle === 0 && ((x < 4 || x >= 42) && y >= 15 && y <= 17)) {
          continue;
        }
        if (cycle === 0 && ((x < 4 || x >= 42) && y >= 13 && y <= 15)) {
          const origChar = OPENCLAW_SPRITE[y + 2][x];
          const origIdx = chars.indexOf(origChar);
          if (origIdx > 0) color = OPENCLAW_PALETTE[origIdx];
          else continue;
        }
      }

      px(startX + x, startY + y, color);
    }
  }

  if (face === 'thinking') {
    charThinkBubble(t);
  }
}

// ===========================================================================
// OLLAMA — cute white llama with fluffy body
// ===========================================================================
const OLLAMA_SPRITE = [
  "       #                #       ",
  "     #####            #####     ",
  "     #####            #####     ",
  "    ###.###          ###.###    ",
  "    ##..###          ###..##    ",
  "    ##...##          ##...##    ",
  "    ##...## ######## ##...##    ",
  "    ##...##############...##    ",
  "    ##...####......####...##    ",
  "    ##...###........###...##    ",
  "    #######..........#######    ",
  "   #######............#######   ",
  "  ####....................####  ",
  "  ##.......................###  ",
  " ###........................### ",
  " ##..........................## ",
  "###..........................###",
  "##...........................###",
  "##.....##....######....##.....##",
  "##....###..###....###..###...###",
  "###...###.##........##.###...###",
  " ##.......##........##.......## ",
  " ###......#....##....#......### ",
  " ###......#....##....#......### ",
  " ###......#..........#......### ",
  " ##.......##........##.......## ",
  " ##........##########........## ",
  "###...........####...........###",
  "###..........................###",
  "###..........................###",
  "###..........................###",
  " ##..........................## ",
  " ##..........................## ",
  " ###........................### ",
  "  ##........................##  ",
  " ###........................### ",
  " ##..........................## ",
  " ##..........................## ",
  " ##..........................## ",
  " ##..........................## ",
  " ##..........................## ",
  " ##..........................## "
];

function buildOllamaBody(face, pawMode, t, st) {
  const startX = 14;
  let startY = 28;

  const isDone = agentDoneStart > 0 && (t - agentDoneStart) < AGENT_DONE_MS;

  // Apply offset for bobbing/typing
  if (isDone) {
    startY += Math.round(Math.sin(t / 50) * 1.5);
  } else if (pawMode === 'drum' || pawMode === 'knead') {
    startY += Math.round(Math.sin(t / 80) * 1);
  }

  const shiftX = isDone ? Math.round(Math.sin(t / 40) * 1.5) : 0;

  // Draw the Ollama sprite pixel-for-pixel
  for (let y = 0; y < 42; y++) {
    const row = OLLAMA_SPRITE[y];
    for (let x = 0; x < 32; x++) {
      const char = row[x];
      
      // Wink left eye during done (left eye is x:6..8, right eye is x:23..25)
      if (isDone && y >= 18 && y <= 20 && x >= 6 && x <= 8) {
        if (y === 19) {
          px(startX + shiftX + x, startY + y, '#000000');
        } else {
          px(startX + shiftX + x, startY + y, '#ffffff');
        }
        continue;
      }

      // Sleeping/closed eye override
      if (!isDone && (face === 'sleep' || face === 'closed') && y >= 18 && y <= 20 && ((x >= 6 && x <= 8) || (x >= 23 && x <= 25))) {
        if (y === 19) {
          px(startX + shiftX + x, startY + y, '#000000'); // sleepy line
        } else {
          px(startX + shiftX + x, startY + y, '#ffffff'); // white background
        }
        continue;
      }

      // Happy open smile mouth during done
      if (isDone && y === 24 && x >= 15 && x <= 16) {
        px(startX + shiftX + x, startY + y, '#5a4a44'); // dark mouth cavity
        continue;
      }
      if (isDone && y === 25 && x >= 14 && x <= 17) {
        px(startX + shiftX + x, startY + y, '#ffb3c1'); // pink tongue / mouth bottom
        continue;
      }

      if (char === '#') {
        px(startX + shiftX + x, startY + y, '#000000');
      } else if (char === '.') {
        px(startX + shiftX + x, startY + y, '#ffffff');
      }
    }
  }

  if (face === 'thinking') {
    charThinkBubble(t);
  }
}

// ===========================================================================
// GITHUB COPILOT — black/white logo head matching the reference picture
// ===========================================================================
const COPILOT_SPRITE = [
  "                     ##########                     ",
  "                 ##################                 ",
  "               ######################               ",
  "             ##########################             ",
  "            ############################            ",
  "           ###.......##########.......###           ",
  "          ##..........########..........##          ",
  "         ##............######............##         ",
  "        ##.............######.............##        ",
  "        ##.............######.............##        ",
  "       ###.............#....#.............###       ",
  "       ###.............#....#.............###       ",
  "       ###.............######.............###       ",
  "      ####............########............####      ",
  "      ####............##....##............####      ",
  "      #####..........###....###..........#####      ",
  "      ######.......####......####.......######      ",
  "      ################........################      ",
  "   #################............#################   ",
  "  ########................................########  ",
  " #########................................_________ ",
  "##########................................_________ ",
  "##########................................##########",
  "##########.........###........###.........##########",
  "##########.........###........###.........##########",
  "##########.........####......####.........##########",
  "##########.........####......####.........##########",
  "##########.........####......####.........##########",
  "#########..........####......####..........#########",
  " ########..........###........###..........######## ",
  "  #######..................................#######  ",
  "   #######................................#######   ",
  "     ######..............................######     ",
  "       ######..........................######       ",
  "         #######....................#######         ",
  "           #########............#########           ",
  "              ########################              ",
  "                 ##################                 ",
  "                     ##########                     "
];

function buildCopilotBody(face, pawMode, t, st) {
  const startX = 4;
  let startY = 31; // bottom anchors at 70 (31 + 39 = 70)
  const black = '#050505';
  const white = '#ffffff';

  const isDone = agentDoneStart > 0 && (t - agentDoneStart) < AGENT_DONE_MS;
  const doneProgress = isDone ? (t - agentDoneStart) / AGENT_DONE_MS : 0;

  // Apply bobbing for typing or done
  if (isDone) {
    startY += Math.round(Math.sin(t / 60) * 1.5);
  } else if (pawMode === 'drum' || pawMode === 'knead') {
    startY += Math.round(Math.sin(t / 80) * 1.5);
  }

  let visorColor = white;
  if (isDone) {
    if (doneProgress < 0.25) visorColor = '#a066ff';      // Purple
    else if (doneProgress < 0.50) visorColor = '#3392ef'; // Blue
    else if (doneProgress < 0.75) visorColor = '#50e488'; // Green
    else visorColor = '#ffb300';                           // Gold
  }

  // Draw propeller beanie on top of helmet when scrolling
  if (pawMode === 'paper') {
    const domeC = '#ea4335'; // Red dome
    const bladeC = '#fbbc05'; // Yellow blades
    const shaftC = '#404040';

    // Dome
    rect(startX + 23, startY - 1, 7, 1, domeC);
    rect(startX + 24, startY - 2, 5, 1, domeC);

    // Shaft
    rect(startX + 26, startY - 4, 1, 2, shaftC);

    // Spinning blades
    const phase = Math.floor(t / 80) % 4;
    if (phase === 0) {
      rect(startX + 21, startY - 5, 11, 1, bladeC);
    } else if (phase === 1) {
      rect(startX + 22, startY - 4, 2, 1, bladeC);
      rect(startX + 24, startY - 5, 5, 1, bladeC);
      rect(startX + 29, startY - 6, 2, 1, bladeC);
    } else if (phase === 2) {
      rect(startX + 25, startY - 5, 3, 1, bladeC);
    } else {
      rect(startX + 22, startY - 6, 2, 1, bladeC);
      rect(startX + 24, startY - 5, 5, 1, bladeC);
      rect(startX + 29, startY - 4, 2, 1, bladeC);
    }
  }

  // Draw Copilot logo pixel-for-pixel with dynamic eyes
  for (let y = 0; y < 39; y++) {
    const row = COPILOT_SPRITE[y];
    for (let x = 0; x < 52; x++) {
      const char = row[x];
      if (char === ' ') continue;

      // Check if this pixel is inside the left or right eye sockets
      const isLeftEye = (x >= 19 && x <= 22 && y >= 23 && y <= 29);
      const isRightEye = (x >= 29 && x <= 32 && y >= 23 && y <= 29);

      if (isDone) {
        if (char === '.' || isLeftEye || isRightEye) {
          const isSmilePixel =
            ((x === 18 && y === 25) || (x === 19 && y === 24) || (x === 20 && y === 25)) || // Left eye ^
            ((x === 31 && y === 25) || (x === 32 && y === 24) || (x === 33 && y === 25)) || // Right eye ^
            ((x === 25 && y === 25) || (x === 26 && y === 25) || // Mouth o
             (x === 24 && y === 26) || (x === 27 && y === 26) ||
             (x === 25 && y === 27) || (x === 26 && y === 27));

          if (isSmilePixel) {
            px(startX + x, startY + y, black);
          } else {
            px(startX + x, startY + y, visorColor);
          }
          continue;
        }
      }

      if (isLeftEye || isRightEye) {
        if (face === 'sleep' || face === 'closed') {
          if (y === 26) {
            px(startX + x, startY + y, black); // sleepy closed line
          } else {
            px(startX + x, startY + y, white); // white faceplate
          }
        } else if (face === 'happy') {
          const isLeftArc = (y === 25 && (x === 20 || x === 21)) || (y === 26 && (x === 19 || x === 22));
          const isRightArc = (y === 25 && (x === 30 || x === 31)) || (y === 26 && (x === 29 || x === 32));
          if ((isLeftEye && isLeftArc) || (isRightEye && isRightArc)) {
            px(startX + x, startY + y, black);
          } else {
            px(startX + x, startY + y, white);
          }
        } else {
          // Cursor tracking eyes
          let ox = Math.round(pupil.x * 0.7);
          let oy = Math.round(pupil.y * 0.7);
          if (face === 'thinking') {
            ox = -1; oy = -1;
          }
          const isLeftPupil = (x >= Math.max(19, 20 + ox) && x <= Math.min(22, 21 + ox) && y >= Math.max(23, 24 + oy) && y <= Math.min(29, 27 + oy));
          const isRightPupil = (x >= Math.max(29, 30 + ox) && x <= Math.min(32, 31 + ox) && y >= Math.max(23, 24 + oy) && y <= Math.min(29, 27 + oy));
          if (isLeftPupil || isRightPupil) {
            px(startX + x, startY + y, black);
          } else {
            px(startX + x, startY + y, white);
          }
        }
      } else {
        // Normal non-eye pixel from the sprite
        if (char === '#' || char === '_') {
          px(startX + x, startY + y, black);
        } else if (char === '.') {
          px(startX + x, startY + y, white);
        }
      }
    }
  }

  // Drumming/typing paws below the face
  if (pawMode === 'drum') {
    const beat = Math.floor(t / 110) % 2;
    disc(20, startY + 37 + (beat ? 0 : -2), 4, 3, black);
    disc(40, startY + 37 + (beat ? -2 : 0), 4, 3, black);
  }

  if (face === 'thinking') {
    charThinkBubble(t);
  }

  if (heat > 0.4) {
    bctx.save(); bctx.globalAlpha = Math.min(0.3, (heat - 0.4) * 0.5);
    rect(14, 12, 32, 60, '#ff4040');
    bctx.restore();
  }
}

// ===========================================================================
// GEMINI — crystalline star creature with blue/red gradient
// ===========================================================================
const GEMINI_SHAPE = [
  [7], // Y = 0
  [7],
  [6, 7, 8],
  [6, 7, 8],
  [5, 6, 7, 8, 9],
  [4, 5, 6, 7, 8, 9, 10],
  [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], // Y = 7
  [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  [4, 5, 6, 7, 8, 9, 10],
  [5, 6, 7, 8, 9],
  [6, 7, 8],
  [6, 7, 8],
  [7],
  [7]  // Y = 14
];

function getGeminiColor(mx, my) {
  const dx = mx - 7;
  const dy = my - 7;
  const angle = Math.atan2(dy, dx);
  let t = angle;
  if (t < 0) t += Math.PI * 2;
  const sector = (t / (Math.PI / 2));
  const idx = Math.floor(sector) % 4;
  const frac = sector - Math.floor(sector);
  const colors = [
    [66, 133, 244],  // Right: Blue
    [52, 168, 83],   // Bottom: Green
    [251, 188, 5],   // Left: Yellow
    [234, 67, 53]    // Top: Red
  ];
  const c1 = colors[idx];
  const c2 = colors[(idx + 1) % 4];
  const r = Math.round(c1[0] * (1 - frac) + c2[0] * frac);
  const g = Math.round(c1[1] * (1 - frac) + c2[1] * frac);
  const b = Math.round(c1[2] * (1 - frac) + c2[2] * frac);
  return `rgb(${r},${g},${b})`;
}

function drawMiniStar(cx, cy, color1, color2) {
  px(cx, cy - 2, color2);
  rect(cx - 1, cy - 1, 3, 1, color1);
  rect(cx - 2, cy, 5, 1, color2);
  rect(cx - 1, cy + 1, 3, 1, color1);
  px(cx, cy + 2, color2);
}

function buildGeminiBody(face, pawMode, t, st) {
  if (pawMode === 'paper') {
    const angle = t / 180;
    const x1 = Math.round(30 + Math.cos(angle) * 12);
    const y1 = Math.round(40 + Math.sin(angle) * 12);
    const x2 = Math.round(30 - Math.cos(angle) * 12);
    const y2 = Math.round(40 - Math.sin(angle) * 12);

    drawMiniStar(x1, y1, '#4285F4', '#34a853'); // Blue/Green star
    drawMiniStar(x2, y2, '#EA4335', '#FBBC05'); // Red/Yellow star

    if (Math.random() < 0.15) {
      px(30 + Math.round(Math.random() * 30 - 15), 40 + Math.round(Math.random() * 30 - 15), '#ffffff');
    }
    if (face === 'thinking') {
      charThinkBubble(t);
    }
    return;
  }

  const scale = 3;
  const startX = 8;
  let startY = 22; // centered vertically

  // Apply offset for bobbing/typing
  if (pawMode === 'drum' || pawMode === 'knead') {
    startY += Math.round(Math.sin(t / 80) * 1.5);
  }

  // Loop through the shape and draw the colored pixels
  for (let my = 0; my < 15; my++) {
    const cols = GEMINI_SHAPE[my];
    for (const mx of cols) {
      const color = getGeminiColor(mx, my);
      rect(startX + mx * scale, startY + my * scale, scale, scale, color);
    }
  }

  // Sparkles!
  if (Math.random() < 0.1) {
    const sx = startX + Math.random() * 15 * scale;
    const sy = startY + Math.random() * 15 * scale;
    px(sx, sy, '#ffffff');
  }

  if (face === 'thinking') {
    charThinkBubble(t);
  }
}


// ===========================================================================
// PERPLEXITY — white geometric line-art logo matching the reference picture
// ===========================================================================
const PERPLEXITY_PALETTE = ['#00000000', '#ffffff', '#0c0d12', '#888888'];
const PERPLEXITY_SPRITE = [
  "00000000000000000000000000000000000000000000000000",
  "00000000000000000000000000000000000000000000000000",
  "00000000000000000000000000000000000000000000000000",
  "00000000000000000000000000000000000000000000000000",
  "00000000000000000000000000000000000000000000000000",
  "00000000000000000000000000000000000000000000000000",
  "00000000000002000000000033000000000020000000000000",
  "00000000000003100000000013000000000310000000000000",
  "00000000000003112000000013000000001110000000000000",
  "00000000000003111300000013000000211110000000000000",
  "00000000000003131130000213000003113110000000000000",
  "00000000000003123113000213000031132110000000000000",
  "00000000000003132311300213000311322110000000000000",
  "00000000000003132221130213003112222110000000000000",
  "00000000000003132222113213011122222110000000000000",
  "00000000000003132222211111113222222110000000000000",
  "00000000023323133333231111112333223112220000000000",
  "00000000011111111111111111111111111111113000000000",
  "00000000011333333333331111133333333333113000000000",
  "00000000011222222222231111132222222222313000000000",
  "00000000011222222222311313311222222222313000000000",
  "00000000011222222223112213231322222222313000000000",
  "00000000011222222231122213223132222222313000000000",
  "00000000011222222311222213222313222222313000000000",
  "00000000011222223112222213222231322222313000000000",
  "00000000011222231122222213222223132222313000000000",
  "00000000011222311222222213222222313222313000000000",
  "00000000011223112222222213222222231322313000000000",
  "00000000011223132222222213222222221122313000000000",
  "00000000011223122222222213222222221122313000000000",
  "00000000011333122222222313222222221133113000000000",
  "00000000011111132222223111322222221111113000000000",
  "00000000033333132222231111132222221133330000000000",
  "00000000000003132222311313311222221100000000000000",
  "00000000000003132223110213031122221100000000000000",
  "00000000000003132211300213003112221100000000000000",
  "00000000000003132113000213000311321100000000000000",
  "00000000000003131130000213000031131100000000000000",
  "00000000000003111300000213000003111100000000000000",
  "00000000000003113000000013000000211100000000000000",
  "00000000000003130000000013000000001100000000000000",
  "00000000000003300000000013000000000300000000000000",
];

function buildPerplexityBody(face, pawMode, t, st) {
  // Center on 60x80 canvas
  const startX = 5;
  let startY = 28;

  // Apply bobbing for typing
  if (pawMode === 'drum' || pawMode === 'knead') {
    startY += Math.round(Math.sin(t / 80) * 1.5);
  }

  // Draw Perplexity logo pixel-for-pixel
  const chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (let y = 0; y < 42; y++) {
    const row = PERPLEXITY_SPRITE[y];
    for (let x = 0; x < 50; x++) {
      const char = row[x];
      const idx = chars.indexOf(char);
      if (idx > 0) { // idx 0 is transparent
        const color = PERPLEXITY_PALETTE[idx];
        px(startX + x, startY + y, color);
      }
    }
  }

  if (face === 'thinking') {
    charThinkBubble(t);
  }
}

// ===========================================================================
// ANTIGRAVITY — gradient arch logo matching the reference picture
// ===========================================================================
const ANTIGRAVITY_PALETTE = ['#00000000', '#635b28', '#9e502c', '#682e2d', '#19222b', '#e09933', '#ed6c3a', '#da6054', '#e4c23b', '#d7cb43', '#983d33', '#a1c65b', '#bcb93c', '#9e9e5e', '#c79845', '#384627', '#71ae6e', '#ae676d', '#57a0a0', '#858290', '#9a6f9b', '#77c174', '#6d72ab', '#555956', '#71c489', '#568adf', '#c56787', '#3c9eba', '#3796cf', '#348ed4', '#677acd', '#254d6c', '#3489f5', '#4988f3', '#3392ef', '#8578c5', '#8a87d4', '#1a3255', '#2a5c9b', '#3376cf'];
const ANTIGRAVITY_SPRITE = [
  "00000000000000000000000000000000000000000000000000",
  "00000000000000000000000122234000000000000000000000",
  "00000000000000000000015555667300000000000000000000",
  "00000000000000000000185555666720000000000000000000",
  "0000000000000000000195555567667a000000000000000000",
  "0000000000000000004bcdeeee777777300000000000000000",
  "000000000000000000dbdddddd777777700000000000000000",
  "00000000000000000fbdddddddd77777730000000000000000",
  "00000000000000000gbddddddddhh777770000000000000000",
  "00000000000000004bgggggddddhhh77773000000000000000",
  "00000000000000001bgggiiiiijkkhh777h000000000000000",
  "0000000000000000glgiiiiiiiijkkkh777400000000000000",
  "0000000000000004ggiiiiiiiiiimkkkkh7300000000000000",
  "000000000000000noiiiiiiiipiimmkkkkqh00000000000000",
  "000000000000000giiiiiipppppppmmkkkkk00000000000000",
  "000000000000004iiiirsssstpppppumkkkk30000000000000",
  "00000000000000viiirsssstwwxxppuuukkkn0000000000000",
  "00000000000000viirsssywwwwwxxxppuuzkk0000000000000",
  "00000000000000iirsssywwwwwwwxxxxpuuzk4000000000000",
  "00000000000004irsssywwwwwwwwwxxxxppuAB000000000000",
  "0000000000000vpsssywwwwwwwwwwwxxxxpppm000000000000",
  "0000000000000Ctssywwwwwwwwwwwwwxxxxxpu000000000000",
  "0000000000004rssyywwwwwDCCCDwwwxxxxxppB00000000000",
  "000000000000vtsywwwwwDB00000BCxwxxxxxpm00000000000",
  "000000000000CytywwwwC000000000vxwxxxxpu00000000000",
  "000000000000tywwwwyC00000000000vxwxxxxxB0000000000",
  "00000000000BywwwwwD0000000000000CyxxxxpC0000000000",
  "00000000000CywwwwwB00000000000004Dwxxxpu0000000000",
  "00000000000twwwwyC000000000000000BxwxxxxB000000000",
  "000000000BywwwwD40000000000000000CxwxxpC0000000000",
  "000000000Cywwwwv00000000000000000Bxwwxxx400000000",
  "000000000BywwwwD0000000000000000000Cywwwpv00000000",
  "000000000CywwwwB00000000000000000004wwwwwu00000000",
  "00000000BywwwwC000000000000000000000vywwwpC0000000",
  "00000000DywwwD40000000000000000000000Cwwwww4000000",
  "0000000CywwwwB000000000000000000000004twwwyD000000",
  "000000Bwwwwwv0000000000000000000000000BwwwwpC00000",
  "00000BwwwwwC000000000000000000000000000BwwwwwC0000",
  "0000BwwwwyC00000000000000000000000000000BxwwwwB000",
  "0000CywwwB0000000000000000000000000000000BDywyC000",
  "0000BDDCB0000000000000000000000000000000004CDDB000",
  "00000000000000000000000000000000000000000000000000",
];

function buildAntigravityBody(face, pawMode, t, st) {
  // Center on 60x80 canvas
  const startX = 5;
  let startY = 28;

  // Apply bobbing for typing
  if (pawMode === 'drum' || pawMode === 'knead') {
    startY += Math.round(Math.sin(t / 80) * 1.5);
  }

  // Draw Antigravity logo pixel-for-pixel
  const chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (let y = 0; y < 42; y++) {
    const row = ANTIGRAVITY_SPRITE[y];
    for (let x = 0; x < 50; x++) {
      const char = row[x];
      const idx = chars.indexOf(char);
      if (idx > 0) { // idx 0 is transparent
        const color = ANTIGRAVITY_PALETTE[idx];
        px(startX + x, startY + y, color);
      }
    }
  }

  if (face === 'thinking') {
    charThinkBubble(t);
  }
}

// ===========================================================================
// CODE WIKI — 30x30 rainbow stacked logo matching the user uploaded picture
// ===========================================================================
const CODEWIKI_PALETTE = ['#00000000', '#151924', '#A36661', '#F44844', '#D35F55', '#6C525C', '#F8583B', '#ED5D3E', '#503555', '#F86735', '#F37732', '#AD5677', '#925B8B', '#686EA2', '#0C315E', '#2B2421', '#6B64A7', '#F4862C', '#5369B8', '#436BC3', '#356CCA', '#073D77', '#8C6E88', '#2C74D2', '#066AD1', '#574837', '#CB874A', '#E7AB26', '#9F9A5F', '#C99B46', '#858785', '#6B8A93', '#037AF0', '#005BB6', '#D4A734', '#4A89B2', '#B5913B', '#2B85CB', '#0486D7', '#6E988A', '#4E91A7', '#549795', '#2997A1', '#324839', '#659B59', '#70A76C', '#0887D2', '#0D2A25', '#51A872', '#8CB938', '#6BB648', '#0797AF', '#77B93C', '#51B74E', '#22A66C', '#09A48E', '#31B856', '#027AC0', '#045F6A', '#0AB46B'];
const CODEWIKI_SPRITE = [
  "000000000001223425100000000000",
  "000000000126673333428000000000",
  "000000124966667334444251000000",
  "000012a999996644444bbbcd5e0000",
  "0f2aaaaa999994444bbbcccdggde10",
  "5hhhhaaaaaa444442bcccdgggiijkl",
  "7hhhhhhaaaa444422mmdgggiijknno",
  "f2hhhhhhha4442222mdggiijknnol0",
  "000p2hhhhqq42222mdgiijkknol000",
  "00000f2qrqqqs22mmddikkkl100000",
  "00000000qqqsss2mdddnnn00000000",
  "000000f2ttssssuvdddnwwxe000000",
  "000f2ryrtsssssvvzdnnwwwwol0000",
  "0fArrryttssssuvvzBBCwwwwwwwxe0",
  "yrrrryytsssssvvzzBBwwwwwwwwwwo",
  "ArrrryytssssDDEzBBBwwwwwwwwwwx",
  "0pAryyysssssDFEzGBBwwwwwwwwoe0",
  "000f5syssssDDFEzBBBwwwwwol0000",
  "000000HIssJIDFEzBBKwwwoe000000",
  "00000000IsJJDFEEGBKwww00000000",
  "00000LIsssJJMFFGGBKwwwol100000",
  "000LINsssIJJMvFGGGKKCwwwwoe000",
  "1INNNNssOIJMMMGGGPKKKKCwwwwol0",
  "INNNNNNOOOOMMMGGGPPCKKKKCwwwwo",
  "INNNNQQOOORRMSSGTGPPPCKKKKCwwx",
  "0LSIQOOORRRRUSSSTTTPPPPCKKVW10",
  "0000LSORRRRUUUSSSTTTTPPPGW0000",
  "000000LSSRUUUUSXXSTTTGW0000000",
  "000000000LSUUSSXXXXTW000000000",
  "00000000000LWSXSSW000000000000",
];

function buildCodeWikiBody(face, pawMode, t, st) {
  const startX = 15;
  let startY = 32;
  if (pawMode === 'drum' || pawMode === 'knead') {
    startY += Math.round(Math.sin(t / 80) * 1.5);
  }
  const chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (let y = 0; y < 30; y++) {
    const row = CODEWIKI_SPRITE[y];
    for (let x = 0; x < 30; x++) {
      const char = row[x];
      const idx = chars.indexOf(char);
      if (idx > 0) {
        const color = CODEWIKI_PALETTE[idx];
        px(startX + x, startY + y, color);
      }
    }
  }
  if (face === 'thinking') {
    charThinkBubble(t);
  }
}

// ===========================================================================
// VS CODE — blue folded infinity ribbon logo matching the reference picture
// ===========================================================================
const VSCODE_PALETTE = ['#00000000', '#026aad', '#0276ba', '#0386d1', '#2d8ec6', '#23a8f2', '#5caad5', '#97cfeb', '#daebf2'];
const VSCODE_SPRITE = [
  "000000000000000000007457000000",
  "000000000000000000072135670000",
  "000000000000000000722235555780",
  "000000000000000007222135555557",
  "000000000000000062222135555555",
  "000000000000000622222135555555",
  "000000000000084122222135555555",
  "086600000000842222222135555555",
  "843348000008422222221465555555",
  "433333700084222222216075555555",
  "433333360822222222270075555555",
  "843333334112222214800075555555",
  "084333333321122168000075555555",
  "000633333332111700000075555555",
  "000063333333228000000075555555",
  "000062333333348000000075555555",
  "000611233333333700000075555555",
  "084111123333333368000075555555",
  "841211114333333334800075555555",
  "411121160833333333370075555555",
  "411111700084333333336075555555",
  "841148000008433333332465555555",
  "086600000000843333333235555555",
  "000000000000086333333235555555",
  "000000000000000623333235555555",
  "000000000000000062333235555555",
  "000000000000000007233235555557",
  "000000000000000000723235555780",
  "000000000000000000072235570000",
  "000000000000000000007457000000"
];

function buildVSCodeBody(face, pawMode, t, st) {
  const startX = 15;
  let startY = 32;
  if (pawMode === 'drum' || pawMode === 'knead') {
    startY += Math.round(Math.sin(t / 80) * 1.5);
  }
  for (let y = 0; y < 30; y++) {
    const row = VSCODE_SPRITE[y];
    for (let x = 0; x < 30; x++) {
      const idx = Number(row[x]);
      if (idx > 0) {
        const color = VSCODE_PALETTE[idx];
        px(startX + x, startY + y, color);
      }
    }
  }
  if (face === 'thinking') {
    charThinkBubble(t);
  }
}

// ===========================================================================
// CODEX — purple cloud mascot with a blinking white command prompt
// ===========================================================================
function buildCodexBody(face, pawMode, t, st) {
  const startX = 9;
  let startY = 28;
  if (pawMode === 'drum' || pawMode === 'knead') {
    startY += Math.round(Math.sin(t / 80) * 1.5);
  }
  const isDone = agentDoneStart > 0 && (t - agentDoneStart) < AGENT_DONE_MS;
  const blinkOff = isDone && (Math.floor(t / 150) % 2 === 0);
  bctx.save();
  bctx.setTransform(1, 0, 0, 1, 0, 0);
  if (codexImg.complete && codexImg.naturalWidth > 0) {
    bctx.drawImage(codexImg, startX * 4, startY * 4, 42 * 4, 42 * 4);
  } else {
    bctx.fillStyle = '#3f3bfb';
    bctx.fillRect(startX * 4, startY * 4, 42 * 4, 42 * 4);
  }
  if (blinkOff) {
    bctx.fillStyle = '#5655fb';
    bctx.fillRect(14 * 4, 15 * 4, 6 * 4, 10 * 4);
    bctx.fillRect(23 * 4, 24 * 4, 6 * 4, 1 * 4);
  }
  bctx.restore();
  if (face === 'thinking') {
    charThinkBubble(t);
  }
}

let _olMask = null;
function applyOutline() {
  const bw = buf.width, bh = buf.height;
  const img = bctx.getImageData(0, 0, bw, bh);
  const a = img.data;
  if (!_olMask || _olMask.length !== bw * bh) {
    _olMask = new Uint8Array(bw * bh);
  }
  const m = _olMask; m.fill(0);
  for (let i = 0; i < bw * bh; i++) m[i] = a[i * 4 + 3] > 40 ? 1 : 0;
  const [orr, ogg, obb] = hexRgb(OUTLINE);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const idx = y * bw + x; if (m[idx]) continue;
    let nb = false;
    for (let dy = -2; dy <= 2 && !nb; dy++) for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
      if (m[ny * bw + nx]) { nb = true; break; }
    }
    if (nb) { const o = idx * 4; a[o] = orr; a[o + 1] = ogg; a[o + 2] = obb; a[o + 3] = 255; }
  }
  bctx.putImageData(img, 0, 0);
}

// (Old canvas-based particle drawers removed in favor of logical pixel-art drawers)

// ---- overlays ----
function fmt(s) { s = Math.max(0, s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function updateOverlays() {
  const message = NOW < bubbleUntil ? bubbleText : agentState === 'thinking' ? agentLabel + ' working…' : '';
  bubbleEl.textContent = message;
  bubbleEl.classList.toggle('hidden', !message);
  timerEl.classList.toggle('hidden', !pomo.running);
  if (pomo.running) timerEl.textContent = (pomo.phase === 'focus' ? 'Focus  ' : 'Break  ') + fmt(pomo.remaining);
  noteEl.classList.toggle('hidden', !cfg.fixedMessage || !!message);
  if (cfg.fixedMessage) noteEl.textContent = cfg.fixedMessage.replace(/\{name\}/gi, cfg.userName || '');
}

// ---- main loop ----
let _firstFrame = true;
function frame(t) {
  NOW = t;
  if (_firstFrame) { lastActivity = NOW; _firstFrame = false; }
  dctx.clearRect(0, 0, display.width, display.height);

  keyTimes = keyTimes.filter((k) => NOW - k < 1000);
  const targetHeat = Math.max(0, Math.min(1, (keyTimes.length - 6) / 6));
  heat += (targetHeat - heat) * 0.08;


  let st = 0;
  if (stretchStart > 0) { const e = (NOW - stretchStart) / STRETCH_MS; if (e >= 1) stretchStart = 0; else st = Math.sin(Math.min(e, 1) * Math.PI); }
  let jp = 0;
  if (jumpStart > 0) { const e = (NOW - jumpStart) / JUMP_MS; if (e >= 1) jumpStart = 0; else jp = e; }

  if (cursor.hovering && !dragging) { if (!hoverStart) hoverStart = NOW; if (NOW - hoverStart > 650) delighted = true; }
  else { hoverStart = 0; delighted = false; }

  const dist = Math.hypot(cursor.dx, cursor.dy);
  // Mouse hunt: any fast cursor flick (anywhere on screen) prompts a quick reaction.
  if (!dragging && cursor.speed > 850) { huntUntil = NOW + 550;  }
  const hunting = NOW < huntUntil && !dragging && st < 0.05 && jp === 0;

  if (NOW - lastScroll > 220) paperTarget = Math.max(0, paperTarget - 2.5);
  paperLen += (paperTarget - paperLen) * 0.3;
  const scrolling = paperLen > 3 && !dragging && st < 0.05;

  const typing = (NOW - lastType) < 450 && !dragging && !hunting && st < 0.05 && jp === 0;
  shake = Math.max(0, shake - 0.045);

  // pupil (stepped to integers -> crisp)
  const mag = Math.max(dist, 60);
  const tx = Math.round(Math.max(-2, Math.min(2, (cursor.dx / mag) * 2)));
  const ty = Math.round(Math.max(-2, Math.min(2, (cursor.dy / mag) * 2)));
  pupil.x += (tx - pupil.x) * 0.35; pupil.y += (ty - pupil.y) * 0.35;
  pupil.x = Math.round(pupil.x * 2) / 2; pupil.y = Math.round(pupil.y * 2) / 2;

  const blink = !delighted && st < 0.05 && jp === 0 && !hunting && agentState !== 'thinking' && (NOW % 4200) < 130;

  const sleeping = (NOW - lastActivity) > sleepAfterMs() && !dragging;

  let face = 'open', paws = 'rest';
  if (sleeping) { face = 'sleep'; paws = 'rest'; }
  else if (st > 0.3) { face = 'yawn'; }
  else if (jp > 0) { face = 'happy'; }
  else if (dragging) { face = 'lifted'; paws = 'dangle'; }
  else if (perched) { face = blink ? 'closed' : 'open'; paws = 'rest'; } // sitting on the text box
  else if (heat > 0.55) { face = 'overheat'; paws = 'drum'; }
  else if (hunting) { face = 'hunt'; paws = 'tucked'; }
  else if (agentState === 'thinking') { face = 'thinking'; /* paw drawn in buildSprite */ }
  else if (delighted) { face = 'happy'; paws = typing ? 'drum' : 'rest'; }
  else if (scrolling) { face = blink ? 'closed' : 'open'; paws = 'paper'; }
  else if (typing) { face = blink ? 'closed' : 'open'; paws = 'drum'; }
  else face = blink ? 'closed' : 'open';

  buildSprite(face, paws, NOW, st);

  // ---- pose transform (display space), anchored bottom-centre ----
  const char = cfg.character || 'claudecode';
  let sx = 1, sy = 1, ox = 0, oy = 0, skew = 0, rotate = 0;

  {
    // Custom animations for AI assistants
    const isDone = agentDoneStart > 0 && (NOW - agentDoneStart) < AGENT_DONE_MS;
    const doneProgress = isDone ? (NOW - agentDoneStart) / AGENT_DONE_MS : 0;

    if (char === 'claudecode') {
      if (isDone) {
        // Claude Code handles its own startY done bounce inside buildClaudeCodeBody
      } else if (scrolling) {
        oy += Math.sin(NOW / 600) * 0.5; // float very gently under parachute
      } else {
        oy += Math.sin(NOW / 600) * 1.2; // float up/down
      }
    } else if (char === 'claude') {
      if (isDone) {
        const scaleFactor = 1.0 + Math.sin(doneProgress * Math.PI * 4) * 0.15; // pulse 2 times
        sx = scaleFactor;
        sy = scaleFactor;
        ox += Math.sin(doneProgress * Math.PI * 12) * 1.5; // wiggle
      } else if (scrolling) {
        oy += Math.sin(NOW / 120) * 1.5; // rapid float/vibe
        rotate = (NOW / 120) % (Math.PI * 2); // spin when scrolling
      } else {
        oy += Math.sin(NOW / 600) * 2.0; // gentle float
      }
    } else if (char === 'chatgpt') {
      if (isDone) {
        rotate = doneProgress * Math.PI * 4; // 2 rotations
      } else if (scrolling) {
        rotate = (NOW / 120) % (Math.PI * 2); // spin OpenAI logo
        oy += Math.sin(NOW / 120) * 1.5;
      } else {
        oy += Math.sin(NOW / 500) * 2.0; // floating hover
      }
    } else if (char === 'copilot') {
      if (isDone) {
        oy += Math.sin(NOW / 60) * 1.5; // rapid happy bounce
      } else if (scrolling) {
        oy = -5 + Math.sin(NOW / 120) * 2.5; // propeller beanie flies up and bobs quickly
      } else {
        oy += Math.sin(NOW / 800) * 1.8; // mechanical float
      }
    } else if (char === 'gemini') {
      if (isDone) {
        const scaleFactor = 1.0 + Math.sin(doneProgress * Math.PI) * 0.4;
        sx = scaleFactor;
        sy = scaleFactor;
        rotate = doneProgress * Math.PI * 4;
      } else if (scrolling) {
        oy += Math.sin(NOW / 300) * 1.5;
      } else {
        oy += Math.sin(NOW / 700) * 2.2; // celestial float
      }
    } else if (char === 'ollama') {
      if (isDone) {
        // Ollama handles wiggling inside buildOllamaBody
      } else if (scrolling) {
        sy = 1.0 + Math.sin(NOW / 120) * 0.22; // giraffe neck stretch
      } else {
        oy += Math.sin(NOW / 1000) * 0.5; // slight head bob
      }
    } else if (char === 'openclaw') {
      if (isDone) {
        // OpenClaw handles sideways shuffle inside buildOpenClawBody
      } else if (scrolling) {
        oy += Math.sin(NOW / 150) * 1.0;
      } else {
        oy += Math.sin(NOW / 400) * 2.2; // cute float
      }
    } else if (char === 'antigravity') {
      if (isDone) {
        oy -= doneProgress * 15; // levitate 15px
        rotate = doneProgress * Math.PI * 4; // spin
      } else if (scrolling) {
        sy = -1; // invert rainbow arch upside down
        oy = -42 + Math.sin(NOW / 120) * 2.5; // shift and float
      } else {
        oy += Math.sin(NOW / 900) * 3.0; // slow celestial float
        skew += Math.sin(NOW / 500) * 0.05; // slow tilt
      }
    } else if (char === 'perplexity') {
      if (isDone) {
        const pulse = 1.0 + Math.sin(doneProgress * Math.PI * 4) * 0.12;
        sx = pulse;
        sy = pulse;
      } else if (scrolling) {
        skew = Math.sin(NOW / 80) * 0.25; // rapid geometric tilt shear
        oy += Math.sin(NOW / 100) * 1.2;
      } else {
        oy += Math.sin(NOW / 750) * 2.5; // smooth hover
        skew += Math.sin(NOW / 450) * 0.03; // slight geometric tilt
      }
    } else if (char === 'vscode') {
      if (isDone) {
        const scaleFactor = 1.0 + Math.sin(doneProgress * Math.PI * 4) * 0.15;
        sx = scaleFactor;
        sy = scaleFactor;
        rotate = doneProgress * Math.PI * 4;
      } else if (scrolling) {
        oy += Math.sin(NOW / 120) * 1.5;
        rotate = (NOW / 120) % (Math.PI * 2);
      } else {
        oy += Math.sin(NOW / 600) * 2.0;
      }
    } else if (char === 'codex') {
      if (isDone) {
        const scaleFactor = 1.0 + Math.sin(doneProgress * Math.PI * 4) * 0.15;
        sx = scaleFactor;
        sy = scaleFactor;
        rotate = doneProgress * Math.PI * 2;
      } else if (scrolling) {
        oy += Math.sin(NOW / 120) * 1.5;
        skew = Math.sin(NOW / 80) * 0.15;
      } else {
        oy += Math.sin(NOW / 600) * 2.0;
      }
    } else if (char === 'codewiki') {
      if (isDone) {
        const scaleFactor = 1.0 + Math.sin(doneProgress * Math.PI * 4) * 0.15;
        sx = scaleFactor;
        sy = scaleFactor;
        rotate = doneProgress * Math.PI * 2;
      } else if (scrolling) {
        oy += Math.sin(NOW / 120) * 1.5;
        skew = Math.sin(NOW / 80) * 0.15;
      } else {
        oy += Math.sin(NOW / 600) * 2.0;
      }
    }

    // Custom overheat animations for all AI assistants
    if (heat > 0.4) {
      const intensity = (heat - 0.4) / 0.6; // 0 to 1
      // Shake offset (applies to all assistants when hot to feel overloaded)
      ox += Math.sin(NOW / 22) * intensity * 1.6;
      
      switch (char) {
        case 'claudecode':
          oy += Math.sin(NOW / 35) * intensity * 2.0;
          skew += Math.sin(NOW / 25) * intensity * 0.15;
          break;
        case 'claude':
          const clPulse = 1.0 + Math.sin(NOW / 40) * intensity * 0.12;
          sx *= clPulse;
          sy *= clPulse;
          break;
        case 'chatgpt':
          oy += Math.sin(NOW / 20) * intensity * 3.0;
          rotate += Math.sin(NOW / 50) * intensity * 0.25;
          break;
        case 'copilot':
          rotate += Math.sin(NOW / 45) * intensity * 0.4;
          break;
        case 'gemini':
          rotate += (NOW / (250 - 180 * intensity)) % (Math.PI * 2);
          break;
        case 'ollama':
          const olPulse = Math.sin(NOW / 45) * intensity * 0.16;
          sx *= (1.0 + olPulse);
          sy *= (1.0 - olPulse);
          break;
        case 'openclaw':
          oy += Math.abs(Math.sin(NOW / 50)) * intensity * -7.0;
          break;
        case 'antigravity':
          ox += Math.sin(NOW / 35) * intensity * 3.5;
          oy += Math.cos(NOW / 35) * intensity * 3.5;
          skew += Math.sin(NOW / 55) * intensity * 0.18;
          break;
        case 'perplexity':
          const pxScale = Math.sin(NOW / 75) * intensity * 0.7;
          sx *= pxScale;
          break;
        case 'vscode':
          rotate += Math.sin(NOW / 35) * intensity * 0.35;
          break;
        case 'codex':
          const cxPulse = 1.0 + Math.sin(NOW / 55) * intensity * 0.15;
          sx *= cxPulse;
          sy *= cxPulse;
          break;
        case 'codewiki':
          const cwPulse = 1.0 + Math.sin(NOW / 55) * intensity * 0.15;
          sx *= cwPulse;
          sy *= cwPulse;
          break;
      }
    }

    // Custom stretch animations (float/hover high)
    if (st > 0) {
      switch (char) {
        case 'claude':
        case 'claudecode':
          oy -= st * 12;
          sy *= (1.0 + st * 0.35);
          sx *= (1.0 - st * 0.15);
          skew = Math.sin(NOW / 80) * st * 0.22;
          break;
        case 'chatgpt':
          oy -= st * 10;
          rotate = st * Math.PI * 2;
          sx *= (1.0 + st * 0.25);
          sy *= (1.0 + st * 0.25);
          break;
        case 'ollama':
          oy -= st * 16;
          sy *= (1.0 + st * 0.45);
          sx *= (1.0 - st * 0.15);
          skew = Math.sin(NOW / 70) * st * 0.12;
          break;
        case 'copilot':
          oy -= st * 20;
          rotate = Math.sin(NOW / 40) * st * 0.35;
          break;
        case 'gemini':
          oy -= st * 22;
          const gemScale = 1.0 + Math.sin(NOW / 60) * st * 0.25;
          sx *= gemScale;
          sy *= gemScale;
          if (Math.random() < 0.15) {
            hearts.push({ x: 30 + (Math.random() * 20 - 10), y: 40, born: NOW });
          }
          break;
        case 'openclaw':
          oy -= st * 8;
          sx *= (1.0 + st * 0.4);
          sy *= (1.0 - st * 0.2);
          skew = Math.sin(NOW / 50) * st * 0.15;
          break;
        case 'antigravity':
          oy -= st * 25;
          rotate = st * Math.PI * 2;
          skew = Math.sin(NOW / 100) * st * 0.3;
          break;
        case 'perplexity':
          oy -= st * 12;
          sx *= (1.0 + Math.sin(NOW / 50) * st * 0.3);
          sy *= (1.0 - Math.sin(NOW / 50) * st * 0.3);
          break;
        case 'vscode':
          oy -= st * 14;
          sx *= (1.0 - st * 0.4);
          skew = Math.sin(NOW / 60) * st * 0.45;
          break;
        case 'codex':
          oy -= st * 15;
          sx *= (1.0 + st * 0.35);
          sy *= (1.0 + st * 0.25);
          skew = Math.sin(NOW / 90) * st * 0.1;
          break;
        case 'codewiki':
          oy -= st * 15;
          sx *= (1.0 + st * 0.35);
          sy *= (1.0 + st * 0.25);
          skew = Math.sin(NOW / 90) * st * 0.1;
          break;
        default:
          oy -= st * 15;
          break;
      }
    }

    // Custom jump animations (rapid hover/glow)
    if (jp > 0) {
      const h = Math.sin(jp * Math.PI);
      oy -= h * 16;
      if (char === 'gemini' || char === 'chatgpt' || char === 'antigravity' || char === 'perplexity') {
        skew += Math.sin(NOW / 50) * 0.08 * h;
      }
    }
  }

  let pivotY = ANCHOR.gy;
  if (char === 'gemini') pivotY = 30; // Center of the star
  else if (char === 'chatgpt') pivotY = 40; // Center of the ChatGPT logo
  else if (char === 'claude') pivotY = 40; // Center of the new Claude logo
  else if (char === 'vscode') pivotY = 47; // Center of the VS Code logo
  else if (char === 'codex') pivotY = 48; // Center of the Codex cloud
  else if (char === 'codewiki') pivotY = 47; // Center of the Code Wiki logo
  if (dragging) {
    // No scale change — just a subtle horizontal sway so it feels "held"
    skew = Math.sin(NOW / 45) * shake * 0.14;
    ox += Math.sin(NOW / 42) * shake * 3;
  }
  if (hunting) {
      // Custom AI target acquisition lean
      const lean = Math.max(-8, Math.min(8, cursor.dx / 22));
      ox += lean;
      if (char === 'claude' || char === 'claudecode') {
        oy -= Math.abs(Math.sin(NOW / 100)) * 6; // bouncy hop
        skew += Math.sin(NOW / 60) * 0.15;
      } else if (char === 'chatgpt') {
        oy += Math.sin(NOW / 80) * 3; // alert hover jitter
      } else if (char === 'ollama') {
        oy -= 2;
        skew += Math.sign(cursor.dx) * 0.08;
      } else if (char === 'copilot') {
        oy += Math.sin(NOW / 100) * 2;
      } else if (char === 'gemini') {
        rotate = (NOW / 120) % (Math.PI * 2); // Rotate star on hunt
        oy -= 4 + Math.sin(NOW / 80) * 3;
      } else if (char === 'openclaw') {
        oy += Math.sin(NOW / 60) * 1.5; // rapid floating jitter
        skew += Math.sin(NOW / 40) * 0.05;
      } else if (char === 'antigravity') {
        oy += Math.sin(NOW / 120) * 2.2; // active float
        skew += Math.sin(NOW / 80) * 0.12; // active tilt
      } else if (char === 'perplexity') {
        oy += Math.sin(NOW / 100) * 1.8; // active hover
        skew += Math.sin(NOW / 70) * 0.08; // active tilt
      } else if (char === 'vscode') {
        oy += Math.sin(NOW / 120) * 1.5;
        rotate = (NOW / 120) % (Math.PI * 2);
      } else if (char === 'codex') {
        oy += Math.sin(NOW / 100) * 1.8;
        skew += Math.sin(NOW / 70) * 0.08;
      } else if (char === 'codewiki') {
        oy += Math.sin(NOW / 100) * 1.8;
        skew += Math.sin(NOW / 70) * 0.08;
      }
  }
  if (heat > 0.4) ox += Math.sin(NOW / 28) * heat * 1.4;

  const ax = ANCHOR.gx * K, ay = pivotY * K;
  dctx.save();
  dctx.imageSmoothingEnabled = false;
  dctx.translate(ax + ox * K, ay + oy * K);
  dctx.transform(sx, 0, skew, sy, 0, 0);
  if (rotate !== 0) dctx.rotate(rotate);
  dctx.translate(-ax, -ay);
  dctx.drawImage(buf, 0, 0, buf.width, buf.height, 0, 0, display.width, display.height);
  dctx.restore();
  updateOverlays();
  requestAnimationFrame(frame);
}



resize();
applySizeClass();
requestAnimationFrame(frame);
