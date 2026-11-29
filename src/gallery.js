// ── conspace-rooms · gallery.js ─────────────────────────────────────────────
// Gallery mode (/gallery): the piece as an installation on a projector or a
// screen with a webcam. No gates, no buttons: the camera starts right away
// and watches for a face. Someone stands in front of it for a moment and the
// walk begins, steered by hands. Nobody there for a while and the attract
// screen comes back; the page reloads behind it, so the next visitor walks a
// new labyrinth (the seed is the time of day).
//
// URL parameters:
//   lang=ru|en    language (Russian by default)
//   idle=40       seconds with nobody in front before the walk resets
//   card=25       seconds the card of questions stays up before the reset
//   volume=0.9    master volume, 0..1
//   seed=<int>    one fixed labyrinth instead of a new one each time
//
// All video stays in the browser, as in the ordinary gesture mode.
//
// The camera never starts on page load: the attendant turns it on with the
// space bar at opening. The tab remembers that until the browser closes, so
// the reload between visitors keeps it on and the next morning asks again.

import { HandInput } from './hands.js';
import { t } from './i18n.js';

const num = (k, d, lo, hi) => {
  const v = parseFloat(new URLSearchParams(location.search).get(k));
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;
};

export function createGallery() {
  const params = {
    idle: num('idle', 40, 5, 600),
    card: num('card', 25, 5, 300),
    volume: num('volume', 0.9, 0, 1),
    camWait: num('camwait', 8, 1, 60),
    camRetry: num('camretry', 0, 0, 60),
  };
  const RETRY_DELAYS = [6, 15, 30];
  const attract = document.getElementById('attract');
  const line = document.getElementById('attract-line');
  const note = document.getElementById('attract-note');
  // Single owner of camera state: off -> requesting -> loading -> ready | error.
  // gen invalidates in-flight camera requests on retry, cancel or fallback.
  let state = 'off';
  let gen = 0;
  let hands = null;
  let waitTimer = null;
  let retryTimer = null;
  let autoRetries = 0;
  let sessionOpened = false;
  let entered = false;
  let fallbackReady = false;
  let onWalkUpdate = null;
  let onWalkError = null;
  let lastActivity = performance.now();
  let watchTimer = null;

  const show = (text) => { if (text) line.textContent = text; attract.classList.remove('gone'); };
  const hide = () => attract.classList.add('gone');
  const clearWait = () => { if (waitTimer) { clearTimeout(waitTimer); waitTimer = null; } };
  const clearRetry = () => { if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; } };
  const stopStream = s => { try { s?.getTracks().forEach(tr => tr.stop()); } catch (e) {} };
  const setStatus = (next, text) => {
    state = next;
    attract.dataset.cameraState = next;
    if (text !== undefined) line.textContent = text;
  };
  const touchActivity = () => { lastActivity = performance.now(); };

  function handleCameraError(myGen, err, isInit) {
    if (myGen !== gen) return;
    clearWait();
    clearRetry();
    const prev = hands;
    hands = null;
    prev?.stop();
    setStatus('error');
    if (entered) {
      touchActivity();
      onWalkError?.(err);
    } else {
      fallbackReady = true;
      line.textContent = t(isInit ? 'galleryNoCam' : 'galleryRetry');
      note.textContent = t('galleryCam');
      const denied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
      if (!denied && sessionOpened && autoRetries < RETRY_DELAYS.length) {
        const delay = params.camRetry > 0 ? params.camRetry : RETRY_DELAYS[autoRetries];
        autoRetries++;
        retryTimer = setTimeout(() => {
          retryTimer = null;
          if (myGen !== gen || entered || state !== 'error') return;
          initCamera();
        }, delay * 1000);
      }
    }
  }

  async function initCamera() {
    const myGen = ++gen;
    clearWait();
    clearRetry();
    const prev = hands;
    hands = null;
    prev?.stop();
    fallbackReady = false;
    setStatus('requesting', t('galleryRequesting'));
    note.textContent = t('galleryCam');

    waitTimer = setTimeout(() => {
      waitTimer = null;
      if (myGen !== gen || entered || (state !== 'requesting' && state !== 'loading')) return;
      fallbackReady = true;
      line.textContent = t('galleryWaiting');
    }, params.camWait * 1000);

    let stream = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('camera api unavailable');
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240, facingMode: 'user' } });
      if (myGen !== gen || entered) { stopStream(stream); return; }

      setStatus('loading', t('galleryLoading'));
      const h = new HandInput(
        s => onWalkUpdate?.(s),
        err => handleCameraError(myGen, err, false),
        { faces: true },
      );
      hands = h;
      await h.start(stream);
      stream = null;
      if (myGen !== gen || entered) { h.stop(); if (hands === h) hands = null; return; }

      clearWait();
      clearRetry();
      autoRetries = 0;
      fallbackReady = false;
      setStatus('ready', t('galleryCome'));
    } catch (e) {
      if (stream) stopStream(stream);
      if (myGen !== gen) return;
      console.warn('[gallery] camera unavailable:', e);
      handleCameraError(myGen, e, true);
    }
  }

  // F for full screen, for setups without a kiosk flag, is in main.js (every mode)

  return {
    params,
    get hands() { return hands; },
    get state() { return state; },

    attachWalk({ onUpdate, onError }) {
      onWalkUpdate = onUpdate;
      onWalkError = onError;
      if (state !== 'ready' || !hands) onWalkError?.(new Error('camera not ready'));
    },

    // Start the camera and the detectors while the attract screen is up.
    async startCamera() {
      let on = false;
      try { on = sessionStorage.getItem('conspace-gallery-camera') === '1'; } catch (e) { /* storage blocked: ask each time */ }
      if (!on) {
        setStatus('off', t('galleryStart'));
        note.textContent = t('galleryCam');
        await new Promise(res => {
          const key = e => { if (e.code === 'Space') { e.preventDefault(); e.stopImmediatePropagation(); removeEventListener('keydown', key); res(); } };
          addEventListener('keydown', key);
        });
        try { sessionStorage.setItem('conspace-gallery-camera', '1'); } catch (e) {}
      }
      sessionOpened = true;
      await initCamera();
    },

    // Resolves once someone has faced the screen for most of a second, or,
    // when the camera is unavailable or timed out, on any key/click (Space retries).
    waitForVisitor() {
      return new Promise(res => {
        const cleanup = () => {
          clearInterval(timer);
          removeEventListener('keydown', onKey);
          removeEventListener('pointerdown', onPointer);
        };
        const enter = mode => {
          if (entered) return;
          entered = true;
          clearWait();
          clearRetry();
          cleanup();
          if (mode === 'keys') {
            gen++;
            const prev = hands;
            hands = null;
            prev?.stop();
            touchActivity();
          }
          hide();
          res({ mode, cameraStream: null });
        };
        let held = 0;
        const timer = setInterval(() => {
          if (state !== 'ready' || !hands) { held = 0; return; }
          held = hands.faceWithin(400) ? held + 0.2 : 0;
          if (held >= 0.8) enter('hands');
        }, 200);
        const onKey = e => {
          if (!fallbackReady || e.repeat) return;
          if (e.code === 'Space') { e.preventDefault(); autoRetries = 0; initCamera(); return; }
          if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key) || e.code === 'KeyF') return;
          enter('keys');
        };
        const onPointer = () => { if (fallbackReady) enter('keys'); };
        addEventListener('keydown', onKey);
        addEventListener('pointerdown', onPointer);
      });
    },

    // While walking: nobody in front (or no input in keyboard fallback) for
    // `idle` seconds, or the closing card has had its time, reloads for the next visitor.
    watch() {
      if (watchTimer) return;
      touchActivity();
      if (hands) hands.lastPresence = performance.now();
      for (const ev of ['keydown', 'pointerdown', 'pointermove', 'wheel']) addEventListener(ev, touchActivity, { passive: true });
      let cardSince = 0, leaving = false;
      watchTimer = setInterval(() => {
        if (leaving) return;
        const card = document.getElementById('final-card');
        cardSince = card ? cardSince + 1 : 0;
        const empty = (state === 'ready' && hands)
          ? hands.idleMs() > params.idle * 1000
          : (performance.now() - lastActivity > params.idle * 1000);
        if (empty || cardSince > params.card) {
          leaving = true;
          clearInterval(watchTimer);
          hands?.stop();
          show(t('galleryBye'));
          note.textContent = '';
          setTimeout(() => location.reload(), 1800);
        }
      }, 1000);
    },
  };
}

// Je suis le spectre d'une rose que tu portais hier au bal.
