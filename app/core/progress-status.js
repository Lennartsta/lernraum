// The text is the accessible status; the persistent graphic is decorative.
const states = ["pending", "error"];
const graphic = '<svg class="activity-mark" aria-hidden="true" focusable="false" viewBox="0 0 20 20">' +
  '<circle class="activity-track" cx="10" cy="10" r="7"/>' +
  '<path class="activity-ring" d="M10 3a7 7 0 0 1 7 7"/>' +
  '<path class="activity-check" pathLength="100" d="M4 10.75 8 14.75 16.5 6.25"/>' +
  '<path class="activity-error" d="M10 5.5v5m0 3.5v.2"/></svg>';
const stateOf = state => states.includes(state) ? state : "idle";
export const progressIcon = (state) => graphic.replace('class="activity-mark"',
  `class="activity-mark" data-activity-state="${stateOf(state)}"`);

// Existing live regions and layout hosts stay in place; no additional announcement.
export function setProgressText(node, state, message) {
  if (!node) return;
  state = stateOf(state);
  if (!node.firstElementChild?.matches(".activity-mark")) {
    node.innerHTML = progressIcon("idle") + '<span data-activity-text></span>';
  }
  const glyph = node.firstElementChild;
  const label = node.lastElementChild;
  if (!glyph || !label) { node.textContent = message; return; }
  if (glyph.dataset.activityState !== state) glyph.dataset.activityState = state;
  if (label.textContent !== message) label.textContent = message;
}

// Success belongs to the exact control that started the write, never to a
// heading, live region, or a button created after navigation.
const buttonAttempts = new WeakMap();
export function clearButtonProgress(button) {
  if (!button) return;
  buttonAttempts.delete(button);
  button.querySelector(":scope > .activity-mark")?.remove();
}

export function beginButtonProgress(button) {
  if (!button) return () => {};
  clearButtonProgress(button);
  const proof = {};
  buttonAttempts.set(button, proof);
  button.insertAdjacentHTML("afterbegin", progressIcon("pending"));
  const mark = button.firstElementChild;
  return (confirmed) => {
    if (buttonAttempts.get(button) !== proof) return;
    if (!confirmed || !button.isConnected) { clearButtonProgress(button); return; }
    mark.dataset.activityState = "success";
    setTimeout(() => {
      if (buttonAttempts.get(button) === proof) clearButtonProgress(button);
    }, 1400);
  };
}
