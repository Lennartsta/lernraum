// Nur einzelne Plätze sind flexibel. Einstieg, Rollen und Abschluss bleiben fest.
export function mixSlot(config, step, index) {
  return config?.mode !== "lernweg" && !config?.skillId && index % 5 === 1 &&
    step?.kind !== "exit-ticket" && !step?.kind?.startsWith("path-");
}

// Keine Zuordnung zwischen Person und Themen speichern. Pro Lobby und Konto
// zählt höchstens eine Meldung. Die Summen verlassen den Server nicht.
export function addMixVote(state, account, topics) {
  if (state.phase !== "lobby" || !Array.isArray(topics)) return;
  const mix = state.mixVotes ??= { voters: [], totals: {} };
  if (mix.voters.includes(account) || mix.voters.length >= 40) return;
  mix.voters.push(account);
  for (const id of new Set(topics.slice(0, 4))) {
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,42}$/i.test(id)) continue;
    if (!(id in Object.prototype)) mix.totals[id] = (mix.totals[id] ?? 0) + 1;
  }
}

export function selectMix(config, pkg, choices, state, random = Math.random) {
  const votes = state.mixVotes;
  delete state.mixVotes;
  if (!votes || !choices?.length || config?.skillId || config?.mode === "lernweg") return pkg;
  const used = new Set([...(state.usedRefs ?? []), ...pkg.flatMap(s => s.refIds ?? [s.refId])]);
  const weight = step => Object.hasOwn(votes.totals, step.skillId) ? votes.totals[step.skillId] : 0;
  return pkg.map((step, index) => {
    if (!mixSlot(config, step, index)) return step;
    const pool = choices.filter(s => s.kind === step.kind && s.courseId === step.courseId &&
      !used.has(s.refId) && !s.refIds && weight(s) > weight(step));
    if (!pool.length || random() >= 0.65) return step;
    // Häufig genannte Themen haben mehr Lose, auch ein Einzeltipp hat eine Chance.
    let draw = random() * pool.reduce((sum, item) => sum + weight(item), 0);
    const chosen = pool.find(item => (draw -= weight(item)) < 0);
    if (!chosen) return step;
    used.add(chosen.refId);
    return { ...chosen, id: "mix-" + index + "-" + chosen.id.slice(0, 65), assigneeId: step.assigneeId };
  });
}
