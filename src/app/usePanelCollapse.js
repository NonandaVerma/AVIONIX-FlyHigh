/**
 * Collapsible HUD panels, remembered between sessions.
 *
 * The rails had grown to the point where the cards occupied most of the
 * viewport and left little of the aeroplane visible — and several of them
 * (keyboard reference, checklists, audio) already had their own ad-hoc
 * show/hide buttons with no shared behaviour and no persistence.
 *
 * This gives every panel the same toggle and remembers the choice, so a pilot
 * who only wants telemetry and the hardware link does not have to collapse
 * four cards on every reload.
 *
 * Deliberately plain `localStorage` rather than Zustand: these are view
 * preferences, read once at mount, and routing them through the store would
 * put UI chrome into the same state that carries simulation flags.
 */
import { useCallback, useState } from 'react';

const KEY = 'flightsim.panels.collapsed';

function readAll() {
  if (typeof localStorage === 'undefined') return {};
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function writeAll(map) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {
    // Private browsing or a full quota: the toggle still works for this
    // session, it just will not be remembered.
  }
}

/**
 * @param {string} id          stable panel id, e.g. 'telemetry'
 * @param {boolean} defaultOpen whether it starts open the first time ever
 * @returns {[boolean, () => void]} `[open, toggle]`
 */
export function usePanelCollapse(id, defaultOpen = true) {
  const [open, setOpen] = useState(() => {
    const stored = readAll()[id];
    return typeof stored === 'boolean' ? stored : defaultOpen;
  });

  const toggle = useCallback(() => {
    setOpen((prev) => {
      const next = !prev;
      writeAll({ ...readAll(), [id]: next });
      return next;
    });
  }, [id]);

  return [open, toggle];
}
