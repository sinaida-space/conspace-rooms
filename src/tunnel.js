// ── conspace-rooms · tunnel.js ──────────────────────────────────────────────
// The crossing between stages: an old computer loading the next room.
// Walking through a portal the screen goes black, and in its middle two DOS
// lines are typed, one closing the stage left behind, one opening the next.
// While it is black the world underneath is not drawn at all, so the whole
// machine works on the new stage (its colours, its canvases, its rooms,
// its shaders). The black stays until that work is done, however long a
// slow computer needs, and never shorter than the two lines take to read;
// then the new stage is drawn a few frames under the cover (its shaders and
// textures go to the GPU there, not in the first frame seen) and the black
// lifts onto it.
// The API (start, seek, render, active, covering, thick) is shared with the
// crossing's sound (audio.js), soulpath.js and the checks (tests/portal.mjs).
import { t as tr } from './i18n.js';

const IN = 0.45;            // seconds: the screen going black
const MIN_HOLD = 1.8;       // seconds black at the least, so both lines can be read
const MAX_HOLD = 14;        // seconds black at the most, whatever is still unbuilt
const PRIME = 4;            // frames of the new stage drawn under the black before it lifts
const OUT = 0.6;            // seconds: the black lifting
const TYPE = 0.035;         // seconds a character
const TYPE_AT = 0.3;        // seconds: the first line starts as the screen is nearly black
const LINE_GAP = 0.25;      // seconds between the two lines
export const TUNNEL_SWAP = IN;                          // the world underneath changes once the screen is black
export const TUNNEL_TIMES = { inT: IN, hold: MIN_HOLD, out: OUT, typeAt: TYPE_AT };   // for the crossing's sound (audio.js)

export function createTunnel() {
  const el = document.createElement('div');
  el.id = 'portal-boot';
  el.setAttribute('aria-live', 'polite');
  el.innerHTML = '<div class="pb-lines"></div>';
  document.body.appendChild(el);
  const box = el.querySelector('.pb-lines');

  // t: seconds into the crossing, -1 when none runs · phase: 'in' | 'black' | 'prime' | 'out'
  // the clock is the wall clock, not frames: a slow machine types as fast and waits as long
  let t = -1, t0 = 0, phase = null, blackAt = 0, primed = 0, outAt = 0, frozen = false, typedBy = 0;
  let swap = null, done = null, ready = null, onOpen = null;

  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // The typing is a CSS animation, not JavaScript: a black cover with the
  // cursor at its edge steps aside one character at a time (a transform,
  // which the browser moves off the main thread), so the letters come at an
  // even pace while the main thread is busy building the next stage.
  const typeLines = lines => {
    const n = lines.map(l => l.length);                // the full text is laid out from the start: the block never moves
    const start = [TYPE_AT, TYPE_AT + n[0] * TYPE + LINE_GAP];
    box.innerHTML = lines.map((l, i) => `<div class="pb-line"><span>${esc(l)}</span>`
      + `<span class="pb-cover" style="--n:${n[i]};--d:${(n[i] * TYPE).toFixed(3)}s;--at:${start[i]}s">`
      + `<b style="--on:${start[i]}s;--off:${i ? 999 : start[1]}s"><i>_</i></b></span></div>`).join('');
    // the cover travels the line's measured width: the font's advance, not the ch unit, which can differ
    for (const line of box.children) line.lastChild.style.setProperty('--w', line.firstChild.getBoundingClientRect().width + 'px');
    return start[1] + n[1] * TYPE;
  };
  const finish = () => {
    t = -1; phase = null;
    el.classList.remove('on');
    const f = done; done = null; f?.();
  };

  return {
    get active() { return t >= 0; },
    // the screen is black: the world under it is not drawn (main.js)
    get covering() { return phase === 'black'; },
    // the black stands: heavy work (shaders, canvases, rooms) may take all the frame
    get thick() { return phase === 'black' || phase === 'prime'; },
    get fog() { return 1; },
    tintFog() {},
    // from, to: stage numbers · onSwap: called once the screen is black
    // (change the world there) · onDone: once it has lifted · opts.ready:
    // true when the new stage is built · opts.onOpen: as the black lifts
    start(from, to, onSwap, onDone, opts = {}) {
      if (t >= 0) { const f = swap; swap = null; f?.(); finish(); }   // one still running ends first
      t = 0; t0 = performance.now(); phase = 'in'; blackAt = IN; primed = 0;
      swap = onSwap; done = onDone; ready = opts.ready || null; onOpen = opts.onOpen || null;
      const L = tr('portalBoot')?.[to] || ['', ''];
      el.classList.remove('out');
      typedBy = typeLines([L[0] || '', L[1] || '']) + 0.4;
      el.classList.add('on');
    },
    // checks only: hold the crossing at a moment (seconds), or let it go on (null)
    seek(x) {
      if (frozen && x == null && t >= 0) t0 = performance.now() - t * 1000;   // let go: the clock carries on from there
      frozen = x != null;
      if (!frozen || t < 0) return;
      t = x;
      phase = x < IN ? 'in' : x < IN + MIN_HOLD ? 'black' : 'out';
    },
    // once a frame, after the world is drawn (or not drawn, while black)
    render(dt) {
      if (t < 0) return;
      if (!frozen) t = (performance.now() - t0) / 1000;
      if (phase === 'in' && t >= IN) { phase = 'black'; blackAt = t; }
      if (swap && t >= TUNNEL_SWAP) { const f = swap; swap = null; f(); }
      if (phase === 'black' && !frozen) {
        const black = t - blackAt;
        if ((black >= MIN_HOLD && t >= typedBy && (!ready || ready())) || black >= MAX_HOLD) phase = 'prime';
      } else if (phase === 'prime' && !frozen) {
        if (++primed >= PRIME) {
          phase = 'out'; outAt = t;
          el.classList.add('out');
          const f = onOpen; onOpen = null; f?.();
        }
      } else if (phase === 'out' && !frozen && t >= outAt + OUT) finish();
    },
    dispose() { el.remove(); },
  };
}

// Je suis le spectre d'une rose que tu portais hier au bal.
