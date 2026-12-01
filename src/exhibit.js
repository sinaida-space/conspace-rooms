// ── conspace-rooms · exhibit.js ─────────────────────────────────────────────
// Loop mode for a screen in a hall (?enter=keys&loop=15): the walk starts on
// its own and starts over every `loop` minutes, or soon after the closing
// card, with a new labyrinth each time. Nobody at the controls for a few
// seconds and the walk is idle: the view stands still and the souls come up
// on their own, each holding its question for a few seconds before it flies
// on (soulpath.js reads `idle` and `sayMs`).
//
// URL parameters:
//   loop=15     minutes before the walk starts over (1..120)
//   idle=8      seconds without a key, a touch or the controller before idle
//   card=25     seconds the closing card stays before the walk starts over

import { padIdleMs } from './gamepad.js';

const num = (k, d, lo, hi) => {
  const v = parseFloat(new URLSearchParams(location.search).get(k));
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;
};

export const loopMinutes = () => {
  const q = new URLSearchParams(location.search);
  return q.get('enter') === 'keys' && q.has('loop') ? num('loop', 15, 1, 120) : 0;
};

export function startExhibit() {
  const minutes = loopMinutes();
  if (!minutes) return null;
  const idleAfter = num('idle', 8, 2, 300) * 1000;
  const cardFor = num('card', 25, 5, 300);
  const t0 = performance.now();
  let lastKey = t0;
  const touch = () => { lastKey = performance.now(); };
  for (const ev of ['keydown', 'pointerdown', 'wheel']) addEventListener(ev, touch, { passive: true });

  // the menu keeps sound, volume, flicker and captions; leaving the walk is for the attendant
  for (const id of ['btn-main-screen', 'btn-finish', 'btn-clip']) document.getElementById(id)?.remove();
  document.body.classList.add('exhibit');   // no on-screen arrows or key legend: a hall has a controller (style.css)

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
    state.idle = Math.min(now - lastKey, padIdleMs()) > idleAfter;
    cardSince = document.getElementById('final-card') ? cardSince + 0.5 : 0;
    if (now - t0 > minutes * 60000 || cardSince > cardFor) {
      leaving = true;
      clearInterval(timer);
      restart();
    }
  }, 500);
  return state;
}

// Je suis le spectre d'une rose que tu portais hier au bal.
