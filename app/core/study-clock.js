// Active learning time between two checked answers. Working on paper, a calculator or
// a locked phone leave no trace, so shorter gaps count in full; longer ones are breaks.
export const PAUSE = 5 * 60_000;
// Paper work takes as long as the task does. Beyond three times its estimate nobody knows
// whether it was work or a break: then this answer has no measurement at all.
const PAPER = 3;
const SHARED = "lernraum-uhr";
let running = false, last = 0, ms = 0, page = "", limit = PAUSE, timed = false, unknown = false, written = 0;

// Another tab has already counted the time up to its last activity.
function lastAnywhere(now) {
  try {
    const other = Number(localStorage.getItem(SHARED));
    return other > last && other <= now + 60_000 ? other : last; // a corrected system clock may lag a little
  } catch { return last; }
}
function share(now) {
  if (now - written < 1000 && now >= written) return; // not on every scroll event
  written = now;
  try { localStorage.setItem(SHARED, String(now)); } catch { /* the clock is optional */ }
}

export function studyActivity(now = Date.now()) {
  if (!running) return;
  const gap = now - lastAnywhere(now);
  if (gap > 0) {
    if (gap <= limit) ms += gap;
    else if (timed) unknown = true;
  }
  last = now;
  share(now);
}

// Browsing, exams and group rounds have their own pace and do not run the clock.
// minutes: estimate of the open task; 0 for lessons and cards, where a long gap is a break.
export function setStudyPage(learning, now = Date.now(), { page: next = "", minutes = 0 } = {}) {
  const active = Boolean(learning);
  const key = active ? (next || (typeof learning === "string" ? learning : "")) : "";
  if (active && running && key === page) {
    studyActivity(now);
  } else {
    ms = 0;
    unknown = false;
    last = now;
    if (active) share(now);
  }
  running = active;
  page = key;
  timed = active && minutes > 0;
  limit = Math.max(PAUSE, PAPER * minutes * 60_000);
}

// Reading the feedback of one answer belongs to the next one; only the sum matters.
export function takeStudySeconds(now = Date.now()) {
  if (!running) return 0;
  studyActivity(now);
  const seconds = unknown ? 0 : Math.round(ms / 1000);
  ms = 0;
  unknown = false;
  return seconds;
}
