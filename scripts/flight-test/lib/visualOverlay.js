/**
 * Test-only visual overlay injected into Chromium via `page.addInitScript`.
 *
 * Strictly `pointer-events: none` so it NEVER interferes with R3F canvas mouse
 * hit-testing, cockpit switch raycasts, or InputManager keyboard events.
 *
 * Renders:
 *  1. High-contrast SVG mouse pointer following actual `mousemove`/`pointermove`.
 *  2. Expanding ripple + click pulse on actual `mousedown`.
 *  3. Brief target highlight ring + control label via `window.__testOverlay.highlight(...)`.
 *  4. Compact top-right keyboard input HUD showing held keys & momentary taps
 *     (`W/S`, `A/D`, `Q/E`, `ArrowUp/Down`, `Shift+ArrowUp/Down`, `R/F`, `G`, `B`, `I`, ...),
 *     clearing cleanly as soon as keys are released.
 *  5. Subtle compact flight phase / cockpit action toast at top-left below the titlebar
 *     (never overlapping G1000 displays or panel instruments).
 */
export function buildOverlayInitScript() {
  return `(() => {
    if (window.__testOverlayInstalled) return;
    window.__testOverlayInstalled = true;

    const KEY_LABELS = {
      KeyW: { key: 'W', desc: 'Elevator Down' },
      KeyS: { key: 'S', desc: 'Elevator Up' },
      KeyA: { key: 'A', desc: 'Aileron Left' },
      KeyD: { key: 'D', desc: 'Aileron Right' },
      KeyQ: { key: 'Q', desc: 'Rudder Left' },
      KeyE: { key: 'E', desc: 'Rudder Right' },
      KeyR: { key: 'R', desc: 'Trim Nose Up' },
      KeyF: { key: 'F', desc: 'Trim Nose Down' },
      KeyG: { key: 'G', desc: 'Flaps' },
      KeyB: { key: 'B', desc: 'Wheel Brakes' },
      KeyP: { key: 'P', desc: 'Parking Brake' },
      KeyM: { key: 'M', desc: 'Master Switch' },
      KeyV: { key: 'V', desc: 'Avionics Switch' },
      KeyN: { key: 'N', desc: 'Fuel Selector' },
      KeyO: { key: 'O', desc: 'Magnetos' },
      KeyI: { key: 'I', desc: 'Starter' },
      KeyK: { key: 'K', desc: 'Flight Director' },
      Digit1: { key: '1', desc: 'COM Stby -' },
      Digit2: { key: '2', desc: 'COM Stby +' },
      Digit3: { key: '3', desc: 'COM Transfer' },
      Digit4: { key: '4', desc: 'NAV Stby -' },
      Digit5: { key: '5', desc: 'NAV Stby +' },
      Digit6: { key: '6', desc: 'NAV Transfer' },
      Digit7: { key: '7', desc: 'XPDR Mode' },
      Digit8: { key: '8', desc: 'Direct-To Nearest' },
      Digit9: { key: '9', desc: 'Cancel Direct-To' },
      Semicolon: { key: ';', desc: 'Baro Down' },
      Quote: { key: "'", desc: 'Baro Up' },
      Comma: { key: ',', desc: 'HDG Bug Left' },
      Period: { key: '.', desc: 'HDG Bug Right' },
      Minus: { key: '-', desc: 'ALT Bug -100' },
      Equal: { key: '=', desc: 'ALT Bug +100' },
      BracketLeft: { key: '[', desc: 'MFD Range In' },
      BracketRight: { key: ']', desc: 'MFD Range Out' },
      Numpad5: { key: 'Num5', desc: 'View Ahead' },
      Space: { key: 'Space', desc: 'Pause / Resume' },
      ArrowUp: { key: '↑', desc: 'Throttle Up', shiftKey: 'Shift+↑', shiftDesc: 'Mixture Rich' },
      ArrowDown: { key: '↓', desc: 'Throttle Down', shiftKey: 'Shift+↓', shiftDesc: 'Mixture Lean' },
    };

    const held = new Map(); // code -> { key, desc, shift }
    const flashUntil = new Map(); // code -> { key, desc, expires }
    let root = null;
    let cursorEl = null;
    let keysEl = null;
    let phaseBadgeEl = null;
    let highlightEl = null;
    let highlightLabelEl = null;
    let highlightTimer = null;
    let curX = 960;
    let curY = 540;
    let cursorVisible = false;

    function ensureDom() {
      if (root || !document.body) return;
      const style = document.createElement('style');
      style.textContent = \`
        #agy-test-overlay {
          position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;
          font-family: ui-monospace, 'Cascadia Mono', 'Consolas', monospace;
          overflow: hidden;
        }
        #agy-cursor {
          position: fixed; left: 0; top: 0; width: 28px; height: 28px;
          transform: translate(-3px, -2px);
          filter: drop-shadow(0 2px 4px rgba(0,0,0,0.75));
          transition: opacity 0.15s ease;
          opacity: 0;
        }
        .agy-ripple {
          position: fixed; width: 18px; height: 18px; margin-left: -9px; margin-top: -9px;
          border-radius: 50%; border: 3px solid #38bdf8; background: rgba(56, 189, 248, 0.25);
          animation: agy-click-ring 0.65s ease-out forwards;
        }
        @keyframes agy-click-ring {
          0% { transform: scale(0.5); opacity: 1; }
          100% { transform: scale(3.1); opacity: 0; }
        }
        #agy-target-ring {
          position: fixed; width: 46px; height: 46px; margin-left: -23px; margin-top: -23px;
          border-radius: 50%; border: 2.5px solid #fbbf24;
          box-shadow: 0 0 14px rgba(251, 191, 36, 0.75), inset 0 0 10px rgba(251, 191, 36, 0.3);
          opacity: 0; transition: opacity 0.18s ease;
        }
        #agy-target-label {
          position: fixed; transform: translate(18px, -28px);
          background: rgba(15, 23, 42, 0.92); color: #fde68a;
          border: 1px solid rgba(251, 191, 36, 0.75); border-radius: 6px;
          padding: 4px 9px; font-size: 12px; font-weight: 700; letter-spacing: 0.03em;
          white-space: nowrap; opacity: 0; transition: opacity 0.18s ease;
          box-shadow: 0 4px 12px rgba(0,0,0,0.5);
        }
        #agy-keys-hud {
          position: fixed; top: 14px; right: 274px;
          display: flex; flex-direction: column; align-items: flex-end; gap: 6px;
        }
        .agy-key-pill {
          display: inline-flex; align-items: center; gap: 8px;
          background: rgba(15, 23, 42, 0.86); color: #f8fafc;
          border: 1.5px solid rgba(56, 189, 248, 0.75); border-radius: 7px;
          padding: 4px 10px; font-size: 12px; font-weight: 600;
          box-shadow: 0 3px 10px rgba(0,0,0,0.45);
        }
        .agy-key-cap {
          display: inline-block; min-width: 22px; text-align: center;
          background: #0284c7; color: #fff; border-radius: 4px; padding: 1px 6px;
          font-weight: 800;
        }
        .agy-key-pill.tap {
          border-color: #fbbf24;
        }
        .agy-key-pill.tap .agy-key-cap {
          background: #d97706;
        }
        #agy-phase-pill {
          position: fixed; top: 52px; left: 16px;
          background: rgba(15, 23, 42, 0.82); color: #e2e8f0;
          border: 1px solid rgba(148, 163, 184, 0.45); border-radius: 7px;
          padding: 5px 11px; font-size: 11.5px; letter-spacing: 0.02em;
          box-shadow: 0 3px 10px rgba(0,0,0,0.4);
          display: none;
        }
      \`;
      document.head.appendChild(style);

      root = document.createElement('div');
      root.id = 'agy-test-overlay';

      cursorEl = document.createElement('div');
      cursorEl.id = 'agy-cursor';
      cursorEl.innerHTML = \`
        <svg viewBox="0 0 28 28" width="28" height="28">
          <path d="M3 2 L24 13 L14.5 15.8 L11.5 25 Z"
            fill="#ffffff" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>
          <circle cx="3" cy="2" r="2.2" fill="#38bdf8"/>
        </svg>
      \`;

      highlightEl = document.createElement('div');
      highlightEl.id = 'agy-target-ring';
      highlightLabelEl = document.createElement('div');
      highlightLabelEl.id = 'agy-target-label';

      keysEl = document.createElement('div');
      keysEl.id = 'agy-keys-hud';

      phaseBadgeEl = document.createElement('div');
      phaseBadgeEl.id = 'agy-phase-pill';

      root.appendChild(highlightEl);
      root.appendChild(highlightLabelEl);
      root.appendChild(keysEl);
      root.appendChild(cursorEl);
      document.body.appendChild(root);
    }

    function moveCursor(x, y) {
      ensureDom();
      if (!cursorEl) return;
      curX = x; curY = y;
      cursorEl.style.left = x + 'px';
      cursorEl.style.top = y + 'px';
      if (!cursorVisible) {
        cursorVisible = true;
        cursorEl.style.opacity = '1';
      }
    }

    function spawnRipple(x, y) {
      ensureDom();
      if (!root) return;
      const r = document.createElement('div');
      r.className = 'agy-ripple';
      r.style.left = x + 'px';
      r.style.top = y + 'px';
      root.appendChild(r);
      setTimeout(() => r.remove(), 680);
    }

    function renderKeys() {
      ensureDom();
      if (!keysEl) return;
      const now = performance.now();
      const items = [];
      for (const [code, info] of held.entries()) {
        if (code === 'ShiftLeft' || code === 'ShiftRight') continue;
        items.push({ cap: info.key, desc: info.desc, tap: false });
      }
      for (const [code, info] of flashUntil.entries()) {
        if (info.expires <= now) {
          flashUntil.delete(code);
          continue;
        }
        if (!held.has(code)) {
          items.push({ cap: info.key, desc: info.desc, tap: true });
        }
      }
      keysEl.innerHTML = items
        .map(it => \`<div class="agy-key-pill\${it.tap ? ' tap' : ''}"><span class="agy-key-cap">\${it.cap}</span><span>\${it.desc}</span></div>\`)
        .join('');
    }

    window.addEventListener('pointermove', (e) => moveCursor(e.clientX, e.clientY), { capture: true, passive: true });
    window.addEventListener('mousemove', (e) => moveCursor(e.clientX, e.clientY), { capture: true, passive: true });
    window.addEventListener('mousedown', (e) => {
      moveCursor(e.clientX, e.clientY);
      spawnRipple(e.clientX, e.clientY);
    }, { capture: true, passive: true });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        held.set(e.code, { key: 'Shift', desc: '' });
        return;
      }
      const meta = KEY_LABELS[e.code];
      if (!meta) return;
      const useShift = Boolean(e.shiftKey && meta.shiftKey);
      const entry = {
        key: useShift ? meta.shiftKey : meta.key,
        desc: useShift ? meta.shiftDesc : meta.desc,
      };
      // Tap-style cockpit switches flash briefly if pressed & released quickly
      const isTapAction = /^(Key[GPMVNKO]|Digit[1-9]|Semicolon|Quote|Comma|Period|Minus|Equal|BracketLeft|BracketRight|Numpad5|Space)$/.test(e.code);
      held.set(e.code, entry);
      if (isTapAction) {
        flashUntil.set(e.code, { ...entry, expires: performance.now() + 850 });
        setTimeout(renderKeys, 900);
      }
      renderKeys();
    }, { capture: true });

    window.addEventListener('keyup', (e) => {
      held.delete(e.code);
      renderKeys();
    }, { capture: true });

    window.addEventListener('blur', () => {
      held.clear();
      renderKeys();
    });

    window.__testOverlay = {
      highlight(label, x, y, durationMs = 1500) {
        ensureDom();
        moveCursor(x, y);
        if (!highlightEl || !highlightLabelEl) return;
        highlightEl.style.left = x + 'px';
        highlightEl.style.top = y + 'px';
        highlightEl.style.opacity = '1';
        highlightLabelEl.style.left = x + 'px';
        highlightLabelEl.style.top = y + 'px';
        highlightLabelEl.textContent = label;
        highlightLabelEl.style.opacity = '1';
        if (highlightTimer) clearTimeout(highlightTimer);
        highlightTimer = setTimeout(() => {
          highlightEl.style.opacity = '0';
          highlightLabelEl.style.opacity = '0';
        }, durationMs);
      },
      setStatus() {
        // Intentionally silent to keep the cockpit unobstructed in video.
      },
    };
  })();`;
}
