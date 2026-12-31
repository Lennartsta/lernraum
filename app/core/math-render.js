// Offline-first LaTeX -> native HTML5 MathML renderer.
// Zero external dependencies, pure ES module.
const HTML_ESCAPE = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => HTML_ESCAPE[ch]);
}

// MathML schneidet gewöhnliche Leerzeichen an den Rändern von <mtext> ab.
// Nur diese Abstände schützen; TeX-Quelle, Binnenabstände und Escaping bleiben erhalten.
function escapeMathText(text) {
  return escapeHtml(text).replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "\u00a0");
}

const GREEK_AND_SYMBOLS = {
  Delta: ["mi", "\u0394"],
  Sigma: ["mi", "\u03A3"],
  Omega: ["mi", "\u03A9"],
  Pi: ["mi", "\u03A0"],
  Phi: ["mi", "\u03A6"],
  Gamma: ["mi", "\u0393"],
  Lambda: ["mi", "\u039B"],
  Theta: ["mi", "\u0398"],
  alpha: ["mi", "\u03B1"],
  beta: ["mi", "\u03B2"],
  gamma: ["mi", "\u03B3"],
  delta: ["mi", "\u03B4"],
  epsilon: ["mi", "\u03F5"],
  varepsilon: ["mi", "\u03B5"],
  zeta: ["mi", "\u03B6"],
  eta: ["mi", "\u03B7"],
  theta: ["mi", "\u03B8"],
  kappa: ["mi", "\u03BA"],
  lambda: ["mi", "\u03BB"],
  mu: ["mi", "\u03BC"],
  nu: ["mi", "\u03BD"],
  xi: ["mi", "\u03BE"],
  pi: ["mi", "\u03C0"],
  rho: ["mi", "\u03C1"],
  sigma: ["mi", "\u03C3"],
  tau: ["mi", "\u03C4"],
  phi: ["mi", "\u03D5"],
  varphi: ["mi", "\u03C6"],
  chi: ["mi", "\u03C7"],
  psi: ["mi", "\u03C8"],
  omega: ["mi", "\u03C9"],
  infty: ["mi", "\u221E"],
  cdot: ["mo", "\u00B7"],
  times: ["mo", "\u00D7"],
  div: ["mo", "\u00F7"],
  pm: ["mo", "\u00B1"],
  mp: ["mo", "\u2213"],
  le: ["mo", "\u2264"],
  leq: ["mo", "\u2264"],
  ge: ["mo", "\u2265"],
  geq: ["mo", "\u2265"],
  neq: ["mo", "\u2260"],
  ne: ["mo", "\u2260"],
  approx: ["mo", "\u2248"],
  equiv: ["mo", "\u2261"],
  to: ["mo", "\u2192"],
  rightarrow: ["mo", "\u2192"],
  leftarrow: ["mo", "\u2190"],
  Rightarrow: ["mo", "\u21D2"],
  Leftarrow: ["mo", "\u21D0"],
  Leftrightarrow: ["mo", "\u21D4"],
  Longleftrightarrow: ["mo", "\u27FA"],
  iff: ["mo", "\u21D4"],
  gg: ["mo", "\u226B"],
  ll: ["mo", "\u226A"],
  in: ["mo", "\u2208"],
  notin: ["mo", "\u2209"],
  subset: ["mo", "\u2282"],
  subseteq: ["mo", "\u2286"],
  cup: ["mo", "\u222A"],
  cap: ["mo", "\u2229"],
  forall: ["mo", "\u2200"],
  exists: ["mo", "\u2203"],
  partial: ["mo", "\u2202"],
  dots: ["mo", "\u2026"],
  ldots: ["mo", "\u2026"],
  cdots: ["mo", "\u22EF"],
  lceil: ["mo", "\u2308"],
  rceil: ["mo", "\u2309"],
  lfloor: ["mo", "\u230A"],
  rfloor: ["mo", "\u230B"],
  euro: ["mo", "\u20AC"]
};

const TEXT_FUNCTIONS = new Set(["max", "min", "lim", "ln", "log", "exp", "sin", "cos", "tan", "sup", "inf", "arg", "det"]);

const BIG_OPERATORS = {
  sum: "\u2211",
  prod: "\u220F",
  int: "\u222B"
};

const SPACING_COMMANDS = {
  ",": "0.167em",
  ":": "0.222em",
  ";": "0.278em",
  "!": "-0.167em",
  quad: "1em",
  qquad: "2em"
};

const LEFT_RIGHT_DELIMS = {
  "(": "(",
  ")": ")",
  "[": "[",
  "]": "]",
  "\\{": "{",
  "\\}": "}",
  "|": "|",
  "\\|": "\u2016",
  "\\lceil": "\u2308",
  "\\rceil": "\u2309",
  "\\lfloor": "\u230A",
  "\\rfloor": "\u230B",
  ".": ""
};

function wrapMrow(nodes) {
  if (!nodes.length) return "<mrow></mrow>";
  if (nodes.length === 1) return nodes[0];
  return "<mrow>" + nodes.join("") + "</mrow>";
}

function createParser(src) {
  // „0{,}5“ und „2{,}50“ sind eine Zahl. Als drei Zeichen gesetzt klaffte hinter dem Komma eine Lücke.
  const input = String(src ?? "").replace(/(\d)\{,\}(?=\d)/g, "$1,");
  let pos = 0;

  function skipSpaces() {
    while (pos < input.length && /\s/.test(input[pos])) pos++;
  }

  function readCommandName() {
    // Assumes current char is '\'
    pos++;
    if (pos >= input.length) return "";
    const ch = input[pos];
    if (!/[A-Za-z]/.test(ch)) {
      pos++;
      return ch;
    }
    const start = pos;
    while (pos < input.length && /[A-Za-z]/.test(input[pos])) pos++;
    return input.slice(start, pos);
  }

  function readRawTextGroup() {
    skipSpaces();
    if (pos >= input.length) return "";
    if (input[pos] !== "{") {
      const ch = input[pos++];
      return ch;
    }
    pos++; // skip '{'
    let depth = 1;
    let out = "";
    while (pos < input.length && depth > 0) {
      const ch = input[pos++];
      if (ch === "\\" && pos < input.length) {
        const next = input[pos];
        if (next === "{" || next === "}" || next === "%" || next === "&" || next === "$" || next === "#") {
          out += next;
          pos++;
        } else {
          out += ch;
        }
      } else if (ch === "{") {
        depth++;
        out += ch;
      } else if (ch === "}") {
        depth--;
        if (depth > 0) out += ch;
      } else {
        out += ch;
      }
    }
    return out;
  }

  function readBracketGroup() {
    skipSpaces();
    if (pos >= input.length || input[pos] !== "[") return null;
    pos++; // skip '['
    let depth = 1;
    let inner = "";
    while (pos < input.length && depth > 0) {
      const ch = input[pos++];
      if (ch === "[") depth++;
      else if (ch === "]") {
        depth--;
        if (depth === 0) break;
      }
      inner += ch;
    }
    return parseFragment(inner);
  }

  function readDelimToken() {
    skipSpaces();
    if (pos >= input.length) return "";
    if (input[pos] === "\\") {
      const save = pos;
      const cmd = readCommandName();
      const key = "\\" + cmd;
      if (Object.hasOwn(LEFT_RIGHT_DELIMS, key)) return LEFT_RIGHT_DELIMS[key];
      if (cmd === "langle") return "\u27E8";
      if (cmd === "rangle") return "\u27E9";
      pos = save;
      return "";
    }
    const ch = input[pos++];
    return Object.hasOwn(LEFT_RIGHT_DELIMS, ch) ? LEFT_RIGHT_DELIMS[ch] : ch;
  }

  function parseLeftRight() {
    const openDelim = readDelimToken();
    const inner = [];
    while (pos < input.length) {
      skipSpaces();
      if (pos >= input.length) break;
      if (input.startsWith("\\right", pos) && !/[A-Za-z]/.test(input[pos + 6] || "")) {
        pos += 6;
        const closeDelim = readDelimToken();
        const items = [];
        if (openDelim) items.push('<mo stretchy="true">' + escapeHtml(openDelim) + "</mo>");
        items.push(...inner);
        if (closeDelim) items.push('<mo stretchy="true">' + escapeHtml(closeDelim) + "</mo>");
        return wrapMrow(items);
      }
      const node = parseAtomWithScripts();
      if (node !== null) inner.push(node);
    }
    const items = [];
    if (openDelim) items.push('<mo stretchy="true">' + escapeHtml(openDelim) + "</mo>");
    items.push(...inner);
    return wrapMrow(items);
  }

  function parseRequiredArg() {
    skipSpaces();
    if (pos >= input.length) return "<mrow></mrow>";
    if (input[pos] === "{") {
      pos++;
      const nodes = parseGroupContent("}");
      return wrapMrow(nodes);
    }
    const atom = parseSingleAtom();
    return atom || "<mrow></mrow>";
  }

  function parseSingleAtom() {
    skipSpaces();
    if (pos >= input.length) return null;
    const ch = input[pos];

    if (ch === "}") {
      return null;
    }

    if (ch === "{") {
      pos++;
      return wrapMrow(parseGroupContent("}"));
    }

    if (ch === "\\") {
      const cmd = readCommandName();
      if (!cmd) return null;

      if (cmd === "left") {
        return parseLeftRight();
      }
      if (cmd === "right") {
        // Stray \right without matching \left: consume delimiter safely
        readDelimToken();
        return null;
      }
      if (cmd === "big" || cmd === "Big" || cmd === "bigl" || cmd === "bigr" || cmd === "Bigl" || cmd === "Bigr" || cmd === "bigg" || cmd === "Bigg") {
        const delim = readDelimToken();
        if (!delim) return null;
        const size = cmd.startsWith("Big") ? "1.4em" : "1.15em";
        return '<mo stretchy="true" minsize="' + size + '" maxsize="' + size + '">' + escapeHtml(delim) + "</mo>";
      }
      if (cmd === "underbrace") {
        const arg = parseRequiredArg();
        return { isBigOp: true, mathml: "<munder>" + arg + '<mo stretchy="true">\u23DF</mo></munder>' };
      }
      if (cmd === "stackrel") {
        const top = parseRequiredArg();
        const base = parseRequiredArg();
        return "<mover>" + base + top + "</mover>";
      }
      if (cmd === "rm") {
        skipSpaces();
        if (pos < input.length && input[pos] === "{") {
          const txt = readRawTextGroup();
          if (/\s/.test(txt) || txt.length === 0) return "<mtext>" + escapeMathText(txt) + "</mtext>";
          return '<mi mathvariant="normal">' + escapeHtml(txt) + "</mi>";
        }
        const start = pos;
        while (pos < input.length && !/[}\\_^]/.test(input[pos])) pos++;
        const txt = input.slice(start, pos).trim();
        if (!txt) return null;
        if (/\s/.test(txt)) return "<mtext>" + escapeMathText(txt) + "</mtext>";
        return '<mi mathvariant="normal">' + escapeHtml(txt) + "</mi>";
      }
      if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
        const num = parseRequiredArg();
        const den = parseRequiredArg();
        return "<mfrac>" + num + den + "</mfrac>";
      }
      if (cmd === "sqrt") {
        const idx = readBracketGroup();
        const base = parseRequiredArg();
        if (idx !== null) return "<mroot>" + base + idx + "</mroot>";
        return "<msqrt>" + base + "</msqrt>";
      }
      if (Object.hasOwn(BIG_OPERATORS, cmd)) {
        return { isBigOp: true, mathml: "<mo>" + BIG_OPERATORS[cmd] + "</mo>" };
      }
      if (cmd === "text" || cmd === "mbox") {
        const txt = readRawTextGroup();
        return "<mtext>" + escapeMathText(txt) + "</mtext>";
      }
      if (cmd === "mathrm" || cmd === "operatorname") {
        const txt = readRawTextGroup();
        if (/\s/.test(txt) || txt.length === 0) {
          return "<mtext>" + escapeMathText(txt) + "</mtext>";
        }
        return '<mi mathvariant="normal">' + escapeHtml(txt) + "</mi>";
      }
      if (cmd === "mathbf" || cmd === "textbf") {
        const txt = readRawTextGroup();
        if (/\s/.test(txt)) {
          return '<mtext style="font-weight:700">' + escapeMathText(txt) + "</mtext>";
        }
        return '<mi mathvariant="bold">' + escapeHtml(txt) + "</mi>";
      }
      if (cmd === "textit") {
        const txt = readRawTextGroup();
        return '<mi mathvariant="italic">' + escapeHtml(txt) + "</mi>";
      }
      if (cmd === "overline" || cmd === "bar") {
        const arg = parseRequiredArg();
        return "<mover>" + arg + "<mo>\u00AF</mo></mover>";
      }
      if (cmd === "hat") {
        const arg = parseRequiredArg();
        return "<mover>" + arg + "<mo>^</mo></mover>";
      }
      if (Object.hasOwn(SPACING_COMMANDS, cmd)) {
        return '<mspace width="' + SPACING_COMMANDS[cmd] + '"/>';
      }
      if (cmd === "{" || cmd === "}" || cmd === "%" || cmd === "&" || cmd === "$" || cmd === "#") {
        return "<mo>" + escapeHtml(cmd) + "</mo>";
      }
      if (cmd === "_") {
        return "<mo>_</mo>";
      }
      if (cmd === "\\") {
        return '<mspace linebreak="newline"/>';
      }
      if (Object.hasOwn(GREEK_AND_SYMBOLS, cmd)) {
        const [tag, sym] = GREEK_AND_SYMBOLS[cmd];
        return "<" + tag + ">" + escapeHtml(sym) + "</" + tag + ">";
      }
      if (TEXT_FUNCTIONS.has(cmd)) {
        return '<mi mathvariant="normal">' + escapeHtml(cmd) + "</mi>";
      }
      return '<mi mathvariant="normal">' + escapeHtml(cmd) + "</mi>";
    }

    // Number literal (supports German decimals like 1,19 or 1.200,50)
    if (/[0-9]/.test(ch)) {
      let num = "";
      while (pos < input.length) {
        const cur = input[pos];
        if (/[0-9]/.test(cur)) {
          num += cur;
          pos++;
        } else if ((cur === "," || cur === ".") && /[0-9]/.test(input[pos + 1] || "")) {
          num += cur;
          pos++;
        } else {
          break;
        }
      }
      return "<mn>" + escapeHtml(num) + "</mn>";
    }

    pos++;
    if (ch === "-") return "<mo>\u2212</mo>";
    if (ch === "*") return "<mo>*</mo>";
    // Verhältnis 4 : 1. Browser setzen den Doppelpunkt sonst wie ein Satzzeichen, links ohne Abstand.
    if (ch === ":") return '<mo lspace="0.2em" rspace="0.2em">:</mo>';
    // Only explicit \left...\right should stretch with tall neighbours.
    if (ch === "(" || ch === ")") return '<mo stretchy="false">' + ch + '</mo>';
    // Als Operator bekäme die Einheit auf beiden Seiten eine Lücke, auch vor der Klammer oder dem Punkt danach.
    if (ch === "€" || ch === "%") return "<mtext>" + (/\s/.test(input[pos - 2] ?? "") ? "\u00a0" : "") + ch + "</mtext>";
    if (/[+=<>[\]|/:;,!?]/.test(ch)) {
      return "<mo>" + escapeHtml(ch) + "</mo>";
    }
    if (/[A-Za-z\u00C0-\u024F]/.test(ch)) {
      return "<mi>" + escapeHtml(ch) + "</mi>";
    }
    return "<mo>" + escapeHtml(ch) + "</mo>";
  }

  function parseAtomWithScripts() {
    skipSpaces();
    if (pos >= input.length || input[pos] === "}") return null;

    let baseObj = null;
    let isBigOp = false;

    if (input[pos] === "_" || input[pos] === "^") {
      baseObj = "<mrow></mrow>";
    } else {
      const atom = parseSingleAtom();
      if (atom === null) return null;
      if (typeof atom === "object" && atom.isBigOp) {
        isBigOp = true;
        baseObj = atom.mathml;
      } else {
        baseObj = atom;
      }
    }

    let sub = null;
    let sup = null;
    // Allow _ and ^ in either order (e.g., C_0^2 or C^2_0)
    for (let k = 0; k < 2; k++) {
      skipSpaces();
      if (pos >= input.length) break;
      if (input[pos] === "_" && sub === null) {
        pos++;
        sub = parseRequiredArg();
      } else if (input[pos] === "^" && sup === null) {
        pos++;
        sup = parseRequiredArg();
      } else {
        break;
      }
    }

    if (sub !== null && sup !== null) {
      const tag = isBigOp ? "munderover" : "msubsup";
      return "<" + tag + ">" + baseObj + sub + sup + "</" + tag + ">";
    }
    if (sub !== null) {
      const tag = isBigOp ? "munder" : "msub";
      return "<" + tag + ">" + baseObj + sub + "</" + tag + ">";
    }
    if (sup !== null) {
      const tag = isBigOp ? "mover" : "msup";
      return "<" + tag + ">" + baseObj + sup + "</" + tag + ">";
    }
    return baseObj;
  }

  function parseGroupContent(stopChar = null) {
    const nodes = [];
    while (pos < input.length) {
      skipSpaces();
      if (pos >= input.length) break;
      if (stopChar && input[pos] === stopChar) {
        pos++;
        break;
      }
      if (input[pos] === "}") {
        // Unexpected closing brace at top-level: skip safely
        pos++;
        continue;
      }
      const node = parseAtomWithScripts();
      if (node !== null) nodes.push(node);
    }
    return nodes;
  }

  return parseGroupContent(null);
}

function parseFragment(tex) {
  return wrapMrow(createParser(tex));
}

function estimateNodeChars(node) {
  return node.replace(/<[^>]+>/g, "").length;
}

function splitLong(nodes, displayMode) {
  const totalChars = nodes.reduce((sum, node) => sum + estimateNodeChars(node), 0);
  if (nodes.length < 9 && totalChars < (displayMode ? 22 : 34)) return [nodes];
  const parts = [[]];
  let depth = 0, chunk = 0, chunkChars = 0;
  for (const node of nodes) {
    const op = /^<mo[^>]*>([^<]*)<\/mo>$/.exec(node)?.[1];
    const opens = (node.match(/<mo[^>]*>[(\[]<\/mo>/g) || []).length;
    const closes = (node.match(/<mo[^>]*>[)\]]<\/mo>/g) || []).length;
    const strong = op === "=" || op === "≈" || op === "⇒" || op === "→";
    const weak = op === "+" || op === "−";
    const nodeChars = estimateNodeChars(node);
    const isQuadSpace = displayMode && depth === 0 && /^<mspace width="(?:1|2)em"\/>$/.test(node);
    if (isQuadSpace && parts[parts.length - 1].length) {
      parts[parts.length - 1].push(node);
      parts.push([]); chunk = 0; chunkChars = 0;
      continue;
    }
    const longTextSuffix = displayMode && depth === 0 && nodeChars >= 20 && /^<mtext[^>]*>[\s\u00a0]/.test(node);
    // Ein kurzes Formelzeichen bleibt bei seinem Gleichheitszeichen („B = …“).
    // Gleichheitszeichen, Summanden und lange Textzusätze bieten Umbruchstellen für schmale Spalten.
    if (
      parts[parts.length - 1].length &&
      (
        (depth === 0 && op && ((strong && !(displayMode && chunkChars < 5)) || (weak && (chunk >= (displayMode ? 3 : 10) || (displayMode && chunkChars >= 12))))) ||
        longTextSuffix
      )
    ) {
      parts.push([]); chunk = 0; chunkChars = 0;
    }
    parts[parts.length - 1].push(node); chunk++; chunkChars += nodeChars;
    depth = Math.max(0, depth + opens - closes);
  }
  return parts.filter(p => p.length);
}

export function renderLatex(tex, displayMode = false) {
  const mode = displayMode ? "block" : "inline";
  try {
    const raw = String(tex ?? "").trim();
    if (!raw) {
      return '<math class="lernraum-math" display="' + mode + '"><mrow></mrow></math>';
    }
    const nodes = createParser(raw);
    // Lange Formeln werden an Rechenzeichen (außerhalb von Klammern) in mehrere
    // Inline-Stücke geteilt, damit der Browser dazwischen umbrechen kann.
    const parts = splitLong(nodes, displayMode);
    // data-tex hält die Formel als Text fest, z. B. für die Übergabe an einen KI-Chat (features/ai-handoff.js).
    const source = ' data-tex="' + escapeHtml(raw) + '"';
    if (parts.length > 1) {
      const pieces = parts.map((part, i) => '<math class="lernraum-math" display="inline"' + (i ? ' data-tex-part' : source) + '>' + part.join("").replace(/^<mo(?=[ >])/, i ? '<mo form="infix"' : "<mo") + "</math>").join("<wbr>");
      return displayMode ? '<span class="lernraum-math-block">' + pieces + "</span>" : pieces;
    }
    return '<math class="lernraum-math" display="' + mode + '"' + source + '>' + nodes.join("") + "</math>";
  } catch {
    return '<math class="lernraum-math" display="' + mode + '"><mtext>' + escapeHtml(tex) + "</mtext></math>";
  }
}

// Reine Zahlen mit Einheit (z. B. \(24.000\,\text{€}\), \(40\,\%\)) stehen im Fließtext
// in der Textschrift. Nur echte Formeln (Brüche, Indizes, Symbole) werden als MathML gesetzt.
function plainInlineNumber(tex) {
  const text = String(tex)
    .replace(/\\text\{([^{}]*)\}/g, "$1")
    .replace(/\{,\}/g, ",")
    .replace(/\\[,;:! ]/g, "\u202F")
    .replace(/\\%/g, "%")
    .replace(/\s+/g, " ")
    .trim();
  if (!/\d/.test(text) || text.length > 24) return null;
  if (!/^[-+−]?[\d.,\u202F ]+(?:\s?(?:%|€|Tsd\.?|Mio\.?|Stk\.?|Stück|Tage|T|h|Jahre))?$/.test(text)) return null;
  return text.replace(/^-/, "−").replace(/(\d) ?(?=[%€A-Za-z])/, "$1\u00a0");
}

const BLOCK_MATH = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/g;
const INLINE_MATH = /\\\(([\s\S]+?)\\\)/g;
// Einzelne Sterne gehören zum Text, etwa in „Auftraggeber*in“.
const STRONG_TEXT = /(?<!\*)\*\*(?![\s*])((?:[^*\r\n]|\*(?!\*))+?)(?<![\s*])\*\*(?!\*)/g;

// Betrag und Einheit bleiben beim Zeilenumbruch zusammen.
const UNIT_GAP = /(\d) (?=(?:[€%]|T€|Mio\.|Mrd\.)(?![\p{L}\d]))/gu;

const SYMBOL = "\\p{Lu}[\\p{L}]{0,4}|[\\p{L}ΔΣ]{1,2}";
const SCRIPT = "\\{[^{}]{1,24}\\}|[\\p{L}\\d]{1,12}(?:,[\\p{L}\\d]{1,8})?";
const PLAIN_NOTATION = new RegExp("(?<![\\p{L}\\d_/#.\\\\&-])(" + SYMBOL + ")_(" + SCRIPT + ")(?:\\^(\\{[^{}]{1,24}\\}|[\\p{L}\\d]{1,4}))?(?![\\p{L}\\d_{])" +
  "|(?<=[\\p{L}\\d)])\\^(\\{[^{}]{1,24}\\}|\\([^()]{1,12}\\)|[−-]?[\\p{L}\\d]{1,4})(?![\\p{L}\\d_{])", "gu");

const scriptText = (value) => value.replace(/^\{([\s\S]*)\}$/, "$1");
const wordTex = (value) => /^\p{L}{2,}$/u.test(value) ? "\\text{" + value + "}" : value;
const scriptTex = (value) => scriptText(value).split(",").map(wordTex).join("{,}");

// Erwartet bereits maskierten Text und ergänzt nur eigenes Formel-HTML.
export function renderPlainNotation(escaped) {
  if (!/[_^]/.test(escaped)) return escaped;
  return escaped.replace(PLAIN_NOTATION, (match, base, sub, sup, power) => power
    ? "<sup>" + scriptText(power).replace(/^\((.*)\)$/, "$1").replace(/-/g, "−") + "</sup>"
    : '<span class="symbol-inline">' + renderLatex(wordTex(base) + "_{" + scriptTex(sub) + "}" + (sup ? "^{" + scriptTex(sup) + "}" : "")) + "</span>");
}

// Für Stellen ohne HTML (Auswahllisten, Vorlesetexte): Tiefstellung mit Unicode-Zeichen, sonst mit Leerzeichen.
const SUBSCRIPTS = Object.fromEntries([..."0123456789aehijklmnoprstuvx+-−"].map((char, i) => [char, [..."₀₁₂₃₄₅₆₇₈₉ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ₊₋₋"][i]]));
export function plainNotation(text) {
  return String(text ?? "").replace(PLAIN_NOTATION, (match, base, sub, sup, power) => {
    if (power) return match;
    const low = [...scriptText(sub)];
    return base + (low.every((char) => SUBSCRIPTS[char]) ? low.map((char) => SUBSCRIPTS[char]).join("") : " " + low.join("")) + (sup ? " " + scriptText(sup) : "");
  });
}

function formatInlineMath(text) {
  return text.split(INLINE_MATH).map((part, index) => {
    if (index % 2 === 0) return renderPlainNotation(escapeHtml(part.replace(UNIT_GAP, "$1\u00a0"))).replace(/\r?\n/g, "<br>");
    const plain = plainInlineNumber(part);
    return plain
      ? '<span class="num-inline">' + escapeHtml(plain) + "</span>"
      : '<span class="formula-inline">' + renderLatex(part, false) + "</span>";
  }).join("");
}

function formatInline(text, trimLeadingNewline, trimTrailingNewline) {
  if (trimLeadingNewline) text = text.replace(/^\r?\n/, "");
  if (trimTrailingNewline) text = text.replace(/\r?\n$/, "");
  return text.split(STRONG_TEXT).map((part, index) => {
    const html = formatInlineMath(part);
    return index % 2 ? "<strong>" + html + "</strong>" : html;
  }).join("");
}

export function renderRichText(text) {
  const raw = String(text ?? "");
  let html = "";
  let offset = 0;
  for (const match of raw.matchAll(BLOCK_MATH)) {
    html += formatInline(raw.slice(offset, match.index), offset > 0, true);
    html += '<div class="formula-block">' + renderLatex(match[0].slice(2, -2), true) + "</div>";
    offset = match.index + match[0].length;
  }
  return html + formatInline(raw.slice(offset), offset > 0, false);
}

// Kleine Blocksatz-Hilfe für Erklärtexte: Absätze, Aufzählungen ("- "), nummerierte Schritte ("1. ")
// und einfache Tabellen ("| a | b |"). Inline-Formatierung und Formeln übernimmt renderRichText.
export function renderBlocks(text) {
  return String(text ?? "").split(/\n\s*\n/).map((block) => {
    const raw = block.split("\n").filter((l) => l.trim());
    const lines = raw.map((l) => l.trim());
    if (!lines.length) return "";
    // Listen: "- " ungeordnet, "1. " nummeriert; eingerückte Zeilen ("  - …") werden Unterpunkte des vorherigen Punkts.
    const ordered = /^\d+\. /.test(lines[0]);
    const marker = ordered ? /^\d+\. / : /^- /;
    if (raw.every((l, i) => marker.test(lines[i]) || (i > 0 && /^\s+- /.test(l)))) {
      const items = [];
      raw.forEach((l, i) => {
        if (/^\s+- /.test(l)) items[items.length - 1].sub.push(lines[i].slice(2));
        else items.push({ text: lines[i].replace(marker, ""), sub: [] });
      });
      const tag = ordered ? "ol" : "ul";
      return '<' + tag + '>' + items.map((it) => '<li>' + renderRichText(it.text) +
        (it.sub.length ? '<ul>' + it.sub.map((x) => '<li>' + renderRichText(x) + '</li>').join("") + '</ul>' : '') + '</li>').join("") + '</' + tag + '>';
    }
    if (lines.every((l) => l.startsWith("|"))) {
      const rows = lines.filter((l) => !/^\|[\s|:-]+\|$/.test(l)).map((l) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      const [head, ...body] = rows;
      return '<div class="lp-table-wrap"><table class="lp-table"><thead><tr>' + head.map((c) => '<th scope="col">' + renderRichText(c) + '</th>').join("") + '</tr></thead><tbody>' +
        body.map((r) => '<tr>' + r.map((c) => '<td>' + renderRichText(c) + '</td>').join("") + '</tr>').join("") + '</tbody></table></div>';
    }
    // Abgesetzte Formeln stehen neben den Absätzen, nie darin (<div> in <p> wäre ungültig).
    return lines.join("\n").split(/(\$\$[\s\S]+?\$\$)/).filter((part) => part.trim())
      .map((part) => part.startsWith("$$") ? renderRichText(part) : '<p>' + renderRichText(part.trim()) + '</p>').join("");
  }).join("");
}

const ASCII_MATH_DELIM = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\))/g;
const ASCII_FORMULA_TOKEN = /(\([^()]+?\))\^([A-Za-z0-9+−-]+)|(?<![A-Za-z0-9_])([A-Za-z][A-Za-z0-9]*)(?:_([A-Za-z0-9]+))(?:\^([A-Za-z0-9+−-]+))?|(?<![A-Za-z0-9_])([A-Za-z][A-Za-z0-9]*)\^([A-Za-z0-9+−-]+)/g;

function formatAsciiAtom(token) {
  return token.length > 1 && /^[A-Za-z]+$/.test(token) ? "\\text{" + token + "}" : token;
}

export function normalizeFormulaAscii(text) {
  const raw = String(text ?? "");
  if (!/[_^]/.test(raw)) return raw;
  return raw.split(ASCII_MATH_DELIM).map((segment, index) => {
    if (index % 2 === 1) return segment;
    return segment.replace(ASCII_FORMULA_TOKEN, (match, groupBase, groupExp, subBase, subPart, subExp, powBase, powExp) => {
      if (groupBase && groupExp) {
        return "\\(" + groupBase + "^{" + formatAsciiAtom(groupExp) + "}\\)";
      }
      if (subBase && subPart) {
        const expPart = subExp ? "^{" + formatAsciiAtom(subExp) + "}" : "";
        return "\\(" + formatAsciiAtom(subBase) + "_{" + formatAsciiAtom(subPart) + "}" + expPart + "\\)";
      }
      if (powBase && powExp) {
        return "\\(" + formatAsciiAtom(powBase) + "^{" + formatAsciiAtom(powExp) + "}\\)";
      }
      return match;
    });
  }).join("");
}

export function renderFormulaText(text) {
  return renderRichText(normalizeFormulaAscii(text));
}
