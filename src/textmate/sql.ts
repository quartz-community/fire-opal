// SQL's TextMate scopes, as VS Code's (and Shiki's) SQL grammar (`source.sql`) gives them. That
// grammar is a list of case-insensitive keyword and builtin-function regexes (multi-word ones such as
// `group by`, `left outer join`, `primary key`), types, strings and comments, so this scoper reads the
// code's text the same way: at each position the grammar's first rule that matches there.
import { Emitter, type Scoper } from "./emit";
import { SQL_FUNCTIONS, SQL_KEYWORD_PATTERNS, SQL_KEYWORDS } from "./words";

const KEYWORDS: ReadonlySet<string> = new Set(SQL_KEYWORDS.split(" "));
const KEYWORD_PATTERNS = new RegExp(SQL_KEYWORD_PATTERNS, "iy");
const FUNCTIONS = SQL_FUNCTIONS.map(([g, re]) => [g, new RegExp(re, "i")] as const);
const ANY_FUNCTION = new RegExp(SQL_FUNCTIONS.map(([, re]) => re).join("|"), "i");

const CREATE =
  /^(\s*)(create(?:\s+or\s+replace)?)(\s+)(aggregate|conversion|database|domain|function|group|(?:unique\s+)?index|language|operator class|operator|rule|schema|sequence|table|tablespace|trigger|type|user|view)(\s+)(["'`]?)(\w+)\6/iy;
const OBJECTS =
  "aggregate|conversion|database|domain|function|group|index|language|operator class|operator|rule|schema|sequence|table|tablespace|trigger|type|user|view";
const DROP = new RegExp(`^(\\s*)(drop)(\\s+)(${OBJECTS})`, "iy");
const DROP_TABLE = /(drop)(\s+)(table)(\s+)(\w+)(\s+cascade)?\b/iy;
const ALTER = new RegExp(
  `^(\\s*)(alter)(\\s+)(${OBJECTS.replace("rule", "proc(?:edure)?|rule")})(\\s+)`,
  "iy",
);
const COMMENT_ON =
  /^\s*(?:comment\s+on\s+(?:table|column|aggregate|constraint|database|domain|function|index|operator|rule|schema|sequence|trigger|type|view))\s+/iy;
const TYPES =
  /\b(?:(bigint|bigserial|bit|boolean|box|bytea|cidr|circle|date|double\sprecision|inet|int|integer|line|lseg|macaddr|money|oid|path|point|polygon|real|serial|smallint|sysdate|text)\b|\b(bit\svarying|character\s(?:varying)?|tinyint|var\schar|float|interval)\((\d+)\)|\b(char|number|varchar\d?)\b(?:\((\d+)\))?|\b(numeric|decimal)\b(?:\((\d+),(\d+)\))?|\b(times?)\b(?:\((\d+)\))?(\swith(?:out)?\stime\szone\b)?|\b(timestamp)(s|tz)?\b(?:\((\d+)\))?(\s(with(?:|out))\stime\szone\b)?)/iy;
/** The scopes of TYPES' groups. */
const TYPE_GROUPS = [
  "",
  "storage.type.sql",
  "storage.type.sql",
  "constant.numeric.sql",
  "storage.type.sql",
  "constant.numeric.sql",
  "storage.type.sql",
  "constant.numeric.sql",
  "constant.numeric.sql",
  "storage.type.sql",
  "constant.numeric.sql",
  "storage.type.sql",
  "storage.type.sql",
  "storage.type.sql",
  "constant.numeric.sql",
  "storage.type.sql",
];
const MODIFIER =
  /\b(?:(?:primary|foreign)\s+key|references|on\s+(?:delete|update)(?:\s+cascade)?|nocheck|check|constraint|collate|default)\b/iy;
const DML =
  /\b(?:select(?:\s+(?:all|distinct))?|insert\s+(?:ignore\s+)?into|update|delete|from|set|where|group\s+by|or|like|and|union(?:\s+all)?|having|order\s+by|limit|cross\s+join|join|straight_join|(?:inner|(?:left|right|full)(?:\s+outer)?)\s+join|natural(?:\s+(?:inner|(?:left|right|full)(?:\s+outer)?))?\s+join)\b/iy;
const DDL2 = /\b(?:on|off|(?:(?:is\s+)?not\s+)?null)\b/iy;
const LUW =
  /\b(?:begin(?:\s+work)?|start\s+transaction|commit(?:\s+work)?|rollback(?:\s+work)?)\b/iy;
const AUTH = /\b(?:grant(?:\swith\sgrant\soption)?|revoke)\b/iy;
const SIMPLE: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bvalues\b/iy, "keyword.other.DML.II.sql"],
  [LUW, "keyword.other.LUW.sql"],
  [AUTH, "keyword.other.authorization.sql"],
  [/\bin\b/iy, "keyword.other.data-integrity.sql"],
];
const GLOBALVARS =
  /@@\b(cursor_rows|connections|cpu_busy|datefirst|dbts|error|fetch_status|identity|idle|io_busy|langid|language|lock_timeout|max_connections|max_precision|nestlevel|options|packet_errors|pack_received|pack_sent|procid|remserver|rowcount|servername|servicename|spid|textsize|timeticks|total_errors|total_read|total_write|trancount|version)\b(\s*\()/iy;

const isWordChar = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) || c === 0x5f;

/** An open string, bracket or block comment, across lines. */
const enum C {
  Root,
  Single,
  Backtick,
  Double,
  Percent,
  Bracket,
  Comment,
}

export const sql: Scoper = (segs, out) => {
  let src = "";
  {
    const parts: string[] = new Array(segs.length);
    for (let k = 0; k < segs.length; k++) parts[k] = segs[k]!.text;
    src = parts.join("");
  }
  /** What is open, innermost last (block comments nest). */
  const stack: C[] = [];
  let lineNo = 0;
  /** The line where no `}` follows an interpolation's `#{`. */
  let noBraceLine = -1;
  /** Block comments open past the stack's limit. */
  let deeper = 0;
  let l = "";
  let pend = "";
  let pendMeta = "";
  const flush = () => {
    if (!pend) return;
    out.meta = pendMeta;
    out.emit(pend);
    pend = "";
  };
  const plain = (t: string, meta: string) => {
    if (pend && meta !== pendMeta) flush();
    pendMeta = meta;
    pend += t;
  };
  const emit = (t: string, meta: string, scope: string) => {
    if (!t) return;
    flush();
    out.meta = meta;
    out.emit(t, scope);
  };
  const sticky = (re: RegExp, col: number) => {
    re.lastIndex = col;
    return re.exec(l);
  };

  for (let start = 0; start < src.length;) {
    const nl = src.indexOf("\n", start);
    const end = nl < 0 ? src.length : nl + 1;
    l = src.slice(start, end);
    let col = 0;
    while (col < l.length) col = step(col);
    flush();
    start = end;
    lineNo++;
  }

  function metaOf(): string {
    let m = "";
    for (const c of stack) {
      const s =
        c === C.Comment
          ? "comment.block"
          : c === C.Bracket
            ? "text.bracketed"
            : c === C.Single
              ? "string.quoted.single.sql"
              : c === C.Backtick
                ? "string.quoted.other.backtick.sql"
                : c === C.Double
                  ? "string.quoted.double.sql"
                  : "string.other.quoted.brackets.sql";
      m = m ? m + " " + s : s;
    }
    return m;
  }

  function step(col: number): number {
    const top = stack[stack.length - 1];
    const ch = l[col]!;
    if (top !== undefined) {
      const m = metaOf();
      switch (top) {
        case C.Comment:
          if (l.startsWith("*/", col)) {
            emit("*/", m, "punctuation.definition.comment.sql");
            if (deeper > 0) deeper--;
            else stack.pop();
            return col + 2;
          }
          if (l.startsWith("/*", col)) {
            // nested comments: past a few, only counted (their scopes don't change the colours)
            if (stack.length < 8) stack.push(C.Comment);
            else deeper++;
            emit("/*", metaOf(), "punctuation.definition.comment.sql");
            return col + 2;
          }
          break;
        case C.Bracket:
          if (l.startsWith("]]", col) || ch === "[") {
            const t = ch === "[" ? "[" : "]]";
            emit(t, m, "constant.character.bracket.sql");
            return col + t.length;
          }
          if (ch === "]") {
            emit("]", m, "punctuation.definition.bracket.end.sql");
            stack.pop();
            return col + 1;
          }
          break;
        case C.Single:
        case C.Backtick: {
          const q = top === C.Single ? "'" : "`";
          if (ch === q) {
            emit(q, m, "punctuation.definition.string.end.sql");
            stack.pop();
            return col + 1;
          }
          if (ch === "\\" && col + 1 < l.length) {
            emit(l.slice(col, col + 2), m, "constant.character.escape.sql");
            return col + 2;
          }
          break;
        }
        case C.Double:
        case C.Percent: {
          const q = top === C.Double ? '"' : "}";
          if (ch === q) {
            emit(q, m, "punctuation.definition.string.end.sql");
            stack.pop();
            return col + 1;
          }
          const n = interpolation(col, m);
          if (n) return n;
          break;
        }
      }
      plain(ch, m);
      return col + 1;
    }
    return root(col);
  }

  /** `#{…}` in a string. */
  function interpolation(col: number, m: string): number {
    if (l[col] !== "#" || l[col + 1] !== "{") return 0;
    // no `}` after an earlier `#{` on this line: none after this one either (linear time)
    if (noBraceLine === lineNo) return 0;
    const close = l.indexOf("}", col + 2);
    if (close < 0) {
      noBraceLine = lineNo;
      return 0;
    }
    const s = m ? m + " string.interpolated.sql" : "string.interpolated.sql";
    emit("#{", s, "punctuation.definition.string.begin.sql");
    plain(l.slice(col + 2, close), s);
    emit("}", s, "punctuation.definition.string.end.sql");
    return close + 1;
  }

  function root(col: number): number {
    const ch = l[col]!;
    const c = l.charCodeAt(col);
    // rules anchored at the line's start (they take its indentation)
    if (col === 0 && (ch === " " || ch === "\t" || isWordChar(c))) {
      const n = lineStart();
      if (n) return n;
    }
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      plain(ch, "");
      return col + 1;
    }
    switch (ch) {
      case "@": {
        if (l[col - 1] !== "@") {
          const v = sticky(/@\b\w+\b/y, col);
          if (v) return (emit(v[0], "", "text.variable"), col + v[0].length);
          const g = l[col + 1] === "@" ? sticky(GLOBALVARS, col) : null;
          if (g) {
            plain("@@", "");
            emit(g[1]!, "", "support.function.globalvar.sql");
            plain(g[2]!, "");
            return col + g[0].length;
          }
        }
        break;
      }
      case "[":
        emit("[", "text.bracketed", "punctuation.definition.bracket.begin.sql");
        stack.push(C.Bracket);
        return col + 1;
      case "-":
        if (l[col + 1] === "-") return lineComment(col);
        break;
      case "#":
        // the grammar's `#` rule (a comment's start, with no end of its own) takes just the `#`
        plain("#", "");
        return col + 1;
      case "/":
        if (l[col + 1] === "*") {
          stack.push(C.Comment);
          emit("/*", "comment.block", "punctuation.definition.comment.sql");
          return col + 2;
        }
        break;
    }
    if (isWordChar(c)) return word(col);
    switch (ch) {
      case "*":
        return (emit("*", "", "keyword.operator.star.sql"), col + 1);
      case "!":
      case "<":
      case ">":
      case "=": {
        const op = sticky(/[!<>]?=|<>|[<>]/y, col);
        if (op) return (emit(op[0], "", "keyword.operator.comparison.sql"), col + op[0].length);
        break;
      }
      case "-":
      case "+":
      case "/":
        return (emit(ch, "", "keyword.operator.math.sql"), col + 1);
      case "|":
        if (l[col + 1] === "|")
          return (emit("||", "", "keyword.operator.concatenator.sql"), col + 2);
        break;
      case "'":
      case "`":
      case '"':
        return string(col);
      case "%":
        if (l[col + 1] === "{") {
          emit("%{", "string.other.quoted.brackets.sql", "punctuation.definition.string.begin.sql");
          stack.push(C.Percent);
          return col + 2;
        }
        if (l.startsWith("%r{", col)) {
          // a regex; its own rule: up to `}`
          const close = l.indexOf("}", col + 3);
          const e = close < 0 ? l.length : close + 1;
          const s = "string.regexp.modr.sql";
          emit("%r{", s, "punctuation.definition.string.begin.sql");
          plain(l.slice(col + 3, close < 0 ? l.length : close), s);
          if (close >= 0) emit("}", s, "punctuation.definition.string.end.sql");
          return e;
        }
        break;
      case "(":
        if (l[col + 1] === ")") {
          emit("(", "meta.block.sql", "punctuation.section.scope.begin.sql");
          emit(")", "meta.block.sql", "punctuation.section.scope.end.sql");
          return col + 2;
        }
        break;
    }
    plain(ch, "");
    return col + 1;
  }

  function lineComment(col: number): number {
    const body = l.endsWith("\n") ? l.slice(col + 2, -1) : l.slice(col + 2);
    emit("--", "comment.line.double-dash.sql", "punctuation.definition.comment.sql");
    emit(body, "comment.line.double-dash.sql", "");
    if (l.endsWith("\n")) emit("\n", "comment.line.double-dash.sql", "");
    return l.length;
  }

  /** `create …`, `drop …`, `alter …`, `comment on …` at a line's start. */
  function lineStart(): number {
    let m = sticky(CREATE, 0);
    if (m) {
      plain(m[1]!, "meta.create.sql");
      emit(m[2]!, "meta.create.sql", "keyword.other.create.sql");
      plain(m[3]!, "meta.create.sql");
      emit(m[4]!, "meta.create.sql", "keyword.other.sql");
      plain(m[5]! + m[6]!, "meta.create.sql");
      emit(m[7]!, "meta.create.sql", "entity.name.function.sql");
      plain(m[6]!, "meta.create.sql");
      return m[0].length;
    }
    m = sticky(DROP, 0);
    if (m) {
      plain(m[1]!, "meta.drop.sql");
      emit(m[2]!, "meta.drop.sql", "keyword.other.create.sql");
      plain(m[3]!, "meta.drop.sql");
      emit(m[4]!, "meta.drop.sql", "keyword.other.sql");
      return m[0].length;
    }
    if (/^\s*drop\s+table/i.test(l)) return 0;
    m = sticky(ALTER, 0);
    if (m) {
      plain(m[1]!, "meta.alter.sql");
      emit(m[2]!, "meta.alter.sql", "keyword.other.create.sql");
      plain(m[3]!, "meta.alter.sql");
      emit(m[4]!, "meta.alter.sql", "keyword.other.table.sql");
      plain(m[5]!, "meta.alter.sql");
      return m[0].length;
    }
    m = sticky(COMMENT_ON, 0);
    if (m) return (emit(m[0], "", "keyword.other.object-comments.sql"), m[0].length);
    return 0;
  }

  function word(col: number): number {
    let e = col + 1;
    while (e < l.length && isWordChar(l.charCodeAt(e))) e++;
    const w = l.slice(col, e);
    const before = l.charCodeAt(col - 1);
    // `\b` before the word: the rules below only match at a word's start
    if (col > 0 && isWordChar(before)) {
      plain(w, "");
      return e;
    }
    const lw = w.toLowerCase();
    if (lw === "drop") {
      const d = sticky(DROP_TABLE, col);
      if (d) {
        const meta = "meta.drop.sql";
        emit(d[1]!, meta, "keyword.other.create.sql");
        plain(d[2]!, meta);
        emit(d[3]!, meta, "keyword.other.table.sql");
        plain(d[4]!, meta);
        emit(d[5]!, meta, "entity.name.function.sql");
        if (d[6]) emit(d[6], meta, "keyword.other.cascade.sql");
        return col + d[0].length;
      }
    }
    // types
    const t = sticky(TYPES, col);
    if (t) {
      let k = col;
      // groups in order of their text: scope each, and the text between them
      for (let g = 1; g < TYPE_GROUPS.length; g++) {
        const part = t[g];
        if (part === undefined) continue;
        const at = l.indexOf(part, k);
        if (at > k) plain(l.slice(k, at), "");
        // `(with time zone)` groups 11 and 15 contain 16: skip nested ones
        if (at < k) continue;
        emit(part, "", TYPE_GROUPS[g]!);
        k = at + part.length;
      }
      if (k < col + t[0].length) plain(l.slice(k, col + t[0].length), "");
      return col + t[0].length;
    }
    for (const [re, scope] of [
      [MODIFIER, "storage.modifier.sql"],
      [/\b\d+\b/y, "constant.numeric.sql"],
      [DML, "keyword.other.DML.sql"],
      [DDL2, "keyword.other.DDL.create.II.sql"],
      ...SIMPLE,
      [/\bAS\b/iy, "keyword.other.alias.sql"],
      [/\b(?:DESC|ASC)\b/iy, "keyword.other.order.sql"],
    ] as const) {
      const m = sticky(re, col);
      if (m) {
        emit(m[0], "", scope);
        return col + m[0].length;
      }
    }
    // builtin functions, before `(`
    {
      const p = sticky(/\s*\(/y, e);
      if (p && ANY_FUNCTION.test(w)) {
        for (const [g, re] of FUNCTIONS)
          if (re.test(w)) {
            emit(w, "", "support.function." + g + ".sql");
            plain(p[0], "");
            return e + p[0].length;
          }
      }
    }
    // `db.table`
    if (l[e] === "." && isWordChar(l.charCodeAt(e + 1))) {
      let f = e + 1;
      while (f < l.length && isWordChar(l.charCodeAt(f))) f++;
      emit(w, "", "constant.other.database-name.sql");
      plain(".", "");
      emit(l.slice(e + 1, f), "", "constant.other.table-name.sql");
      return f;
    }
    // strings `N'…'`
    if (w === "N" && l[e] === "'") {
      const close = l.indexOf("'", e + 1);
      if (close >= 0) {
        const s = "string.quoted.single.sql";
        plain("N", s);
        emit("'", s, "punctuation.definition.string.begin.sql");
        plain(l.slice(e + 1, close), s);
        emit("'", s, "punctuation.definition.string.end.sql");
        return close + 1;
      }
    }
    if (KEYWORDS.has(lw)) return (emit(w, "", "keyword.other.sql"), e);
    const k = sticky(KEYWORD_PATTERNS, col);
    if (k) return (emit(k[0], "", "keyword.other.sql"), col + k[0].length);
    plain(w, "");
    return e;
  }

  /** A string at `col`: on one line if it closes there (no escapes), else across lines. */
  function string(col: number): number {
    const q = l[col]!;
    const kind =
      q === "'"
        ? "string.quoted.single.sql"
        : q === "`"
          ? "string.quoted.other.backtick.sql"
          : "string.quoted.double.sql";
    // the one-line form: `'[^']*'`, `` `[^\\`]*` ``, `"[^"#]*"`
    let close = l.indexOf(q, col + 1);
    if (close >= 0) {
      const body = l.slice(col + 1, close);
      if ((q === "`" && body.includes("\\")) || (q === '"' && body.includes("#"))) close = -1;
    }
    if (close >= 0) {
      emit(q, kind, "punctuation.definition.string.begin.sql");
      plain(l.slice(col + 1, close), kind);
      emit(q, kind, "punctuation.definition.string.end.sql");
      return close + 1;
    }
    emit(q, kind, "punctuation.definition.string.begin.sql");
    stack.push(q === "'" ? C.Single : q === "`" ? C.Backtick : C.Double);
    return col + 1;
  }
};

/** Scopes SQL embedded in another language's string: `text` with `meta` around every piece. */
export function embeddedSql(text: string, meta: string, out: Emitter): void {
  const saved = out.meta;
  const inner = new Emitter("");
  sql([{ kind: 0, text, type: "", cls: "", outer: "" }], inner);
  for (const t of inner.tokens) {
    out.meta = saved;
    const s = t.scopes.trim();
    out.emit(t.content, s ? meta + " " + s : meta);
  }
  out.meta = saved;
}
