/**
 * Hit-area audit (docs/prd/lantern-drift-fixes.md, Step 0).
 *
 * Measures every control on every Companion screen, the extension popup,
 * the Meet prompt and the website, and records its visible box and its
 * clickable area. The clickable area is probed with elementFromPoint(), so
 * padding, an invisible ::before, or something covering the control all
 * count the way a real click would.
 *
 * It reports, it never fails: the suite skips it. Run it on its own:
 *   HIT_AREA_AUDIT=1 npx playwright test tests/hit-area-audit.spec.js --workers=1
 * Results: test-results/hit-area-audit.json and test-results/hit-area-audit.md
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { openCompanion } from './support/open-companion.js';
import { installLevelDriver, setLevelDb } from './support/drive-level.js';
import { completeCalibrationSteps, startRoomStep } from './support/complete-calibration-steps.js';

test.skip(!process.env.HIT_AREA_AUDIT, 'Hit-area audit: run with HIT_AREA_AUDIT=1');

const PRE = { width: 382, height: 512 };
const LEGACY = { id: 'old', name: 'Home Office', speakingDb: -30, spreadDb: 4, calibratedTs: 1 };
const CURRENT = { id: 'k', name: 'Kitchen', speakingDb: -30, spreadDb: 4, calibratedTs: 2, peakDb: 2.4, roomNoiseDb: -49 };
const rows = [];

async function seed(page, profiles) {
  await page.addInitScript((p) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('mezzoProfiles', JSON.stringify(p));
    localStorage.setItem('mezzoHasStartedMonitoring', 'true');
  }, profiles);
}

/**
 * Runs in the page. For each visible control inside `rootSel` (or inside
 * `#host`'s shadow root), probes a grid of points from 24px outside its box
 * and keeps the extent of the points that resolve to the control or one of
 * its descendants.
 */
function measureInPage({ rootSel, shadow }) {
  const doc = shadow ? document.getElementById('host').shadowRoot : document;
  const scope = shadow ? doc : document.querySelector(rootSel);
  if (!scope) return [];
  const SEL = 'button, a[href], input:not([type="hidden"]), label, select, textarea, summary, [role="button"], [role="option"], [role="menuitem"], [tabindex]:not([tabindex="-1"])';
  const PAD = 24;
  const vw = window.innerWidth, vh = window.innerHeight;
  const els = [...scope.querySelectorAll(SEL)].filter((el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) return false; // visually hidden inputs (a label carries the click)
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
  });
  const hits = (el, x, y) => {
    if (x < 0 || y < 0 || x >= vw || y >= vh) return false;
    const t = doc.elementFromPoint(x, y);
    return Boolean(t) && (t === el || el.contains(t));
  };
  const out = [];
  for (const el of els) {
    const r = el.getBoundingClientRect();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const x0 = Math.floor(r.left - PAD), x1 = Math.ceil(r.right + PAD);
    const y0 = Math.floor(r.top - PAD), y1 = Math.ceil(r.bottom + PAD);
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        if (hits(el, x + 0.5, y + 0.5)) {
          if (x < minX) minX = x; if (x + 1 > maxX) maxX = x + 1;
          if (y < minY) minY = y; if (y + 1 > maxY) maxY = y + 1;
        }
      }
    }
    let ancestorHidden = false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement || n.getRootNode()?.host) {
      if (Number(getComputedStyle(n).opacity) === 0) { ancestorHidden = true; break; }
    }
    const name = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent || el.tagName)
      .replace(/\s+/g, ' ').trim().slice(0, 40);
    let clickable = null;
    if (minX !== Infinity) {
      // The grid finds the area to within a pixel; bisect each edge along
      // the area's middle row and column to get it to 0.05px.
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      const edge = (inside, outside, test) => { for (let k = 0; k < 12; k++) { const m = (inside + outside) / 2; if (test(m)) inside = m; else outside = m; } return inside; };
      const atX = (x) => hits(el, x, cy), atY = (y) => hits(el, cx, y);
      const left = atX(cx) ? edge(cx, minX - 1, atX) : minX;
      const right = atX(cx) ? edge(cx, maxX + 1, atX) : maxX;
      const top = atY(cy) ? edge(cy, minY - 1, atY) : minY;
      const bottom = atY(cy) ? edge(cy, maxY + 1, atY) : maxY;
      clickable = { left, top, right, bottom, width: right - left, height: bottom - top };
    }
    out.push({
      name,
      selector: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''),
      visible: { width: +r.width.toFixed(1), height: +r.height.toFixed(1) },
      clickable,
      transparent: ancestorHidden,
    });
  }
  // A clickable area that reaches into the Range Ring's circle.
  const ring = scope.querySelector && scope.querySelector('.mezzo-ring');
  if (ring) {
    const rr = ring.getBoundingClientRect();
    const cx = rr.left + rr.width / 2, cy = rr.top + rr.height / 2, rad = rr.width / 2;
    for (const o of out) {
      const c = o.clickable; if (!c) continue;
      const nx = Math.max(c.left, Math.min(cx, c.right)), ny = Math.max(c.top, Math.min(cy, c.bottom));
      if (Math.hypot(nx - cx, ny - cy) < rad - 0.5) o.coversRing = true;
    }
  }
  // Overlaps between clickable areas (more than half a pixel each way).
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i].clickable, b = out[j].clickable;
      if (!a || !b) continue;
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > 0.5 && oy > 0.5) {
        (out[i].overlaps ||= []).push(out[j].name);
        (out[j].overlaps ||= []).push(out[i].name);
      }
    }
  }
  return out;
}

async function record(page, screen, rootSel, { shadow = false, settle = 350 } = {}) {
  await page.waitForTimeout(settle); // let screen fades finish
  const found = await page.evaluate(measureInPage, { rootSel, shadow });
  expect(found.length, `${screen}: found controls`).toBeGreaterThan(0);
  for (const f of found) rows.push({ screen, ...f });
}

test.afterAll(() => {
  if (!rows.length) return;
  const dir = path.resolve('test-results');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'hit-area-audit.json'), JSON.stringify(rows, null, 2));
  const fmt = (b) => (b ? `${+b.width.toFixed(1)}×${+b.height.toFixed(1)}` : 'not clickable');
  const meets = (r) => (r.clickable && r.clickable.width >= 43.5 && r.clickable.height >= 43.5 ? 'yes' : 'no');
  const lines = ['| Screen | Control | Visible | Clickable | Meets 44 | Notes |', '|---|---|---|---|---|---|'];
  for (const r of rows) {
    const notes = [r.transparent ? 'hidden (opacity 0)' : '', r.overlaps ? `overlaps ${r.overlaps.join(', ')}` : '', r.coversRing ? 'covers the ring' : ''].filter(Boolean).join('; ');
    lines.push(`| ${r.screen} | ${r.name.replace(/\|/g, '/')} | ${fmt(r.visible)} | ${fmt(r.clickable)} | ${meets(r)} | ${notes} |`);
  }
  fs.writeFileSync(path.join(dir, 'hit-area-audit.md'), lines.join('\n') + '\n');
});

test.describe('Hit-area audit', () => {
  test('first-time path: Welcome, Step 1 prep, listening, Step 2 prep, result, naming, Ready (temporary)', async ({ page, context }) => {
    test.setTimeout(90000);
    const pip = await openCompanion(page, context);
    await pip.setViewportSize(PRE);
    await installLevelDriver(page, { speakingDb: 0 });
    await setLevelDb(page, -40);
    await record(pip, 'Welcome', '.pip-screen-welcome');
    await pip.locator('button:has-text("Create speaking profile")').click();
    await record(pip, 'Step 1 prep', '.pip-screen-prep-room');
    await startRoomStep(pip);
    await expect(pip.locator('.pip-screen-calibrating')).toBeVisible();
    await record(pip, 'Listening', '.pip-screen-calibrating', { settle: 200 });
    await expect(pip.locator('.pip-screen-prep-voice')).toBeVisible({ timeout: 10000 });
    await record(pip, 'Step 2 prep', '.pip-screen-prep-voice');
    await pip.locator('.pip-screen-prep-voice .pip-intro-primary-btn').click();
    const result = pip.locator('.pip-screen-result');
    await expect(result).toBeVisible({ timeout: 20000 });
    await record(pip, 'New profile result', '.pip-screen-result');
    await result.locator('button:has-text("Save speaking profile")').click();
    await expect(pip.locator('.pip-screen-m2')).toBeVisible();
    await record(pip, 'Name profile', '.pip-screen-m2');
    await pip.locator('.pip-screen-m2 .pip-decision-bar .pip-text-btn').click();
    await pip.waitForTimeout(500);
    if (await pip.locator('.pip-screen-result').isVisible()) await pip.locator('.pip-screen-result button:has-text("Keep temporarily")').click();
    await expect(pip.locator('.pip-screen-ready')).toBeVisible();
    await record(pip, 'Ready (temporary profile)', '.pip-screen-ready');
  });

  test('Calibration failed', async ({ page, context }) => {
    test.setTimeout(60000);
    const pip = await openCompanion(page, context);
    await pip.setViewportSize(PRE);
    await installLevelDriver(page, { speakingDb: 0 });
    await setLevelDb(page, -80);
    await pip.locator('button:has-text("Create speaking profile")').click();
    await completeCalibrationSteps(pip);
    await expect(pip.locator('.pip-screen-failed')).toBeVisible({ timeout: 15000 });
    await record(pip, 'Calibration failed', '.pip-screen-failed');
  });

  test('Microphone blocked (C0)', async ({ page, context }) => {
    await context.addInitScript(() => {
      let n = 0; const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = (...a) => (++n === 1 ? real(...a) : Promise.reject(new DOMException('denied', 'NotAllowedError')));
    });
    const pip = await openCompanion(page, context);
    await pip.setViewportSize(PRE);
    await pip.locator('button:has-text("Create speaking profile")').click();
    await startRoomStep(pip);
    await expect(pip.locator('.pip-screen-c0')).toBeVisible({ timeout: 10000 });
    await record(pip, 'Microphone blocked (C0)', '.pip-screen-c0');
  });

  test('saved profiles: Ready, selector open, Delete', async ({ page, context }) => {
    await seed(page, [LEGACY, CURRENT]);
    const pip = await openCompanion(page, context);
    await pip.setViewportSize(PRE);
    await expect(pip.locator('.pip-screen-ready')).toBeVisible();
    await record(pip, 'Ready (older profile, with note)', '.pip-screen-ready');
    await pip.locator('.pip-ready-selector-trigger').click();
    await expect(pip.locator('.pip-ready-selector-panel')).toBeVisible();
    await pip.mouse.move(2, 2);
    await record(pip, 'Ready, selector open', '.pip-screen-ready');
    await pip.locator('.pip-ready-selector-panel').getByRole('button', { name: 'Delete Kitchen profile' }).click();
    await expect(pip.locator('.pip-screen-delete')).toBeVisible();
    await record(pip, 'Delete profile', '.pip-screen-delete');
  });

  test('Five-profile limit', async ({ page, context }) => {
    await seed(page, Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, name: `Room ${i + 1}`, speakingDb: -30, spreadDb: 4, calibratedTs: i + 1, peakDb: 2 })));
    const pip = await openCompanion(page, context);
    await pip.setViewportSize(PRE);
    await pip.locator('.pip-ready-selector-trigger').click();
    await pip.locator('.pip-ready-selector-panel button:has-text("Create new profile")').click();
    await expect(pip.locator('.pip-screen-m3')).toBeVisible();
    await record(pip, 'Five-profile limit', '.pip-screen-m3');
  });

  test('recalibration: Step 1 prep under the bar, the Update decision', async ({ page, context }) => {
    test.setTimeout(60000);
    await seed(page, [LEGACY]);
    const pip = await openCompanion(page, context);
    await pip.setViewportSize(PRE);
    await installLevelDriver(page, { speakingDb: 0 });
    await setLevelDb(page, -40);
    await pip.locator('.pip-ready-recalibrate-note .pip-inline-link').click();
    await expect(pip.locator('.pip-screen-prep-room .pip-recalibration-bar')).toBeVisible();
    await record(pip, 'Recalibrate: Step 1 prep', '.pip-screen-prep-room');
    await completeCalibrationSteps(pip);
    await expect(pip.locator('.pip-screen-m1')).toBeVisible({ timeout: 20000 });
    await record(pip, 'Recalibrate: Update decision', '.pip-screen-m1');
  });

  const MONITORING = [
    { label: 'Mini 240×66', size: { width: 240, height: 66 } },
    { label: 'Mini 280×110', size: { width: 280, height: 110 } },
    { label: 'Compact 240×186', size: { width: 240, height: 186 } },
    { label: 'Expanded 382×512', size: { width: 382, height: 512 }, expanded: true },
  ];
  for (const m of MONITORING) {
    test(`Monitoring ${m.label}, at rest and revealed`, async ({ page, context }) => {
      await seed(page, [CURRENT]);
      const pip = await openCompanion(page, context);
      await pip.setViewportSize(PRE);
      await pip.locator('.pip-ready-start-btn').click();
      const screen = pip.locator('.pip-screen-monitoring');
      await expect(screen).toBeVisible();
      if (m.expanded) {
        await pip.setViewportSize({ width: 220, height: 220 });
        await screen.locator('.pip-control-btn-expand').click();
        await expect(pip.locator('body')).toHaveAttribute('data-layout', 'expanded');
      }
      await pip.setViewportSize(m.size);
      await pip.mouse.move(-10, -10);
      await pip.waitForTimeout(400);
      await record(pip, `Monitoring ${m.label}, at rest`, '.pip-screen-monitoring');
      await pip.mouse.move(4, 4);
      await pip.waitForTimeout(400);
      await record(pip, `Monitoring ${m.label}, revealed`, '.pip-screen-monitoring');
    });
  }

  test('website: Home (not yet granted, granted), running page (open, closed)', async ({ page, context }) => {
    await seed(page, [CURRENT]);
    await page.goto('/index.html');
    await expect(page.locator('#mic-request')).toBeVisible();
    await record(page, 'Home: not yet granted', 'body');
    const pip = await openCompanion(page, context, { skipNavigation: true });
    await expect(page.locator('#state-dock')).toBeVisible();
    await record(page, 'Running page: Companion open', 'body');
    await pip.close();
    await expect(page.locator('#btn-reopen-companion')).toBeVisible();
    await record(page, 'Running page: Companion closed', 'body');
    await page.locator('button:has-text("Done")').click();
    await expect(page.locator('#btn-open-companion')).toBeVisible({ timeout: 10000 });
    await record(page, 'Home: granted', 'body');
  });

  test('website: Home, microphone blocked', async ({ page, context }) => {
    await context.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
    });
    await page.goto('/index.html');
    await page.locator('#btn-enable-microphone').click();
    await expect(page.locator('#mic-denied')).toBeVisible({ timeout: 10000 });
    await record(page, 'Home: blocked', 'body');
  });

  test('website: Privacy page, wide and narrow', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/privacy.html');
    await record(page, 'Privacy (wide)', 'body');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.locator('.outline-summary').click();
    await record(page, 'Privacy (narrow), outline open', 'body');
  });

  test('website: study page (With Mezzo)', async ({ page }) => {
    await page.goto('/study/?study=R4-01');
    await expect(page.locator('h2', { hasText: 'Try Mezzo on your calls' })).toBeVisible();
    await record(page, 'Study page', 'body');
  });

  test('extension popup, all four states', async ({ browser }) => {
    const STATES = {
      'not open': null,
      'tab open': { companionOpen: false, monitoring: false },
      'Companion open': { companionOpen: true, monitoring: false },
      monitoring: { companionOpen: true, monitoring: true },
    };
    const KEYS = { 'not open': 'none', 'tab open': 'tab', 'Companion open': 'companion', monitoring: 'monitoring' };
    for (const [label, reply] of Object.entries(STATES)) {
      const context = await browser.newContext({ viewport: { width: 280, height: 400 } });
      const page = await context.newPage();
      await page.addInitScript(({ hasTab, reply }) => {
        const tab = hasTab ? { id: 1, windowId: 1, active: false, url: 'https://mezzo-one.vercel.app/index.html' } : null;
        globalThis.chrome = {
          runtime: { id: 'x', getManifest: () => ({ version: '1', update_url: 'x' }), sendMessage() {}, onMessage: { addListener() {} } },
          storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
          tabs: { query: async () => (tab ? [tab] : []), update: async () => {}, create() {}, sendMessage: async () => reply },
          windows: { getLastFocused: async () => ({ id: 1, focused: true }), get: async () => ({ id: 1 }), update: async () => {} },
        };
      }, { hasTab: reply !== null, reply });
      await page.goto('/extension/popup/popup.html');
      await page.waitForFunction((k) => document.querySelector('.popup').dataset.state === k, KEYS[label]);
      await record(page, `Popup: ${label}`, '.popup', { settle: 100 });
      await context.close();
    }
  });

  test('Meet prompt', async ({ page }) => {
    const src = await (await page.request.get('/extension/content-scripts/meeting-detect.js')).text();
    const start = src.indexOf('shadow.innerHTML = `') + 'shadow.innerHTML = `'.length;
    const html = src.slice(start, src.indexOf('`;', start));
    await page.setViewportSize({ width: 600, height: 300 });
    await page.setContent('<body style="margin:40px;background:#1e2433"><div id="host"></div></body>');
    await page.evaluate((h) => { document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML = h; }, html);
    await record(page, 'Meet prompt', null, { shadow: true, settle: 100 });
  });
});
