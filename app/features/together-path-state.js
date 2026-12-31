// Shared transitions for the room server and the local two-tab preview.
export const PATH_MODE = "lernweg";
export const PATH_ACTIONS = ["path-report", "path-read", "path-answer", "path-reveal", "path-next", "path-review"];

export function pathRoomSummary(state, members, viewerId) {
  const starts = state.pathStarts ?? {};
  const reported = members.filter(id => Number.isInteger(starts[id]));
  const started = reported.map(id => starts[id]).filter(position => position > 0);
  state.pathStart = started.length ? Math.min(...started) : 0;
  state.pathReports = reported.length;
  state.myPathStart = starts[viewerId] ?? null;
  delete state.pathStarts;
  for (const st of Object.values(state.stepStates ?? {})) {
    if (!st) continue;
    const submissions = st.submissions ?? {};
    st.pathAnswers = members.filter(id => submissions[id]).length;
    st.pathRatings = members.filter(id => submissions[id]?.postRating).length;
    if (st.revealed) {
      const mistake = Object.values(submissions).find(sub => sub.correct === false);
      st.pathMistake = Boolean(mistake);
      if (mistake) st.pathWrongAnswer = mistake.answer;
    }
    // Keep the compared answers anonymous. Only their author sees the grading.
    st.pathComparison = st.revealed ? Object.entries(submissions)
      .filter(([id, sub]) => id !== viewerId && !sub.late && typeof sub.answer === "string" && sub.answer)
      .map(([, sub]) => sub.answer) : [];
    st.submissions = Object.hasOwn(submissions, viewerId) ? { [viewerId]: submissions[viewerId] } : {};
  }
}

// A review is a shared view of an already visited page, not another learning attempt.
export function pathReviewIndex(state, pkg) {
  const idx = state.pathReviewIndex;
  if (idx === -1 && state.previousPathStep) return -1;
  return Number.isInteger(idx) && idx >= 0 && idx < state.stepIndex &&
    pkg[idx] && Object.hasOwn(state.stepStates ?? {}, pkg[idx].id) ? idx : null;
}

export function pathReviewTarget(state, pkg, direction) {
  if (![-1, 1].includes(direction)) return null;
  const from = pathReviewIndex(state, pkg) ?? state.stepIndex;
  for (let idx = from + direction; idx >= 0 && idx <= state.stepIndex; idx += direction) {
    if (idx === state.stepIndex || (pkg[idx] && Object.hasOwn(state.stepStates ?? {}, pkg[idx].id))) return idx;
  }
  // -1 is the last visited page of the preceding lesson. No answers cross this boundary.
  return direction < 0 && from >= 0 && state.previousPathStep ? -1 : null;
}

const fail = (error, status = 409) => ({ error, status });

export function pathTransition({ state, pkg, accounts, account, isHost, action, payload, now, nextPackage }) {
  if (action === "path-report") {
    if (state.phase !== "lobby" || !Number.isInteger(payload.start) || payload.start < 0 || payload.start > 500) {
      return fail("Der Startpunkt ist nicht verfügbar.");
    }
    state.pathStarts = { ...state.pathStarts, [account]: payload.start };
    return {};
  }
  const step = pkg[state.stepIndex];
  if (state.phase !== "active" || !step || step.id !== payload.stepId) return fail("Der Tisch ist inzwischen weiter.");
  const review = pathReviewIndex(state, pkg);
  if (action === "path-review") {
    if (!isHost) return fail("Nur die Raumleitung blättert zurück.", 403);
    if (payload.from !== (review ?? state.stepIndex) || ![-1, 1].includes(payload.direction) ||
        (payload.direction === 1 && review === null)) return fail("Der Tisch zeigt inzwischen eine andere Seite.");
    const target = pathReviewTarget(state, pkg, payload.direction);
    if (target === null) return fail("Hier gibt es keine weitere Seite.");
    if (target === state.stepIndex) delete state.pathReviewIndex;
    else {
      state.pathReviewIndex = target;
      // Everyone can now consult the previous material. Existing submissions stay untouched.
      if (["path-check", "path-retry"].includes(step.kind) && !state.stepStates[step.id]?.revealed) {
        const current = state.stepStates[step.id] ??= { revealed: false, round: 1, startedAt: now, submissions: {} };
        current.pathSharedReview = true;
      }
    }
    return {};
  }
  if (review !== null) return fail("Kehrt zuerst zur laufenden Aufgabe zurück.");
  const st = state.stepStates[step.id] ??= { revealed: false, round: 1, startedAt: now, submissions: {} };
  if (action === "path-read") {
    if (step.kind !== "path-read" || !["ready", "skip", "explain"].includes(payload.choice)) return fail("Das ist keine Erklärung.");
    const seenAt = st.submissions[account]?.seenAt ?? (payload.choice === "ready" ? now : null);
    st.submissions[account] = { read: payload.choice, at: now, ...(seenAt ? { seenAt } : {}) };
    return {};
  }
  if (action === "path-answer") {
    if (!["path-check", "path-retry"].includes(step.kind) || (st.revealed && st.submissions[account])) {
      return fail("Diese Abgabe ist bereits geschlossen.");
    }
    const answer = typeof payload.answer === "string" ? payload.answer.trim().slice(0, 280) : "";
    if (!answer || typeof payload.correct !== "boolean" && payload.correct !== null) return fail("Gib zuerst deine Antwort ein.", 400);
    st.submissions[account] = { answer, correct: payload.correct, at: now, hint: payload.hint === true || st.pathSharedReview === true, ...(st.revealed ? { late: true } : {}) };
    return {};
  }
  if (!isHost) return fail("Nur die Raumleitung schaltet weiter.", 403);
  const waiting = step.kind !== "path-read" && accounts.some(id => !st.submissions[id] ||
    (action === "path-next" && st.revealed && step.kind === "card-check" && !st.submissions[id].postRating));
  if (waiting && payload.withoutMissing !== true) return fail("Wartet auf die übrigen Personen oder macht ausdrücklich ohne sie weiter.");
  if (action === "path-reveal") {
    if (step.kind === "path-read" || st.revealed) return fail("Diese Aufgabe ist bereits abgeschlossen.");
    st.revealed = true;
    if (step.kind === "card-check") st.cardAudience = accounts.filter(id => st.submissions[id]);
    return {};
  }
  if (step.kind !== "path-read" && !st.revealed) return fail("Deckt zuerst die Antworten auf.");
  let index = state.stepIndex + 1;
  if (step.kind === "path-check" && pkg[index]?.kind === "path-retry" &&
    !Object.values(st.submissions).some(sub => sub.correct === false)) index++;
  if (index >= pkg.length) {
    if (nextPackage?.length && ["path-read", "card-check"].includes(nextPackage[0].kind) && nextPackage[0].explainerLessonId !== step.explainerLessonId) {
      state.previousPathStep = { step, revealed: Boolean(st.revealed) };
      return { nextPackage };
    }
    state.phase = "summary";
    state.finishedAt = now;
  } else {
    state.stepIndex = index;
    state.stepStartedAt = now;
    state.stepStates[pkg[index].id] ??= { revealed: false, round: 1, startedAt: now, submissions: {} };
  }
  state.explainerOpen = null;
  state.formulaOpen = false;
  return {};
}

export function ownPathArchive(round, viewerId) {
  const steps = (round.package ?? []).filter(step => {
    const states = round.stepStates ?? {};
    const st = Object.hasOwn(states, step.id) ? states[step.id] : null;
    return st && (Object.hasOwn(st.submissions ?? {}, viewerId) || (st.explainPartialAt && step.assigneeId === viewerId));
  });
  if (!steps.length) return null;
  const stepStates = Object.fromEntries(steps.map(step => {
    const st = round.stepStates[step.id];
    const own = st.submissions?.[viewerId];
    return [step.id, { ...st, submissions: own ? { [viewerId]: own } : {} }];
  }));
  return { ...round, package: steps, stepStates };
}
