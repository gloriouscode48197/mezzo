/**
 * Mezzo — Meeting Detection Content Script
 *
 * Detects when the user is actively in a call on a supported platform and
 * shows a banner, injected directly into the page, offering to launch
 * Mezzo. This script does no monitoring, calibration, or audio processing
 * of any kind — it only looks at the page's own DOM to guess "is a call
 * active right now", the same way any visitor to the page could by looking
 * at the screen. Nothing here reads or transmits meeting content.
 *
 * The banner (not a native OS notification) is deliberate: a real-world
 * test showed the native chrome.notifications banner is too easy to miss
 * (a few seconds, easy to look away from) for something meant to help
 * people remember to use Mezzo. Rendered in a closed Shadow DOM so it
 * can't be affected by — or accidentally affect — the host page's own
 * styles.
 *
 * NOTE ON SELECTORS: these are best-effort heuristics based on publicly
 * documented/observable in-call controls (a "leave/hang up" button).
 * Meet/Zoom/Teams are SPAs that change their own DOM over time — if
 * detection stops firing on a given platform, this is the file to update.
 * Each platform's detectInCall() is isolated so one can be fixed without
 * touching the others.
 *
 * DEBUGGING: this script logs a few short lines to the console of whichever
 * page/frame it's running in, prefixed "[Mezzo]" so it's easy to filter:
 * the platform, and when a call starts or ends. It never logs the page's
 * address or content (2026-11-16, for the Chrome Web Store). Runs in every
 * frame (manifest's all_frames: true), since some platforms nest their
 * in-call UI inside an iframe — expect one "[Mezzo] loaded" line per frame.
 */

(() => {
  const PLATFORMS = [
    {
      name: 'Google Meet',
      hostTest: (host) => host === 'meet.google.com',
      detectInCall: () =>
        !!document.querySelector('[aria-label="Leave call"]'),
    },
    {
      name: 'Zoom',
      hostTest: (host) => host.endsWith('.zoom.us') || host === 'zoom.us',
      detectInCall: () =>
        !!document.querySelector(
          '[aria-label="Leave"], [aria-label="Leave Meeting"], [aria-label="End"], .footer__leave-btn, .footer-button__leave-btn'
        ),
    },
    {
      name: 'Microsoft Teams',
      hostTest: (host) => host === 'teams.microsoft.com' || host === 'teams.live.com',
      detectInCall: () =>
        !!document.querySelector(
          '[aria-label="Leave"], [aria-label="Hang up"], #hangup-button'
        ),
    },
  ];

  const platform = PLATFORMS.find((p) => p.hostTest(window.location.hostname));

  if (!platform) {
    console.log('[Mezzo] no supported meeting platform here; script exiting');
    return;
  }

  console.log(`[Mezzo] loaded for ${platform.name}`);

  // ===========================================================================
  // Banner
  // ===========================================================================

  const BANNER_HOST_ID = 'mezzo-meeting-banner-host';
  let bannerHost = null;

  function showBanner() {
    if (bannerHost) return; // already showing

    bannerHost = document.createElement('div');
    bannerHost.id = BANNER_HOST_ID;
    bannerHost.style.cssText = 'all: initial; position: fixed; top: 20px; left: 50%; transform: translateX(-50%); z-index: 2147483647;';

    loadBannerFonts();
    const shadow = bannerHost.attachShadow({ mode: 'closed' });
    // Lantern, matching the extension popup: a charcoal card, a cream
    // primary button with 3px corners, a muted text button, and an X. No icon:
    // the text sits on the card's left padding. No chartreuse: inside the
    // product it's reserved for the nudge (Outside range).
    // Spacing on the rhythm scale: 16px padding; title → 4 → subtext → 16 →
    // buttons, 16px apart; every control at least 24px tall.
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          /* Lantern colors, mirroring design-tokens/mezzo-tokens.css (this
             banner runs in the meeting page and can't load Mezzo's
             stylesheet). Keep them in step with the tokens. */
          --color-bg: #2D2E31;          /* --color-bg, charcoal */
          --color-text: #F3EBDE;        /* --color-text, cream */
          --color-text-muted: #B0AB9E;  /* --color-text-muted */
          --color-link: #CEE2C4;        /* --color-link, sage (focus ring) */
          --color-btn-primary-text: #2D2E31; /* --color-btn-primary-text, charcoal on cream */
          --color-shadow: #000000;      /* --color-shadow */
        }
        .card {
          display: flex;
          align-items: flex-start;
          gap: 16px;
          width: 320px;
          box-sizing: border-box;
          padding: 16px;
          background: var(--color-bg);
          border: 1px solid color-mix(in srgb, var(--color-text) 12%, transparent);
          border-radius: 8px;
          box-shadow: 0 12px 32px color-mix(in srgb, var(--color-shadow) 45%, transparent);
          font-family: "Mezzo Geist", system-ui, -apple-system, "Segoe UI", sans-serif;
          color: var(--color-text);
          -webkit-font-smoothing: antialiased;
        }
        .body { flex: 1; min-width: 0; }
        .title {
          margin: 0;
          font-size: 15px;
          font-weight: 500;
          line-height: 20px;
          letter-spacing: -0.01em;
        }
        .subtitle {
          margin: 4px 0 0;
          font-size: 13px;
          line-height: 18px;
          color: var(--color-text-muted);
        }
        .actions {
          display: flex;
          align-items: center;
          gap: 16px;
          margin-top: 16px;
        }
        button { font-family: inherit; cursor: pointer; }
        .btn-start {
          min-height: 32px;
          padding: 7px 16px;
          border: none;
          border-radius: 3px;
          background: var(--color-text);
          color: var(--color-btn-primary-text);
          font-size: 13px;
          font-weight: 500;
        }
        .btn-start:hover { background: var(--color-text); } /* never dimmed: cream stays cream */
        .btn-dismiss {
          min-height: 24px;
          padding: 4px 0;
          border: none;
          background: none;
          color: var(--color-text-muted);
          font-size: 13px;
        }
        .btn-dismiss:hover { color: var(--color-text); }
        .btn-close {
          flex-shrink: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 24px;
          height: 24px;
          margin: -2px -2px 0 0; /* the 10px X lines up with the title */
          padding: 0;
          border: none;
          border-radius: 3px;
          background: none;
          color: var(--color-text-muted);
        }
        .btn-close:hover { color: var(--color-text); background: color-mix(in srgb, var(--color-text) 8%, transparent); }
        /* Hit areas at least 44×44 (Lantern D1): an invisible ::before,
           centered on each button, carries what the visible button doesn't. */
        .btn-start, .btn-dismiss, .btn-close { position: relative; }
        .btn-start::before, .btn-dismiss::before, .btn-close::before {
          content: '';
          position: absolute;
          top: min(0px, calc((100% - 44px) / 2));
          bottom: min(0px, calc((100% - 44px) / 2));
          left: min(0px, calc((100% - 44px) / 2));
          right: min(0px, calc((100% - 44px) / 2));
        }
        button:focus-visible {
          outline: 2px solid var(--color-link);
          outline-offset: 2px;
        }
      </style>
      <div class="card" role="region" aria-label="Mezzo">
        <div class="body">
          <p class="title">Meeting detected</p>
          <p class="subtitle">Monitor with Mezzo?</p>
          <div class="actions">
            <button class="btn-start" type="button">Open Mezzo</button>
            <button class="btn-dismiss" type="button">Not now</button>
          </div>
        </div>
        <button class="btn-close" type="button" aria-label="Dismiss">
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M1 1l8 8M9 1L1 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
        </button>
      </div>
    `;

    shadow.querySelector('.btn-start').addEventListener('click', () => {
      // The same logic as the popup's buttons (background.js →
      // lib/window-manager.js): an open Mezzo tab is focused, with its
      // window, never reloaded or duplicated; otherwise Mezzo opens in its
      // own window. screen: lets a new window open fully on this screen
      // (lib/positioning.js). background.js clears the badge too.
      sendMessageSafely({ type: 'OPEN_MEZZO', focused: true, screen: availableScreen() });
      removeBanner();
    });
    // Not now and X: gone for this meeting. The detection loop only shows
    // the banner again after leaving the call and joining another.
    const dismiss = () => {
      sendMessageSafely({ type: 'MEETING_ACTIVE', active: false });
      removeBanner();
    };
    shadow.querySelector('.btn-dismiss').addEventListener('click', dismiss);
    shadow.querySelector('.btn-close').addEventListener('click', dismiss);

    (document.body || document.documentElement).appendChild(bannerHost);
    console.log(`[Mezzo] banner shown for ${platform.name}`);
  }

  // Geist for the banner. @font-face inside a shadow root isn't applied, so
  // the font is registered on the page itself, under a family name only the
  // banner uses (the page's own fonts are untouched). Falls back to the
  // system font if it can't load.
  let bannerFontsLoaded = false;
  function loadBannerFonts() {
    if (bannerFontsLoaded || typeof FontFace === 'undefined') return;
    bannerFontsLoaded = true;
    try {
      const url = chrome.runtime.getURL('popup/fonts/geist-latin.woff2');
      const face = new FontFace('Mezzo Geist', `url("${url}") format("woff2")`, { weight: '400 600' });
      document.fonts.add(face);
      face.load().catch(() => {});
    } catch { /* system font */ }
  }

  function availableScreen() {
    const s = window.screen;
    return { left: s.availLeft ?? 0, top: s.availTop ?? 0, width: s.availWidth, height: s.availHeight };
  }

  function removeBanner() {
    if (bannerHost) {
      bannerHost.remove();
      bannerHost = null;
    }
  }

  // ===========================================================================
  // Detection
  // ===========================================================================

  function sendMessageSafely(msg) {
    try {
      chrome.runtime.sendMessage(msg);
    } catch {
      // Extension context invalidated (e.g. reload mid-call) — nothing to recover.
    }
  }

  // Module-scoped, not persisted anywhere — a fresh script injection (new
  // tab, or a real navigation) naturally means a fresh "meeting", and
  // toggling back to false on leave re-arms the prompt for a rejoin within
  // the same SPA session without needing chrome.storage or any permission.
  let notified = false;

  function checkAndNotify() {
    const inCall = platform.detectInCall();

    if (inCall && !notified) {
      notified = true;
      console.log(`[Mezzo] in-call detected on ${platform.name} — showing banner`);
      showBanner();
      // Ambient cue on the toolbar icon — visible even if the banner itself
      // (or its dismissal) goes unnoticed.
      sendMessageSafely({ type: 'MEETING_ACTIVE', active: true });
    } else if (!inCall && notified) {
      console.log(`[Mezzo] left call on ${platform.name} — re-arming`);
      notified = false;
      removeBanner();
      sendMessageSafely({ type: 'MEETING_ACTIVE', active: false });
    }
  }

  // Meeting platforms are SPAs — the in-call UI can appear well after the
  // initial page load without a full navigation, so watch for DOM changes
  // rather than checking once.
  checkAndNotify();
  new MutationObserver(checkAndNotify).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
})();
