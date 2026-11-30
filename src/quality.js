// One dial every module reads. Tiers: 2 high, 1 medium, 0 low.
// Generalized foundation module — tiers carry no artwork-specific fields.
import { detectDevice } from './device.js';

const TABLE = [
  // density: how many candles and things a chunk sets out (1 = the old count); the
  // governor stepping down thins the chunks built after it
  { name: 'LOW',    pixelRatio: 1,   post: false, particles: 900,  segments: 16, density: 0.6 },
  { name: 'MEDIUM', pixelRatio: 1.25, post: true, particles: 2000, segments: 24, density: 1.5 },
  { name: 'HIGH',   pixelRatio: 1.5,  post: true, particles: 3200, segments: 32, density: 2 }, // CRT post hides the difference from 2×
];

export class Quality {
  constructor() {
    this.device = detectDevice();
    this.isMobile = this.device.isMobile;
    const forced = new URLSearchParams(location.search).get('tier');
    // a tier remembered by an earlier version is let go: the detection decides each visit
    try { localStorage.removeItem('conspace-tier'); } catch (e) { /* storage blocked */ }
    this.forced = forced !== null;
    this.tier = forced !== null ? +forced : this.detect();
    this.tier = Math.max(0, Math.min(2, this.tier | 0));
    // FPS governor state
    this._samples = [];
    this._cooldown = 0;
    this.scale = 1;          // render scale, 1 down to 0.6 (govern)
    this.onDowngrade = null;
  }

  detect() {
    if (this.device.isPhone) return 0; // phones: fixed low tier, governor cannot step up
    if (this.device.isTablet) return 1; // tablets: mid tier, governor may still step down
    // probe GPU name via a throwaway context
    let gpu = '';
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
    } catch (e) { /* no webgl — main.js will show an error anyway */ }
    // a two-core machine starts low: shadows and the denser chunks would not keep up
    if (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2) return 0;
    // HIGH only for the strong graphics chips. A chunk keeps the density it was
    // built with, so a laptop that starts high and is stepped down stays slow
    // until the visit ends: everything else starts at MEDIUM (base Apple M
    // chips, integrated Intel and AMD, and browsers that hide the name)
    if (/(nvidia|geforce|rtx|gtx|quadro|radeon (rx|pro)|apple m\d+ (pro|max|ultra)|intel.*arc)/i.test(gpu)) return 2;
    return 1;
  }

  get p() { return TABLE[this.tier]; }
  // the pixel ratio to render at: the tier's, never above the screen's, times
  // the render scale the governor lowers once the tiers have run out
  get pixelRatio() { return Math.min(this.p.pixelRatio, devicePixelRatio) * this.scale; }
  get canHands() { // hand tracking only where the GPU can afford a second model
    return !this.device.isPhone && this.tier >= 1 && this.device.hasCamera;
  }

  resetSamples() {
    this._samples.length = 0;
  }

  // called each frame with raw delta time; steps tier down under sustained low FPS
  govern(dt) {
    if (dt <= 0 || dt > 2) return; // ignore zero-delta frames and background-tab wakeups
    this._cooldown -= Math.min(dt, 0.1);
    this._samples.push(dt);
    if (this._samples.length < 120) return;
    // the median frame, so one hitch (a chunk built, a stage changed) is not read as a slow machine
    const median = this._samples.sort((a, b) => a - b)[60];
    this._samples.length = 0;
    const target = this.isMobile ? 1 / 24 : 1 / 52; // desktop aims for 60: step down below ~52
    if (median <= target || this._cooldown > 0) return;
    // a desktop never drops to tier 0: that tier has no lamp shadows and a
    // denser fog, and the whole corridor would change its light mid-walk.
    // At the lowest tier allowed it renders fewer pixels instead, which the
    // television of the post pass hides, down to 0.6 of them
    if (this.tier <= (this.isMobile ? 0 : 1)) {
      if (this.scale <= 0.6) return;
      this.scale = Math.max(0.6, +(this.scale - 0.15).toFixed(2));
      this._cooldown = 8;
      console.warn('[quality] sustained low fps — render scale', this.scale);
    } else {
      this.tier--;
      this._cooldown = 12; // don't cascade
      console.warn('[quality] sustained low fps — stepping down to', this.p.name);
    }
    if (this.onDowngrade) this.onDowngrade(this.tier);
  }

  persist(allowed) {
    if (!allowed) return;
    try { localStorage.setItem('conspace-tier', String(this.tier)); } catch (e) {}
  }
}

// Je suis le spectre d'une rose que tu portais hier au bal.
