// Headless gallery and UX regression suite:
// verifies gallery entry (hands and keyboard fallback), volume preservation,
// camera track cleanup on init/runtime errors, pending permission timeout and
// late stream disposal, idle reset, and browser HUD/dialog accessibility.
//
//   node gallery.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { readCsp } from '../tools/csp.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CSP = readCsp();

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm',
  '.task': 'application/octet-stream', '.tflite': 'application/octet-stream', '.mp3': 'audio/mpeg',
};

const MOCK_VISION = `
export const FilesetResolver = {
  async forVisionTasks() { return {}; }
};
export const HandLandmarker = {
  async createFromOptions() {
    return {
      detectForVideo() { return { landmarks: [], handednesses: [] }; },
      close() {},
    };
  }
};
export const FaceDetector = {
  async createFromOptions() {
    return {
      detectForVideo() {
        return { detections: window.__mockFace ? [{ boundingBox: { originX: 80, originY: 60, width: 120, height: 120 } }] : [] };
      },
      close() {},
    };
  }
};
`;

const server = http.createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const file = join(ROOT, path.endsWith('/') ? path + 'index.html' : path);
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
      'content-security-policy': CSP,
    }).end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end('not found');
  }
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({
  channel: process.env.SMOKE_CHANNEL ?? 'chrome',
  headless: true,
  args: [
    '--autoplay-policy=no-user-gesture-required',
    '--ignore-gpu-blocklist',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
  ],
});

const failures = [];
async function runCase(name, fn) {
  const context = await browser.newContext({ viewport: { width: 640, height: 400 } });
  const page = await context.newPage();
  const pageErrors = [];
  const external = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('request', r => {
    const u = r.url();
    if (/^https?:/.test(u) && !u.startsWith(base)) external.push(u);
  });
  try {
    await fn(page, context, pageErrors);
    assert.deepEqual(pageErrors, [], `unexpected pageerrors: ${pageErrors.join('; ')}`);
    assert.deepEqual(external, [], `unexpected external requests: ${external.join(', ')}`);
    console.log(`PASS  ${name}`);
  } catch (e) {
    console.error(`FAIL  ${name}: ${e.message}`);
    failures.push(`${name}: ${e.message}`);
  } finally {
    await context.close();
  }
}

// Helper injected into pages to fabricate a live canvas MediaStream track.
const FAKE_STREAM_HELPER = () => {
  window.__tracks = [];
  window.__makeStream = () => {
    const c = document.createElement('canvas');
    c.width = 160; c.height = 120;
    const g = c.getContext('2d');
    let tick = 0;
    const draw = () => { g.fillStyle = tick++ % 2 ? '#121' : '#131'; g.fillRect(0, 0, 160, 120); };
    draw();
    const id = setInterval(draw, 80);
    const stream = c.captureStream(15);
    const tr = stream.getVideoTracks()[0];
    const origStop = tr.stop.bind(tr);
    tr.stop = () => { clearInterval(id); origStop(); };
    window.__tracks.push(tr);
    return stream;
  };
};

try {
  // 1. Camera stays off until Space; camera refusal falls back to keyboard entry and preserves gallery volume.
  await runCase('gallery: camera denied -> keyboard entry preserves volume', async (page, context) => {
    await context.addInitScript(() => {
      localStorage.setItem('conspace-volume', '0.99');
      window.__gumCalls = 0;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          async getUserMedia() {
            window.__gumCalls++;
            throw new DOMException('Permission denied', 'NotAllowedError');
          },
        },
      });
    });
    await page.goto(`${base}/gallery.html?lang=en&seed=1224&tier=0&volume=0.23&idle=60`);
    await page.waitForSelector('#attract[data-camera-state="off"]');
    assert.equal(await page.evaluate(() => window.__gumCalls), 0, 'camera started before Space');

    await page.keyboard.press('Space');
    await page.waitForSelector('#attract[data-camera-state="error"]');
    assert.equal(await page.evaluate(() => window.__gumCalls), 1);

    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__app?.player && window.__app?.world && window.__app?.audio, null, { timeout: 60_000 });
    await page.waitForFunction(() => { const el = document.getElementById('loading'); return !el || el.classList.contains('gone'); }, null, { timeout: 60_000 });

    const state = await page.evaluate(() => ({
      mode: window.__app.player.mode,
      volume: window.__app.audio._volume,
    }));
    assert.equal(state.mode, 'keys');
    assert.equal(state.volume, 0.23);
  });

  // 2. MediaPipe bundle load error releases camera tracks and detaches video.
  await runCase('gallery: tracker module failure stops video track', async (page, context) => {
    await context.addInitScript(FAKE_STREAM_HELPER);
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { async getUserMedia() { return window.__makeStream(); } },
      });
    });
    await page.route('**/vendor/mediapipe/**/vision_bundle.mjs', route => route.abort('failed'));

    await page.goto(`${base}/gallery.html?lang=en&seed=1224&tier=0`);
    await page.waitForSelector('#attract[data-camera-state="off"]');
    await page.keyboard.press('Space');
    await page.waitForSelector('#attract[data-camera-state="error"]');

    const res = await page.evaluate(() => ({
      tracks: window.__tracks.map(t => t.readyState),
      videos: document.querySelectorAll('video').length,
    }));
    assert.deepEqual(res.tracks, ['ended'], 'video track stayed live after init error');
    assert.equal(res.videos, 0, 'video element stayed in DOM');
  });

  // 3. Pending getUserMedia timeout offers fallback and disposes late-resolving stream.
  await runCase('gallery: pending permission timeout + late stream disposal', async (page, context) => {
    await context.addInitScript(FAKE_STREAM_HELPER);
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia() {
            return new Promise(resolve => { window.__resolveLateGum = () => resolve(window.__makeStream()); });
          },
        },
      });
    });
    await page.goto(`${base}/gallery.html?lang=en&seed=1224&tier=0&camwait=1`);
    await page.waitForSelector('#attract[data-camera-state="off"]');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => document.getElementById('attract-line')?.textContent?.includes('Still waiting'), null, { timeout: 5_000 });

    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__app?.player, null, { timeout: 60_000 });

    await page.evaluate(async () => {
      window.__resolveLateGum();
      await new Promise(r => setTimeout(r, 50));
    });
    const states = await page.evaluate(() => window.__tracks.map(t => t.readyState));
    assert.deepEqual(states, ['ended'], 'stale stream was not stopped after fallback');
  });

  // 4. Runtime track stop on attract screen transitions to error state and allows keyboard entry.
  await runCase('gallery: track stop on attract screen recovers to fallback', async (page, context) => {
    await context.addInitScript(FAKE_STREAM_HELPER);
    await context.addInitScript(() => {
      window.__mockFace = false;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { async getUserMedia() { return window.__makeStream(); } },
      });
    });
    await page.route('**/vendor/mediapipe/**/vision_bundle.mjs', route =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: MOCK_VISION }));

    await page.goto(`${base}/gallery.html?lang=en&seed=1224&tier=0`);
    await page.waitForSelector('#attract[data-camera-state="off"]');
    await page.keyboard.press('Space');
    await page.waitForSelector('#attract[data-camera-state="ready"]', { timeout: 10_000 });

    await page.evaluate(() => {
      const tr = window.__tracks[0];
      tr.stop();
      tr.dispatchEvent(new Event('ended'));
    });
    await page.waitForSelector('#attract[data-camera-state="error"]', { timeout: 5_000 });

    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__app?.player?.mode === 'keys', null, { timeout: 60_000 });
  });

  // 5. Simulated face enters hands mode, preserves volume, and idle resets to attract screen.
  await runCase('gallery: face entry -> hands walk + idle reset', async (page, context) => {
    await context.addInitScript(FAKE_STREAM_HELPER);
    await context.addInitScript(() => {
      localStorage.setItem('conspace-volume', '0.99');
      window.__mockFace = true;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { async getUserMedia() { return window.__makeStream(); } },
      });
    });
    await page.route('**/vendor/mediapipe/**/vision_bundle.mjs', route =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: MOCK_VISION }));

    await page.goto(`${base}/gallery.html?lang=en&seed=1224&tier=0&volume=0.35&idle=5`);
    await page.waitForSelector('#attract[data-camera-state="off"]');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.__app?.player && window.__app?.audio, null, { timeout: 60_000 });
    await page.waitForFunction(() => { const el = document.getElementById('loading'); return !el || el.classList.contains('gone'); }, null, { timeout: 60_000 });

    const entered = await page.evaluate(() => ({
      mode: window.__app.player.mode,
      volume: window.__app.audio._volume,
      attractGone: document.getElementById('attract').classList.contains('gone'),
    }));
    assert.equal(entered.mode, 'hands');
    assert.equal(entered.volume, 0.35);
    assert.equal(entered.attractGone, true);

    await page.evaluate(() => { window.__mockFace = false; });
    await page.waitForFunction(() => !document.getElementById('attract')?.classList.contains('gone'), null, { timeout: 15_000 });
  });

  // 6. Browser mode UX checks: volume slider keeps menu open, confirmDialog Enter on No cancels.
  await runCase('browser: menu volume slider and confirmDialog keyboard a11y', async (page, context) => {
    await context.addInitScript(() => { localStorage.setItem('conspace-consent', '1'); });
    await page.goto(`${base}/index.html?lang=en&seed=1224&tier=0`);
    await page.locator('#btn-consent').click({ timeout: 30_000 });
    await page.locator('#mode-select [data-mode="keys"]').click({ timeout: 30_000 });
    await page.locator('#btn-enter').click();
    await page.waitForFunction(() => window.__app?.player, null, { timeout: 60_000 });
    await page.waitForFunction(() => { const el = document.getElementById('loading'); return !el || el.classList.contains('gone'); }, null, { timeout: 60_000 });

    await page.locator('#btn-menu').click();
    assert.equal(await page.locator('#hud-menu').isVisible(), true);
    await page.locator('#vol-range').click();
    assert.equal(await page.locator('#hud-menu').isVisible(), true, 'clicking volume slider closed the HUD menu');

    await page.locator('#btn-main-screen').click();
    await page.waitForSelector('.dialog');
    await page.keyboard.press('Tab');
    const focusedVal = await page.evaluate(() => document.activeElement?.dataset?.v);
    assert.equal(focusedVal, '0', 'Tab did not move focus to No button');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.dialog'), null, { timeout: 5_000 });
    assert.ok(page.url().includes('seed=1224'), 'Enter on No navigated away from walk');
  });

  // 7. Unattended reload auto-retries transient camera failure without Space.
  await runCase('gallery: reloaded session auto-retries transient camera error', async (page, context) => {
    await context.addInitScript(FAKE_STREAM_HELPER);
    await context.addInitScript(() => {
      sessionStorage.setItem('conspace-gallery-camera', '1');
      window.__mockFace = false;
      window.__gumAttempt = 0;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          async getUserMedia() {
            window.__gumAttempt++;
            if (window.__gumAttempt === 1) throw new DOMException('Camera busy', 'AbortError');
            return window.__makeStream();
          },
        },
      });
    });
    await page.route('**/vendor/mediapipe/**/vision_bundle.mjs', route =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: MOCK_VISION }));

    await page.goto(`${base}/gallery.html?lang=en&seed=1224&tier=0&camretry=1`);
    await page.waitForSelector('#attract[data-camera-state="ready"]', { timeout: 10_000 });
    assert.equal(await page.evaluate(() => window.__gumAttempt), 2);
  });

  // 8. Mid-walk camera drop in gallery clears hand state, keeps screen free of #pad, and resets on idle.
  await runCase('gallery: mid-walk track stop clears hands, skips #pad, resets on idle', async (page, context) => {
    await context.addInitScript(FAKE_STREAM_HELPER);
    await context.addInitScript(() => {
      window.__mockFace = true;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { async getUserMedia() { return window.__makeStream(); } },
      });
    });
    await page.route('**/vendor/mediapipe/**/vision_bundle.mjs', route =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: MOCK_VISION }));

    await page.goto(`${base}/gallery.html?lang=en&seed=1224&tier=0&idle=5`);
    await page.waitForSelector('#attract[data-camera-state="off"]');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.__app?.player?.mode === 'hands', null, { timeout: 60_000 });
    await page.waitForFunction(() => { const el = document.getElementById('loading'); return !el || el.classList.contains('gone'); }, null, { timeout: 60_000 });

    await page.evaluate(() => {
      const tr = window.__tracks[0];
      tr.stop();
      tr.dispatchEvent(new Event('ended'));
    });
    await page.waitForFunction(() => window.__app?.player?.mode === 'keys', null, { timeout: 5_000 });
    const mid = await page.evaluate(() => ({
      present: window.__app.player.hand.present,
      hasPad: !!document.getElementById('pad'),
    }));
    assert.equal(mid.present, false, 'hand state remained active after camera drop');
    assert.equal(mid.hasPad, false, 'clickable #pad mounted on cursor-less gallery screen');

    await page.waitForFunction(() => !document.getElementById('attract')?.classList.contains('gone'), null, { timeout: 15_000 });
  });

  if (failures.length) {
    console.error(`\n${failures.length} gallery/UX test(s) failed`);
    process.exitCode = 1;
  } else {
    console.log('\nAll 8 gallery/UX regression scenarios passed.');
  }
} finally {
  await browser.close();
  server.close();
}

// Je suis le spectre d'une rose que tu portais hier au bal.
