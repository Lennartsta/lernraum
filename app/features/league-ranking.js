import { berlinTodayIso, shiftIsoDay } from "../core/berlin-day.js";

export function rankLeaderboard(members = [], { period = "woche", metric = "aufgaben", now = Date.now() } = {}) {
  const daysBack = period === "heute" ? 0 : period === "monat" ? 29 : 6;
  const today = berlinTodayIso(now);
  const fromIso = shiftIsoDay(today, -daysBack);
  const weekFromIso = shiftIsoDay(today, -6);
  // Der Rhythmus zählt wie auf „Heute“ von Montag bis Sonntag.
  const mondayIso = shiftIsoDay(today, -((new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7));

  let weeklyTeamTotal = 0;
  const weeklyContributions = [];

  const rows = members.map((m) => {
    const summary = m.dailySummary ?? {};
    let periodItems = 0;
    let periodDays = 0;
    let weekItems = 0;
    let rhythmDays = 0;

    for (const [day, entry] of Object.entries(summary)) {
      if (day > today) continue;
      const totalDay = Math.max(0, Math.floor(Number(entry?.items) || 0)); // Punkte, gewusste Karten sind enthalten.
      const active = totalDay > 0 || Number(entry?.cards) > 0;
      if (active && day >= mondayIso) rhythmDays += 1;
      if (day >= weekFromIso) weekItems += totalDay;
      if (day >= fromIso) {
        periodItems += totalDay;
        if (active) periodDays += 1;
      }
    }
    weeklyTeamTotal += weekItems;
    weeklyContributions.push({ displayName: m.displayName, isSelf: Boolean(m.isSelf), count: weekItems });

    const score = metric === "lerntage"
      ? periodDays
      : metric === "kompetenz"
        ? Number(m.masteredSkills ?? 0)
        : periodItems;

    return {
      accountId: m.accountId,
      isSelf: Boolean(m.isSelf),
      displayName: m.displayName,
      avatar: m.avatar ?? null,
      score,
      periodItems,
      periodDays,
      rhythmDays,
      masteredSkills: Number(m.masteredSkills ?? 0)
    };
  });

  rows.sort((a, b) => b.score - a.score || b.rhythmDays - a.rhythmDays || a.displayName.localeCompare(b.displayName, "de"));
  weeklyContributions.sort((a, b) => b.count - a.count);

  const weeklyGoal = Math.max(50, Math.ceil(Math.max(members.length, 2) * 35 / 25) * 25);
  return {
    rows,
    weeklyTeamTotal,
    weeklyGoal,
    weeklyContributions
  };
}
