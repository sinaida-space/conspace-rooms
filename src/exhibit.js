// ── conspace-rooms · exhibit.js ─────────────────────────────────────────────
// Loop mode for a screen in a hall (?enter=keys&loop=15):
// - mounts a TV-style black frame with a border coloured by the current stage
//   and top broadcast credits (CONSPACE ROOMS · SOULS · Sinaida);
// - starts every cycle with an explicit start screen ("Как ты себя чувствуешь
//   сейчас?") so each visitor consciously enters and unlocks audio;
// - restarts cleanly after `loop` minutes, or soon after the closing card,
//   with a fresh labyrinth each time.
//
// URL parameters:
//   loop=15     minutes before the walk starts over (1..120)
//   idle=8      seconds without a key, a touch or the controller before idle
//   abandon=90  seconds without any input before returning to the start screen (0 disables)
//   card=25     seconds the closing card stays before the walk starts over

import { padIdleMs } from './gamepad.js';
import { getLang } from './i18n.js';

const num = (k, d, lo, hi) => {
  const v = parseFloat(new URLSearchParams(location.search).get(k));
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;
};

export const loopMinutes = () => {
  const q = new URLSearchParams(location.search);
  return q.get('enter') === 'keys' && q.has('loop') ? num('loop', 15, 1, 120) : 0;
};

function mountExhibitFrame() {
  if (document.getElementById('exhibit-frame')) return;
  document.body.classList.add('exhibit');
  document.body.dataset.stage = '0';

  const ru = getLang() !== 'en';
  const frame = document.createElement('div');
  frame.id = 'exhibit-frame';
  frame.setAttribute('aria-hidden', 'true');
  frame.innerHTML = `
    <div class="ex-bar ex-bar-top">
      <span class="ex-logo">CONSPACE ROOMS</span>
      <span class="ex-credits">${
        ru
          ? 'серия работ SOULS · Алиса Феер · uvaliss.ru'
          : 'SOULS series · Alisa Feer · uvaliss.ru'
      }</span>
    </div>
    <div class="ex-screen-border"></div>
    <div class="ex-bar ex-bar-bottom">
      <span class="ex-credits">${
        ru
          ? 'experience design: Sinaida (Зинаида Кривченко)'
          : 'experience design: Sinaida (Zinaida Krivchenko)'
      }</span>
      <span class="ex-site">sinaida.eu</span>
    </div>
  `;
  document.body.appendChild(frame);

  addEventListener('conspace:stage', e => {
    const st = e.detail?.stage;
    if (st === 0 || st === 1 || st === 2) document.body.dataset.stage = String(st);
  });
}

// Explicit threshold screen shown before every new exhibition cycle.
export function waitForExhibitStart() {
  mountExhibitFrame();
  const ru = getLang() !== 'en';
  const el = document.createElement('div');
  el.id = 'exhibit-start';
  el.innerHTML = `
    <div class="ex-start-panel">
      <p class="ex-start-q">${ru ? 'Как ты себя чувствуешь сейчас?' : 'How do\u00a0you feel right now?'}</p>
      <p class="ex-start-info">${
        ru
          ? 'Внутри 3\u00a0уровня: страх, память, принятие. Прогулка займёт до\u00a015\u00a0минут.'
          : '3\u00a0levels inside: fear, memory, acceptance. The walk takes up\u00a0to\u00a015\u00a0minutes.'
      }</p>
      <button type="button" id="btn-exhibit-start" class="btn-enter">${
        ru ? 'Нажми кнопку, чтобы войти' : 'Press a\u00a0button to\u00a0enter'
      }</button>
    </div>
  `;
  document.body.appendChild(el);
  const btn = el.querySelector('#btn-exhibit-start');
  btn?.focus({ preventScroll: true });

  return new Promise(resolve => {
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      removeEventListener('keydown', onKey);
      el.classList.add('ex-start-out');
      setTimeout(() => el.remove(), 360);
      resolve();
    };
    const onKey = e => {
      if (e.code === 'KeyF' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); go(); }
    };
    btn?.addEventListener('click', go);
    addEventListener('keydown', onKey);
  });
}

export function startExhibit() {
  const minutes = loopMinutes();
  if (!minutes) return null;
  mountExhibitFrame();
  const idleAfter = num('idle', 8, 2, 300) * 1000;
  const abandonRaw = new URLSearchParams(location.search).get('abandon');
  const abandonAfter = abandonRaw === '0' ? Infinity : num('abandon', 90, 15, 600) * 1000;
  const cardFor = num('card', 25, 5, 300);
  const t0 = performance.now();
  let lastKey = t0;
  const touch = () => { lastKey = performance.now(); };
  for (const ev of ['keydown', 'pointerdown', 'wheel']) addEventListener(ev, touch, { passive: true });

  // the menu keeps sound, volume, flicker and captions; leaving the walk is for the attendant
  for (const id of ['btn-main-screen', 'btn-finish', 'btn-clip']) document.getElementById(id)?.remove();

  const state = {
    idle: true,
    sayMs: 5000,          // how long a soul holds its question while the walk is idle
    soulGap: 9,           // seconds between two idle souls
  };

  // a fresh labyrinth: the same address without a pinned seed
  const restart = () => {
    const u = new URL(location.href);
    u.searchParams.delete('seed');
    document.body.classList.add('exhibit-leaving');
    setTimeout(() => location.replace(u), 1200);
  };

  let cardSince = 0, leaving = false;
  const timer = setInterval(() => {
    if (leaving) return;
    const now = performance.now();
    const quietMs = Math.min(now - lastKey, padIdleMs());
    state.idle = quietMs > idleAfter;
    cardSince = document.getElementById('final-card') ? cardSince + 0.5 : 0;
    const inEnding = !!(window.__app?.soul?.finale || window.__app?.soul?._flythrough);
    if (now - t0 > minutes * 60000 || cardSince > cardFor || (!inEnding && quietMs > abandonAfter)) {
      leaving = true;
      clearInterval(timer);
      restart();
    }
  }, 500);
  return state;
}

// Je suis le spectre d'une rose que tu portais hier au bal.
