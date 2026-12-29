// Lightweight toast notifications with an optional action (used for Undo).
// Framework-free; one container is lazily created and reused.

let container = null;

function ensureContainer() {
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    container.setAttribute('role', 'status');
    document.body.appendChild(container);
  }
  return container;
}

// `alone` clears the ones before it, so quick picks don't pile up over the card.
// toast('Deleted', { actionLabel: 'Undo', onAction: () => {...} })
export function toast(message, { actionLabel, onAction, duration = 6000, alone = false } = {}) {
  const host = ensureContainer();
  if (alone) host.replaceChildren();
  const t = document.createElement('div');
  t.className = 'toast';

  const msg = document.createElement('span');
  msg.textContent = message;
  t.appendChild(msg);

  const dismiss = () => {
    clearTimeout(timer);
    t.classList.add('leaving');
    setTimeout(() => t.remove(), 180);
  };

  if (actionLabel && onAction) {
    const btn = document.createElement('button');
    btn.className = 'toast-action';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => {
      onAction();
      dismiss();
    });
    t.appendChild(btn);
  }

  host.appendChild(t);
  const timer = setTimeout(dismiss, duration);
  return dismiss;
}
