// Browser connectivity and cached-shell fallback are hints, not permission to send data.
// Only learner-initiated external feedback needs them; drafts and rubrics remain local.
let offline = Boolean(globalThis.document?.querySelector?.('meta[name="lernraum-offline"]'));
export const externalStudyAvailable = () => !offline && globalThis.navigator?.onLine !== false;
export function setStudyOffline(value) { offline = Boolean(value); }

// Prefer locally gradable exercises in automatic suggestions. A deliberately opened
// case/essay still works with its model answer and rubric; MC with *optional*
// external reasoning feedback still has its ordinary, local answer key.
export function canRecommendRichTask(task, online = externalStudyAvailable()) {
  // Papierfälle haben keine Abgabe, die einen geführten Schritt abschließen könnte.
  if (task?.paperOnly === true) return false;
  return online || !["case", "open-operator"].includes(task?.type);
}

export function nextRichInSeries(series, taskId, online = externalStudyAvailable()) {
  const index = series.findIndex(task => task.id === taskId);
  return index < 0 ? null : series.slice(index + 1).find(task => canRecommendRichTask(task, online)) ?? null;
}
