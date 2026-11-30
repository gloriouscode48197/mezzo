# Backlog

Ideas and small changes that aren't designed or built yet. Not canonical: `docs/product-experience.md` describes what's shipped. Move an item out of here once it's built.

## Glow rate (Lantern D10)

**Problem.** Lantern says the Outside range band changes no more than three times a second. Measured 2026-11-30 with the real engine (`src/glow-rate.test.js`): 200ms just over the end of range, then 250ms of quiet, repeated, changes it 5 times in one second (4 with normal speech between). The dwell (150ms to show) and grace (200ms to hide) are each shorter than a third of a second, so a voice hovering at the line can toggle faster than the rule.

**Options.** Longer dwell or grace (the band would show or hide later), a minimum time between changes, or relaxing the rule in Lantern. Undecided; the test's two searches are `todo` until then. Any timing change waits for the study to end (Companion freeze).

## Toasts: lead with the verb

**Problem.** Toasts show for about 2 seconds, and the current strings put the verb last (`Profile “Kitchen” deleted`), so people may miss what happened.

**Proposed.** Lead with the verb: "Saved “Coffee Shop”", "Updated “Lunch Room”", "Deleted “Kitchen”".

**Current toasts** (all in `src/mezzo-session.js`, inline at each `showToast()` call):

| Shown after | Current string | Verb first? |
| --- | --- | --- |
| Save profile (new name) | Speaking profile saved | No, and no name |
| Save profile matching a name, or a recalibration's Update | Profile “{name}” updated | No |
| Delete | Profile “{name}” deleted | No |
| Keep temporarily | Available until you close the Companion | No verb; describes the result |
| Discard (temporary profile) | New profile discarded | No |

Each should be checked against the same rule. Not designed or built yet; tests in `tests/ready-screen-flows.spec.js` and the docs assert the current strings and would change with it.

## Noisy-room tip: a "Try again" button

**Problem.** When the result screen shows "Your room is a bit noisy for how softly you speak. Try moving a little closer to your mic.", the only way to act on it is to save or keep the result and find Recalibrate later.

**Proposed.** A **Try again** action next to the tip that reruns Step 2 (the voice step), keeping the room reading, like the voice-failure retry (`retryVoice()`). Not designed or built yet.

## Extension: narrow the meeting content-script matches

**Problem.** `content-scripts/meeting-detect.js` matches `https://*.zoom.us/*`, `https://teams.microsoft.com/*` and `https://teams.live.com/*`, broader than the meeting pages need. Meet is confirmed; Zoom and Teams web meetings haven't been tested in a real call.

**Proposed.** After real Zoom and Teams calls, narrow each match to the hosts and paths their meeting pages actually use (for example Zoom's web client path). Not built yet.

## Half-ring for wide Mini windows

**Idea.** In a wide, short Mini window, anchor the Range Ring's center to the bottom edge so only the top half shows, roughly doubling its size. The far-over glow rises above the edge like a horizon.

**Open questions.**
- Does switching between a full ring and a half ring feel like two different signals?
- Does the half inner circle still read as volume?

**When to decide.** After Round 4, using the `mezzo_view` and `mezzo_window` check-in data on how often testers use wide Mini windows. Not designed or built yet.
