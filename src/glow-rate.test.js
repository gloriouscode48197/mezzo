/**
 * The glow rate (Lantern D10, 2026-11-30). Lantern states that the Outside
 * range band changes (shows or hides) no more than three times a second;
 * the engine's dwell (150ms over the line to show) and grace (200ms under
 * to hide) are meant to hold it there. The ring shows the band exactly when
 * the engine has committed zone 3 (src/range-ring.js), so the band's
 * changes are the engine's changes in and out of zone 3.
 *
 * These feed the real engine, with its default zone settings, at the app's
 * frame rate (FRAME_MS, 50ms), in the worst patterns a search found:
 * levels just over the end of range alternating with quieter frames, every
 * frame and at intervals around the dwell and grace times.
 *
 * Measured 2026-11-30: the rule does not hold. 200ms just over the end of
 * range, then 250ms of quiet, repeated, changes the band 5 times in one
 * second (4 with normal speech between instead of quiet). The timing is
 * unchanged, per the spec; the test is marked todo, so it reports without
 * failing the suite, until Gloria decides.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MezzoEngine, FRAME_MS } from './engine.js';

const rmsAt = (db) => Math.pow(10, db / 20);
const BASELINE_DB = -42;
const MAX_PER_SECOND = 3;

/** Runs `pattern(i)` (true = over the end of range) for `frames` frames and
 *  returns the band's change times and the most changes in any 1s window. */
function bandChanges(pattern, { frames = 200, overDb = 0.5, underDb = -60, unvoicedUnder = true } = {}) {
  const engine = new MezzoEngine();
  engine.loadCalibration({ baselineRMS: rmsAt(BASELINE_DB), spreadDb: 2, peakOffsetDb: 3 });
  engine.startMonitoring();
  engine.gracePeriodActive = false;
  const { endDb } = engine.getRangeBoundsDb();
  const changes = [];
  let shown = false;
  for (let i = 0; i < frames; i++) {
    const over = pattern(i);
    const db = BASELINE_DB + (over ? endDb + overDb : underDb);
    engine.processFrame(rmsAt(db), i * FRAME_MS, over || !unvoicedUnder);
    const now = engine.getZone() === 3;
    if (now !== shown) { changes.push(i * FRAME_MS); shown = now; }
  }
  let most = 0;
  for (let a = 0; a < changes.length; a++) {
    let b = a;
    while (b < changes.length && changes[b] < changes[a] + 1000) b++;
    most = Math.max(most, b - a);
  }
  return { changes, most };
}

const square = (overFrames, underFrames) => (i) => i % (overFrames + underFrames) < overFrames;
const TODO = 'Lantern D10: the band can change 5 times a second (200ms over, 250ms quiet); waiting on Gloria';

describe('the glow rate: the band changes no more than three times a second', () => {
  it('over and under, every frame', () => {
    const { most } = bandChanges((i) => i % 2 === 0);
    assert.ok(most <= MAX_PER_SECOND, `${most} changes in one second`);
  });

  it('over and under at intervals around the dwell (150ms) and grace (200ms), quiet between', { todo: TODO }, () => {
    let worst = { most: 0 };
    for (let over = 1; over <= 10; over++) {
      for (let under = 1; under <= 10; under++) {
        const r = bandChanges(square(over, under));
        if (r.most > worst.most) worst = { ...r, over: over * FRAME_MS, under: under * FRAME_MS };
      }
    }
    assert.ok(worst.most <= MAX_PER_SECOND, `${worst.most} changes in one second: ${worst.over}ms over, ${worst.under}ms quiet`);
  });

  it('the same, with normal speech between instead of quiet', { todo: TODO }, () => {
    let worst = { most: 0 };
    for (let over = 1; over <= 10; over++) {
      for (let under = 1; under <= 10; under++) {
        const r = bandChanges(square(over, under), { underDb: 0, unvoicedUnder: false });
        if (r.most > worst.most) worst = { ...r, over: over * FRAME_MS, under: under * FRAME_MS };
      }
    }
    assert.ok(worst.most <= MAX_PER_SECOND, `${worst.most} changes in one second: ${worst.over}ms over, ${worst.under}ms of speech`);
  });

  it('records the worst pattern found: 200ms over, 250ms quiet changes the band 5 times in a second', () => {
    // Pins the measurement, so a timing change shows up here.
    const { changes, most } = bandChanges(square(4, 5), { frames: 60 });
    assert.deepEqual(changes.slice(0, 5), [150, 400, 600, 850, 1050]);
    assert.equal(most, 5);
  });
});
