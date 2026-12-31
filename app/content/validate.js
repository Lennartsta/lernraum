// Identifiers become storage keys. Never recycle an ID when the meaning changes.
const safe = id => typeof id === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(id)
  && !(id in Object.prototype) && !["alle","karten","optional-comparison","prototype"].includes(id);
const text = v => typeof v === "string" && v.trim().length > 0;
const unique = list => new Set(list).size === list.length;
const list = v => Array.isArray(v) && v.length > 0;
const num = Number.isFinite;
export function validate(data) {
  const ids = new Set(), warnings = [];
  const check = (ok, name) => { if (!ok) throw Error("Kursdatei prüfen – " + name); };
  function item(x, required, optional = []) {
    check(x && safe(x.id) && !ids.has(x.id), "fehlende, unsichere oder doppelte ID " + x?.id);
    ids.add(x.id);
    for (const key of required) check(text(x[key]), x.id + " braucht " + key);
    for (const key of Object.keys(x))
      check(["id", ...required, ...optional].includes(key), x.id + " hat ein unbekanntes Feld " + key);
  }
  item(data, ["title"], ["courses"]);
  check(Array.isArray(data.courses), "courses muss eine Liste sein");
  const exerciseKeys=new Set(), reserved=[];
  const keysFor=t=>["family:"+(t.family??t.id),"text:"+t.prompt.normalize("NFC").trim().toLowerCase().replace(/\s+/g," ")];
  for (const c of data.courses) {
    item(c, ["title"], ["lessons"]);
    check(/^[a-z]+$/.test(c.id) && list(c.lessons), c.id + " braucht eine Fach-ID aus Kleinbuchstaben und Lektionen");
    const previous = new Set();
    for (const l of c.lessons) {
      item(l, ["title","body","source"], ["requires","weight","tasks","cards","minutes"]);
      check(Array.isArray(l.requires ?? []) && (l.requires ?? []).every(id => previous.has(id)), l.id + " verlangt eine frühere Lektion desselben Fachs");
      previous.add(l.id);
      check([1,2,3].includes(l.weight ?? 2) && Number.isInteger(l.minutes ?? 3) && (l.minutes ?? 3) >= 1 && (l.minutes ?? 3) <= 10, l.id + " Gewicht oder Dauer");
      check(Array.isArray(l.tasks) && Array.isArray(l.cards) && (l.tasks.length || l.cards.length), l.id + " braucht tasks und cards und mindestens eine Übung oder Karte");
      for (const card of l.cards) item(card, ["front","back"]);
      for (const t of l.tasks) {
        item(t, ["title","prompt","solution"], ["fields","hints","exam","family"]);
        check(list(t.fields) && Array.isArray(t.hints ?? []) && (t.hints ?? []).every(text), t.id + " Felder/Hinweise");
        check((t.exam === undefined || typeof t.exam === "boolean") && (t.family === undefined || safe(t.family)), t.id + " exam/family");
        if (t.exam) reserved.push(t);
        else keysFor(t).forEach(k=>exerciseKeys.add(k));
        for (const f of t.fields) {
          check(text(f?.label) && ["number","text","choice","multi","essay"].includes(f.type), t.id + " Feldtyp oder Beschriftung");
          const {type, answer:a, options:o, tolerance, unit, feedback} = f;
          check(Object.keys(f).every(k=>["label","type","answer","options","tolerance","unit","feedback"].includes(k)), t.id + " unbekannte Feldangabe");
          check(feedback === undefined || text(feedback), t.id + " Feedback");
          check(type === "number" ? num(a) && (unit === undefined || text(unit)) && num(tolerance ?? 0) && (tolerance ?? 0) >= 0
            : unit === undefined && tolerance === undefined, t.id + " Zahl, Einheit oder Toleranz");
          if (["choice","multi"].includes(type)) {
            const keys = type === "multi" ? a : [a];
            check(list(o) && o.length >= 2 && o.every(text) && unique(o.map(s=>s.trim().toLowerCase()))
              && list(keys) && unique(keys) && keys.every(k => Number.isInteger(k) && k>=0 && k<o.length), t.id + " Auswahl oder Lösungsschlüssel");
            if (o.length < 3 || keys.length === o.length) warnings.push(t.id+" Auswahl zu leicht?");
          } else check(o === undefined, t.id + " unerwartete Optionen");
          if (type === "text" || type === "essay") check(list(a) && a.every(text), t.id + " akzeptierte Antworten bzw. Rubrik fehlen");
        }
      }
      const train = l.tasks.filter(t=>!t.exam);
      const free = train.filter(t=>t.fields.some(f=>["number","text"].includes(f.type)));
      if (train.length < 6 || new Set(free.map(t=>t.family ?? t.id)).size < 2)
        warnings.push(l.id+" hat weniger als sechs Übungen oder zwei verschiedene frei zu lösende Fälle");
      if (!l.cards.length) warnings.push(l.id+" enthält keine Karten");
      if (!l.tasks.some(t=>t.exam)) warnings.push(l.id+" hat keine reservierte Prüfungsaufgabe");
    }
  }
  for (const t of reserved) {
    check(!keysFor(t).some(k=>exerciseKeys.has(k)), t.id+" überschneidet sich mit Übungen");
  }
  return warnings;
}
