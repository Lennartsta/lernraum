// Mergeable time spans: bound storage independently of the number of attempts.
export const safeTime = value => Number.isSafeInteger(value) && value > 0 && value < 8e15;
export const firstTime = (...ts) => ts.filter(safeTime).sort((a,b) => a-b)[0] || 0;
const lastKey = key => "last" + key[0].toUpperCase() + key.slice(1);
export function span(rows,key) {
  const values = rows.filter(r=>safeTime(r[key])).flatMap(r => {
    const end = r[lastKey(key)];
    return safeTime(end) && end>=r[key] ? [r[key],end] : [r[key]];
  });
  const a = firstTime(...values), b = Math.max(a,...values);
  return {[key]:a, ...(b>a ? {[lastKey(key)]:b} : {})};
}
// For help/misses spanning the entire valid window we cannot rule out an
// intermediate contact. Prefer uncertainty over spurious independent mastery.
export function inWindow(r,key,lower,upper) {
  const a = r?.[key], b = r?.[lastKey(key)];
  if (safeTime(a) && a>=lower && a<=upper) return a;
  if (safeTime(b) && b>=lower && b<=upper) return b;
  return key !== "solved" && safeTime(a) && a<lower && safeTime(b) && b>upper ? lower : 0;
}
