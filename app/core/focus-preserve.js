// Shared focus, caret, and horizontal table-scroll preservation across DOM rerenders.

const DEFAULT_MATCH_SCOPE = "button, input, select, textarea, a[href], summary, [tabindex]";

function cssEscape(value) {
  const str = String(value ?? "");
  if (typeof globalThis.CSS?.escape === "function") return globalThis.CSS.escape(str);
  return str.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~\s])/g, "\\$1");
}

function isInside(container, el, doc) {
  if (!el) return false;
  if (container === doc) return el !== doc.body && el !== doc.documentElement;
  if (typeof container?.contains === "function") return container.contains(el);
  return true;
}

function isFocusableCandidate(el) {
  if (!el || el.disabled || el.hidden) return false;
  if (el.getAttribute?.("aria-hidden") === "true") return false;
  return true;
}

function readSelection(el) {
  if (!el) return { selectionStart: null, selectionEnd: null };
  try {
    const start = el.selectionStart;
    if (start == null) return { selectionStart: null, selectionEnd: null };
    return { selectionStart: start, selectionEnd: el.selectionEnd ?? start };
  } catch {
    return { selectionStart: null, selectionEnd: null };
  }
}

function resolveTarget(query, container, context) {
  if (!query) return null;
  if (Array.isArray(query)) {
    for (const item of query) {
      const found = resolveTarget(item, container, context);
      if (found) return found;
    }
    return null;
  }
  if (typeof query === "function") {
    const result = query(container, context);
    if (!result) return null;
    if (typeof result === "string") return resolveTarget(result, container, context);
    return isFocusableCandidate(result) ? result : null;
  }
  if (typeof query === "string") {
    const el = container?.querySelector?.(query) || null;
    return isFocusableCandidate(el) ? el : null;
  }
  return isFocusableCandidate(query) ? query : null;
}

function findById(container, doc, id) {
  if (!id) return null;
  let el = null;
  if (typeof container?.querySelector === "function") {
    try {
      el = container.querySelector("#" + cssEscape(id));
    } catch {
      el = null;
    }
  }
  if (!el && typeof doc?.getElementById === "function") {
    const byId = doc.getElementById(id);
    if (byId && isInside(container, byId, doc)) el = byId;
  }
  return isFocusableCandidate(el) ? el : null;
}

function findByDataset(container, tagName, dataset, matchScope) {
  const keys = Object.keys(dataset);
  if (!keys.length || typeof container?.querySelectorAll !== "function") return null;
  const candidates = [...container.querySelectorAll(matchScope || DEFAULT_MATCH_SCOPE)]
    .filter((el) => isFocusableCandidate(el) && (!tagName || !el.tagName || el.tagName === tagName));
  let subsetMatch = null;
  for (const el of candidates) {
    const elData = el.dataset || {};
    if (!keys.every((key) => elData[key] === dataset[key])) continue;
    if (Object.keys(elData).length === keys.length) return el;
    if (!subsetMatch) subsetMatch = el;
  }
  return subsetMatch;
}

export function preserveFocusAroundRender(root, renderFn, options = {}) {
  const isDocLike = Boolean(root && (root.nodeType === 9 || "activeElement" in root));
  const doc = options.doc || root?.ownerDocument || (isDocLike ? root : null) || globalThis.document;
  if (!doc) {
    renderFn();
    return null;
  }
  const container = root || doc;
  const activeEl = doc.activeElement;
  const activeInContainer = isInside(container, activeEl, doc);
  const control = options.control || null;
  const targetEl = control || (activeInContainer ? activeEl : null);
  const controlMatchesActive = Boolean(
    control && activeEl && (activeEl === control || (typeof control.contains === "function" && control.contains(activeEl)))
  );
  const wasFocused = Boolean(
    options.forceFocus || (activeInContainer && (control ? controlMatchesActive : Boolean(activeEl)))
  );
  const scrollLeft = targetEl?.closest?.(".table-wrap")?.scrollLeft;

  if (!wasFocused && scrollLeft === undefined) {
    renderFn();
    return null;
  }

  const tagName = targetEl?.tagName || "";
  const type = targetEl?.type;
  const id = targetEl?.id || "";
  const dataset = { ...(targetEl?.dataset || {}) };
  const { selectionStart, selectionEnd } = readSelection(targetEl);

  // Refocusing a replacement field can dismiss Android's keyboard. Keep the
  // original connected while rebuilding the view around it when moveBefore exists.
  const keep = Boolean(
    wasFocused &&
    options.preserveMoveBefore !== false &&
    selectionStart != null &&
    targetEl?.isConnected &&
    doc.body?.moveBefore
  );
  if (keep) doc.body.moveBefore(targetEl, null);

  try {
    renderFn();
  } catch (error) {
    if (keep) targetEl.remove();
    throw error;
  }

  const context = { doc, previous: targetEl, dataset, id, tagName };
  let next =
    resolveTarget(options.selector, container, context) ||
    findById(container, doc, id) ||
    findByDataset(container, tagName, dataset, options.matchScope) ||
    resolveTarget(options.fallback, container, context);

  if (keep) {
    if (next && next.tagName === targetEl.tagName && next.type === type) {
      // Retire old grading styles and ARIA references without rewriting the live value.
      for (const name of targetEl.getAttributeNames()) {
        if (!next.hasAttribute(name)) targetEl.removeAttribute(name);
      }
      for (const { name, value } of next.attributes) {
        if (targetEl.getAttribute(name) !== value) targetEl.setAttribute(name, value);
      }
      next.parentNode.moveBefore(targetEl, next);
      next.remove();
      next = targetEl;
    } else {
      targetEl.remove();
    }
  }

  if (!next) return null;
  if (scrollLeft !== undefined) {
    const nextWrap = next.closest?.(".table-wrap");
    if (nextWrap) nextWrap.scrollLeft = scrollLeft;
  }
  if (wasFocused) {
    next.focus?.({ preventScroll: true });
    if (selectionStart != null && typeof next.setSelectionRange === "function") {
      try {
        next.setSelectionRange(selectionStart, selectionEnd);
      } catch {
        // Non-text inputs do not support setSelectionRange.
      }
    }
    // Beim Abgleich im Hintergrund bleibt die Seite stehen, auch wenn der Fokus außerhalb des Bilds liegt.
    if (options.scroll !== false) next.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
  }
  return next;
}

// Nach „Weiter“ oder „Neue Zahlen“ beginnt eine neue Aufgabe: Der Fokus steht dann
// auf ihrem Anfang, und der Anfang ist zu sehen. Ohne Eingabefeld als Ziel, damit
// am Handy nicht ungefragt die Tastatur aufgeht.
export function focusTaskStart(el) {
  if (!el) return null;
  if (!el.matches("a[href], button, input, select, textarea, [tabindex]")) el.tabIndex = -1;
  el.focus({ preventScroll: true });
  const { top } = el.getBoundingClientRect();
  if (top < 80 || top > innerHeight * 0.6) el.scrollIntoView({ block: "start", behavior: "instant" });
  return el;
}
