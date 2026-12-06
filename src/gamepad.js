// ── conspace-rooms · gamepad.js ─────────────────────────────────────────────
// A game controller walks the labyrinth too (standard mapping: Xbox,
// PlayStation, Switch Pro, Steam Deck). Read once a frame, nothing asked of
// the visitor and nothing stored or sent: the browser only lets the page see
// a controller after one of its buttons is pressed.
//   left stick   walk and step aside        right stick   look round
//   RT or L3     run                        A             look at a work / touch
//   B            close, stop                Y             back to the middle
//   D-pad        walk and turn (moves in the menu)
//   Start        menu (D-pad moves in it, A chooses)
//   on any screen with buttons (language, welcome, a question, the card):
//   D-pad or left stick moves between them, A presses, B says no

const DEAD = 0.18;
const dz = v => (Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (1 - DEAD));
const prev = [];
let lastInput = -Infinity;   // performance.now() of the last press or tilt, for the idle watch (exhibit.js)
export const padIdleMs = () => performance.now() - lastInput;

// The screens that sit over the walk or come before it: the D-pad (or the
// left stick) moves between their buttons and A presses one, B means no.
const SCREENS = '.dialog, #final-card, #farewell, #world-broken, #lang-gate, #cookie-gate, #welcome, #exhibit-modes, #exhibit-start';
const shown = el => !el.classList.contains('hidden') && el.getClientRects().length > 0;
function openScreen() {
  return [...document.querySelectorAll(SCREENS)].find(shown) || null;
}
function screenButtons(screen) {
  return [...screen.querySelectorAll('button:not([disabled]):not(#wordmark), a.fc-souls')].filter(shown);
}
const navPrev = [];
let navRepeat = 0;
// once a frame on every screen, the walk included: true while a screen holds the buttons
function navigateScreens(gp, now) {
  const screen = openScreen();
  if (!screen) return false;
  const b = i => !!gp.buttons[i]?.pressed;
  const down = i => b(i) && !navPrev[i];
  const stickY = gp.axes[1] || 0, stickX = gp.axes[0] || 0;
  const back = b(12) || b(14) || stickY < -0.6 || stickX < -0.6;
  const fwd = b(13) || b(15) || stickY > 0.6 || stickX > 0.6;
  const list = screenButtons(screen);
  let step = 0;
  if (back || fwd) {
    if (now >= navRepeat) { step = back ? -1 : 1; navRepeat = now + (navRepeat === 0 ? 450 : 220); }   // held: a pause, then a steady repeat
  } else navRepeat = 0;
  if (step && list.length) {
    const i = list.indexOf(document.activeElement);
    const next = list[i < 0 ? (step > 0 ? 0 : list.length - 1) : (i + step + list.length) % list.length];
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  if (down(0)) {
    const target = list.includes(document.activeElement) ? document.activeElement : list[0];
    target?.click();
  }
  if (down(1)) screen.querySelector('.dialog-no')?.click();
  for (let i = 0; i < gp.buttons.length; i++) navPrev[i] = b(i);
  return true;
}

// The screens before the walk have no frame loop of their own: this one runs
// until the walk's loop takes over (pollGamepad below handles both then).
let walkPolls = false;
export function startScreenPad() {
  const tick = () => {
    if (walkPolls) return;
    const gp = activePad();
    if (gp) { markInput(gp); navigateScreens(gp, performance.now()); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function activePad() {
  const pads = navigator.getGamepads?.() || [];
  return [...pads].find(p => p && p.connected) || null;
}
function markInput(gp) {
  if (gp.buttons.some(x => x?.pressed) || gp.axes.some(a => Math.abs(a) > 0.3)) lastInput = performance.now();
}

function key(code, type = 'keydown') {
  dispatchEvent(new KeyboardEvent(type, { code, key: code === 'Space' ? ' ' : code, bubbles: true }));
}

// once a frame, before the player moves: sets player.pad, fires the buttons
export function pollGamepad(player, router) {
  walkPolls = true;
  const gp = activePad();
  if (!gp) { if (player) player.pad = null; return; }
  markInput(gp);
  const b = i => !!gp.buttons[i]?.pressed;
  if (navigateScreens(gp, performance.now())) {   // a screen over the walk: its buttons, the walk stands
    if (player) player.pad = null;
    for (let i = 0; i < gp.buttons.length; i++) prev[i] = b(i);
    return;
  }
  const ax = i => dz(gp.axes[i] || 0);
  const menu = document.getElementById('hud-menu');
  const inMenu = menu && !menu.classList.contains('hidden');
  // the D-pad walks too, outside the menu: arcade sticks and pads switched to
  // digital send their directions as these four buttons
  const dp = (i, j) => (inMenu ? 0 : (b(i) ? 1 : 0) - (b(j) ? 1 : 0));
  const clamp = v => Math.max(-1, Math.min(1, v));
  if (player) {
    player.pad = {
      walk: clamp(-ax(1) + dp(12, 13)), strafe: ax(0), turn: clamp(ax(2) + dp(15, 14)), look: ax(3),
      run: (gp.buttons[7]?.value || 0) > 0.4 || b(10),
    };
  }
  const down = i => b(i) && !prev[i];
  if (down(0)) {
    if (inMenu) { if (menu.contains(document.activeElement)) document.activeElement.click(); }   // never a work behind the menu
    else router.emit('pick');
  }
  if (down(1)) { if (inMenu) key('Escape'); else router.emit('halt'); }
  if (down(3)) { key('Space'); key('Space', 'keyup'); }
  if (down(9)) key('Tab');
  if (inMenu && down(12)) key('ArrowUp');
  if (inMenu && down(13)) key('ArrowDown');
  for (let i = 0; i < gp.buttons.length; i++) prev[i] = b(i);
}

// Je suis le spectre d'une rose que tu portais hier au bal.
