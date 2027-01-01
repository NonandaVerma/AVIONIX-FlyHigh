/**
 * The flight-deck dock — a floating pill of icons, and one drawer at a time.
 *
 * ── WHY THE RAILS HAD TO GO ──
 * Eleven cards stacked in two full-height columns boxed the sky in on three
 * sides. On a laptop they left a letterbox; below 1280 px they overflowed
 * and clipped; and every one of them was visible whether or not the pilot
 * cared about it, so the information that mattered had no more prominence
 * than the information that did not.
 *
 * A dock inverts that. Nothing is open until it is asked for, so the default
 * state of the screen is the aeroplane and the world — which is the thing
 * the simulator is actually for. The cost is one click to see the weather;
 * the gain is a windscreen.
 *
 * ── ONE DRAWER AT A TIME ──
 * Opening a second closes the first. That is a deliberate restriction rather
 * than a missing feature: two open drawers reintroduce the stacking problem
 * at a smaller scale, and the viewport budget that broke the rails at
 * 1366x768 has not changed. A drawer is a place you go to read something and
 * then leave.
 *
 * ── THE BADGES ARE THE POINT ──
 * A closed drawer still has to be able to shout. Each icon carries an
 * optional status dot — red for a dark runway or a dead radio, amber for an
 * injected failure, cyan for an engaged autopilot — so the dock reports
 * urgency without being opened. A dock that could only be read by opening it
 * would be a worse rail.
 */
import { useEffect, useRef } from 'react';
import { IconClose } from './hudIcons.jsx';

/**
 * One icon button.
 *
 * @param {object} props
 * @param {React.ComponentType} props.icon
 * @param {string} props.label    tooltip text, and the accessible name
 * @param {boolean} props.active  this drawer is open
 * @param {'red'|'amber'|'cyan'|'green'|null} props.badge
 */
export function DockButton({ icon: Icon, label, active, badge = null, onClick, testid }) {
  return (
    <button
      type="button"
      className={`hud-dock-btn${active ? ' is-active' : ''}`}
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      data-testid={testid}
    >
      <Icon className="hud-dock-icon" />
      {badge && <span className={`hud-dock-badge is-${badge}`} aria-hidden="true" />}
      {/*
        The tooltip is a sibling, not a `title` attribute: the native one
        takes a second to appear, cannot be styled, and is suppressed
        entirely while a pointer is dragging the 3D view — which is most of
        the time in this application.
      */}
      <span className="hud-dock-tip" role="tooltip">{label}</span>
    </button>
  );
}

/** A floating pill of dock buttons, pinned to one side. */
export function HudDock({ side, children }) {
  return (
    <div className={`hud-dock hud-dock-${side}`} data-testid={`hud-dock-${side}`}>
      {children}
    </div>
  );
}

/**
 * The drawer that opens beside the dock.
 *
 * Closes on Escape and on a click outside, because a panel that can only be
 * dismissed by finding its own small button again is a panel people leave
 * open — which is how the rails happened.
 */
export function HudDrawer({ side, title, icon: Icon, open, onClose, children, testid, keepMounted = false }) {
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    const onDown = (e) => {
      /*
        Ignore clicks on the dock itself. The dock's own handler toggles,
        and without this exclusion the outside-click closes the drawer a
        beat before the toggle reopens it — a button that visibly does
        nothing.
      */
      if (e.target.closest?.('.hud-dock')) return;
      if (ref.current && !ref.current.contains(e.target)) onClose();
    };

    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [open, onClose]);

  if (!open && !keepMounted) return null;

  return (
    <div
      ref={ref}
      className={`hud-drawer hud-drawer-${side}`}
      data-testid={testid ?? 'hud-drawer'}
      role="dialog"
      aria-label={title}
      hidden={!open}
      style={open ? undefined : { display: 'none' }}
    >
      <div className="hud-drawer-head">
        <span className="hud-drawer-title-wrap">
          {Icon && (
            <span className="hud-drawer-icon-ring">
              <Icon className="hud-drawer-icon" />
            </span>
          )}
          <span className="hud-drawer-title">{title}</span>
        </span>
        <button
          type="button"
          className="hud-drawer-close"
          onClick={onClose}
          aria-label={`Close ${title}`}
          data-testid="hud-drawer-close"
        >
          <IconClose className="hud-drawer-close-icon" />
        </button>
      </div>
      <div className="hud-drawer-body">{children}</div>
    </div>
  );
}
