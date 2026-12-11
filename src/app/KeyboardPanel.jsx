/**
 * Keyboard reference, as its own card.
 *
 * Split out of the controls panel so the controls stay compact in the upper
 * half of the right rail and this can expand underneath without pushing them
 * around. Closed by default — it is reference material, not a control.
 *
 * The bindings are generated from `controls/keyBindings.js`, so this can never
 * claim a key does something the input manager does not actually do.
 */
import { useState } from 'react';
import { KEY_BINDINGS_HELP } from '../controls/keyBindings.js';

export function KeyboardPanel() {
  const [open, setOpen] = useState(false);

  return (
    <div className={`panel keyboard-panel${open ? ' open' : ''}`}>
      <div className="panel-head">
        <span>KEYBOARD</span>
        <button className="tiny-btn" onClick={() => setOpen((o) => !o)}>
          {open ? 'hide' : 'show'}
        </button>
      </div>
      {open && (
        <div className="keyhelp">
          {KEY_BINDINGS_HELP.map((b) => (
            <div key={b.keys + b.name}>
              <kbd>{b.keys}</kbd><span>{b.name}</span>
            </div>
          ))}
          <div><kbd>`</kbd><span>Debug overlay</span></div>
        </div>
      )}
    </div>
  );
}
