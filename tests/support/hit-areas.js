/**
 * Hit areas (Lantern D1/D2, 2026-11-30): every control's clickable area is
 * at least 44×44, and no two overlap. measureHitAreas() is shared by
 * tests/rhythm.spec.js (which asserts it) and tests/hit-area-audit.spec.js
 * (which reports it).
 */
import { expect } from '@playwright/test';

/**
 * Runs in the page. For each visible control inside `rootSel` (or inside
 * `#host`'s shadow root), probes a grid of points from 24px outside its box
 * and keeps the extent of the points that resolve to the control or one of
 * its descendants.
 */
export function measureHitAreas({ rootSel, shadow }) {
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
      box: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
      pointerEvents: getComputedStyle(el).pointerEvents,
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

/**
 * Asserts the hit-area rule for every visible control inside `root` (a
 * selector), or inside `#host`'s shadow root with `{ shadow: true }`:
 * - its clickable area, probed with elementFromPoint(), is at least 44×44
 *   (0.5px rounding allowed);
 * - no two clickable areas overlap;
 * - the visible controls keep 16px of clear space between them (the
 *   Rhythm rule, unchanged).
 * A control hidden on purpose (pointer-events: none, like Compact's Stop
 * at rest) isn't clickable and is skipped.
 */
export async function expectHitAreas(page, root, { shadow = false } = {}) {
  const found = (await page.evaluate(measureHitAreas, { rootSel: root, shadow })).filter((c) => c.pointerEvents !== 'none');
  expect(found.length).toBeGreaterThan(0);
  for (const c of found) {
    expect(c.clickable, `${c.name} can be clicked`).not.toBeNull();
    expect(c.clickable.width, `${c.name}'s clickable area is at least 44px wide`).toBeGreaterThanOrEqual(43.5);
    expect(c.clickable.height, `${c.name}'s clickable area is at least 44px tall`).toBeGreaterThanOrEqual(43.5);
    expect(c.overlaps, `${c.name}'s clickable area overlaps no other`).toBeUndefined();
  }
  for (let i = 0; i < found.length; i++) {
    for (let j = i + 1; j < found.length; j++) {
      const a = found[i].box, b = found[j].box;
      const dx = Math.max(b.left - a.right, a.left - b.right);
      const dy = Math.max(b.top - a.bottom, a.top - b.bottom);
      expect(Math.max(dx, dy), `${found[i].name} and ${found[j].name} are at least 16px apart`).toBeGreaterThanOrEqual(15.5);
    }
  }
}
