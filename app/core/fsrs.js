// Open-Source FSRS-5 Spaced-Repetition-Engine (Free Spaced Repetition Scheduler, MIT-Spezifikation).
// Berechnet Stabilität (S), Schwierigkeit (D) und Abrufwahrscheinlichkeit (R) je Karte
// ohne externe Laufzeit-Abhängigkeiten — vollständig offline-fähig.

const DAY_MS = 86400000;
const MINUTE_MS = 60000;

// Offizielle FSRS-5 Standard-Gewichte (w0..w18) und Vergessenskurven-Konstanten.
export const FSRS_DEFAULTS = {
  requestRetention: 0.9,
  maximumInterval: 180,
  decay: -0.5,
  factor: 19 / 81,
  w: [
    0.40255, 1.18385, 3.173, 15.69105,
    7.1949, 0.5345, 1.4604, 0.0046,
    1.54575, 0.1192, 1.01925,
    1.9395, 0.11, 0.29605, 2.2698,
    0.2315, 2.9898,
    0.51655, 0.6621
  ]
};

const round2 = (value) => Math.round(value * 100) / 100;
const clampDifficulty = (d) => Math.min(10, Math.max(1, d));

export function initStability(rating, w = FSRS_DEFAULTS.w) {
  return Math.max(0.1, w[Math.min(4, Math.max(1, rating)) - 1]);
}

export function initDifficulty(rating, w = FSRS_DEFAULTS.w) {
  return clampDifficulty(w[4] - Math.exp(w[5] * (rating - 1)) + 1);
}

export function forgettingCurve(elapsedDays, stability) {
  const s = Math.max(0.1, Number(stability || 0.1));
  const t = Math.max(0, Number(elapsedDays || 0));
  return Math.pow(1 + (FSRS_DEFAULTS.factor * t) / s, FSRS_DEFAULTS.decay);
}

export function nextInterval(stability, requestRetention = FSRS_DEFAULTS.requestRetention, maximumInterval = FSRS_DEFAULTS.maximumInterval) {
  const s = Math.max(0.1, Number(stability || 0.1));
  const raw = (s / FSRS_DEFAULTS.factor) * (Math.pow(requestRetention, 1 / FSRS_DEFAULTS.decay) - 1);
  return Math.min(maximumInterval, Math.max(1, Math.round(raw)));
}

function nextDifficulty(difficulty, rating, w = FSRS_DEFAULTS.w) {
  const deltaD = -w[6] * (rating - 3);
  const damped = difficulty + deltaD * ((10 - difficulty) / 9);
  const target = initDifficulty(4, w);
  return clampDifficulty(w[7] * target + (1 - w[7]) * damped);
}

function shortTermStability(stability, rating, w = FSRS_DEFAULTS.w) {
  return Math.max(0.1, stability * Math.exp(w[17] * (rating - 3 + w[18])));
}

function nextRecallStability(difficulty, stability, retrievability, rating, w = FSRS_DEFAULTS.w) {
  const hardPenalty = rating === 2 ? w[15] : 1;
  const easyBonus = rating === 4 ? w[16] : 1;
  return Math.max(
    0.1,
    stability * (
      1 +
      Math.exp(w[8]) *
      (11 - difficulty) *
      Math.pow(stability, -w[9]) *
      (Math.exp((1 - retrievability) * w[10]) - 1) *
      hardPenalty *
      easyBonus
    )
  );
}

function nextForgetStability(difficulty, stability, retrievability, w = FSRS_DEFAULTS.w) {
  const next = w[11] *
    Math.pow(difficulty, -w[12]) *
    (Math.pow(stability + 1, w[13]) - 1) *
    Math.exp((1 - retrievability) * w[14]);
  return Math.max(0.1, Math.min(stability, next));
}

// Migriert bestehende Kartenstände (ohne FSRS-Schwierigkeit/Status) nahtlos.
export function normalizeFsrsCard(raw) {
  if (!raw || typeof raw !== "object" || !raw.reps) {
    return {
      stability: 0,
      difficulty: 0,
      reps: 0,
      lapses: 0,
      state: "new",
      lastRating: null,
      lastReview: 0,
      due: 0
    };
  }
  const reps = Math.max(0, Number(raw.reps || 0));
  const lapses = Math.max(0, Number(raw.lapses || 0));
  const lastRating = [1, 2, 3, 4].includes(Number(raw.lastRating)) ? Number(raw.lastRating) : 3;
  const stability = Math.max(0.1, Number(raw.stability || initStability(lastRating)));
  const difficulty = Number.isFinite(Number(raw.difficulty)) && Number(raw.difficulty) >= 1
    ? clampDifficulty(Number(raw.difficulty))
    : clampDifficulty(initDifficulty(lastRating) + lapses * 0.4);
  const validStates = new Set(["new", "learning", "review", "relearning"]);
  const state = validStates.has(raw.state)
    ? raw.state
    : (lastRating === 1 ? "relearning" : "review");

  return {
    stability,
    difficulty,
    reps,
    lapses,
    state,
    lastRating,
    lastReview: Number(raw.lastReview || 0),
    due: Number(raw.due || 0)
  };
}

export function cardRetrievability(raw, now = Date.now()) {
  const card = normalizeFsrsCard(raw);
  if (!card.reps || !card.lastReview || !card.stability) return 0;
  const elapsedDays = Math.max(0, (now - card.lastReview) / DAY_MS);
  return forgettingCurve(elapsedDays, card.stability);
}

// Berechnet alle 4 FSRS-5-Bewertungsoptionen (1=Nochmal, 2=Schwer, 3=Gut, 4=Leicht)
// inkl. Lernstufen (2 Min. / 10 Min.) und optionaler Klausurtermin-Begrenzung.
export function scheduleFsrsCard(rawCard, {
  now = Date.now(),
  requestRetention = FSRS_DEFAULTS.requestRetention,
  maximumInterval = FSRS_DEFAULTS.maximumInterval,
  clampDays = null
} = {}) {
  const card = normalizeFsrsCard(rawCard);
  const w = FSRS_DEFAULTS.w;
  const clamp = (days) => clampDays ? Math.max(1, Math.round(clampDays(days))) : Math.max(1, Math.round(days));
  const toMs = (days) => Math.max(DAY_MS, Math.round(days * DAY_MS));

  if (card.state === "new" || card.reps === 0) {
    const s1 = initStability(1, w);
    const s2 = initStability(2, w);
    const s3 = initStability(3, w);
    const s4 = initStability(4, w);
    const goodDays = clamp(nextInterval(s3, requestRetention, maximumInterval));
    const easyDays = clamp(Math.max(goodDays + 1, nextInterval(s4, requestRetention, maximumInterval)));
    return {
      1: { ms: 2 * MINUTE_MS, days: 0, stability: round2(s1), difficulty: round2(initDifficulty(1, w)), state: "learning", reps: 1, lapses: card.lapses },
      2: { ms: 10 * MINUTE_MS, days: 0, stability: round2(s2), difficulty: round2(initDifficulty(2, w)), state: "learning", reps: 1, lapses: card.lapses },
      3: { ms: toMs(goodDays), days: goodDays, stability: round2(s3), difficulty: round2(initDifficulty(3, w)), state: "review", reps: 1, lapses: card.lapses },
      4: { ms: toMs(easyDays), days: easyDays, stability: round2(s4), difficulty: round2(initDifficulty(4, w)), state: "review", reps: 1, lapses: card.lapses }
    };
  }

  const elapsedDays = card.lastReview ? Math.max(0, (now - card.lastReview) / DAY_MS) : 1;
  const isLearning = card.state === "learning" || card.state === "relearning" || card.lastRating === 1;
  const sameDay = elapsedDays < 1;
  const r = forgettingCurve(elapsedDays, card.stability);

  const calc = (rating) => {
    const d = nextDifficulty(card.difficulty, rating, w);
    let s;
    if (!isLearning && rating === 1) {
      // Auch am selben Tag senkt ein Vergessen im Review-Status die Stabilität echt ab.
      s = nextForgetStability(d, card.stability, r, w);
    } else if (isLearning || sameDay) {
      s = shortTermStability(card.stability, rating, w);
    } else {
      s = nextRecallStability(d, card.stability, r, rating, w);
    }
    return { s, d };
  };

  const r1 = calc(1);
  const r2 = calc(2);
  const r3 = calc(3);
  const r4 = calc(4);

  if (isLearning) {
    const goodDays = clamp(nextInterval(r3.s, requestRetention, maximumInterval));
    const easyDays = clamp(Math.max(goodDays + 1, nextInterval(r4.s, requestRetention, maximumInterval)));
    return {
      1: { ms: 2 * MINUTE_MS, days: 0, stability: round2(r1.s), difficulty: round2(r1.d), state: card.state === "learning" ? "learning" : "relearning", reps: card.reps + 1, lapses: card.lapses },
      2: { ms: 10 * MINUTE_MS, days: 0, stability: round2(r2.s), difficulty: round2(r2.d), state: card.state === "learning" ? "learning" : "relearning", reps: card.reps + 1, lapses: card.lapses },
      3: { ms: toMs(goodDays), days: goodDays, stability: round2(r3.s), difficulty: round2(r3.d), state: "review", reps: card.reps + 1, lapses: card.lapses },
      4: { ms: toMs(easyDays), days: easyDays, stability: round2(r4.s), difficulty: round2(r4.d), state: "review", reps: card.reps + 1, lapses: card.lapses }
    };
  }

  const hardDays = clamp(nextInterval(r2.s, requestRetention, maximumInterval));
  const goodDays = clamp(Math.max(hardDays, nextInterval(r3.s, requestRetention, maximumInterval)));
  const easyDays = clamp(Math.max(goodDays + 1, nextInterval(r4.s, requestRetention, maximumInterval)));

  return {
    1: { ms: 2 * MINUTE_MS, days: 0, stability: round2(r1.s), difficulty: round2(r1.d), state: "relearning", reps: card.reps + 1, lapses: card.lapses + 1 },
    2: { ms: toMs(hardDays), days: hardDays, stability: round2(r2.s), difficulty: round2(r2.d), state: "review", reps: card.reps + 1, lapses: card.lapses },
    3: { ms: toMs(goodDays), days: goodDays, stability: round2(r3.s), difficulty: round2(r3.d), state: "review", reps: card.reps + 1, lapses: card.lapses },
    4: { ms: toMs(easyDays), days: easyDays, stability: round2(r4.s), difficulty: round2(r4.d), state: "review", reps: card.reps + 1, lapses: card.lapses }
  };
}
