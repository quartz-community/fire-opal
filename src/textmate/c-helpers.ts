// What the C and C++ grammars scope alike (with their own suffix, `.c` / `.cpp`): numbers,
// operators, strings' escapes and printf placeholders, doxygen tags in documentation comments.
import type { Emitter } from "./emit";

/** `\w`: a letter, digit or `_`. */
export function isWordCode(c: number): boolean {
  return (
    (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) || c === 0x5f
  );
}

/** Emits `text` with a scope per character (runs of the same scope merged). */
function emitRuns(text: string, scopes: string[], out: Emitter): void {
  let start = 0;
  for (let k = 1; k <= text.length; k++)
    if (k === text.length || scopes[k] !== scopes[start]) {
      out.emit(text.slice(start, k), scopes[start]);
      start = k;
    }
}

const SUFFIX_INT = "((?:(?:(?:(?:(?:[Uu]|[Uu]ll?)|[Uu]LL?)|ll?[Uu]?)|LL?[Uu]?)|[Ff])(?!\\w))?$";
const SEP = "(?:(?<=[0-9A-Fa-f])'(?=[0-9A-Fa-f]))";
/** The grammars' number patterns (each a whole number), with each group's scope. */
const NUMBERS: Array<[RegExp, Array<string | undefined>]> = [
  [
    new RegExp(
      `^(0[Xx])([0-9A-Fa-f](?:[0-9A-Fa-f]|${SEP})*)?((?<=[0-9A-Fa-f])\\.|\\.(?=[0-9A-Fa-f]))([0-9A-Fa-f](?:[0-9A-Fa-f]|${SEP})*)?((?<!')([Pp])(\\+?)(-?)([0-9](?:[0-9]|${SEP})*))?([FLfl](?!\\w))?$`,
      "d",
    ),
    [
      "keyword.other.unit.hexadecimal",
      "constant.numeric.hexadecimal",
      "constant.numeric.hexadecimal",
      "constant.numeric.hexadecimal",
      undefined,
      "keyword.other.unit.exponent.hexadecimal",
      "keyword.operator.plus.exponent.hexadecimal",
      "keyword.operator.minus.exponent.hexadecimal",
      "constant.numeric.exponent.hexadecimal",
      "keyword.other.unit.suffix.floating-point",
    ],
  ],
  [
    new RegExp(
      `^((?=[.0-9])(?!0[BXbx]))([0-9](?:[0-9]|${SEP})*)?((?<=[0-9])\\.|\\.(?=[0-9]))([0-9](?:[0-9]|${SEP})*)?((?<!')([Ee])(\\+?)(-?)([0-9](?:[0-9]|${SEP})*))?([FLfl](?!\\w))?$`,
      "d",
    ),
    [
      undefined,
      "constant.numeric.decimal",
      "constant.numeric.decimal.point",
      "constant.numeric.decimal",
      undefined,
      "keyword.other.unit.exponent.decimal",
      "keyword.operator.plus.exponent.decimal",
      "keyword.operator.minus.exponent.decimal",
      "constant.numeric.exponent.decimal",
      "keyword.other.unit.suffix.floating-point",
    ],
  ],
  [
    new RegExp(`^(0[Bb])([01](?:[01]|${SEP})*)${SUFFIX_INT}`, "d"),
    ["keyword.other.unit.binary", "constant.numeric.binary", "keyword.other.unit.suffix.integer"],
  ],
  [
    new RegExp(`^(0)((?:[0-7]|${SEP})+)${SUFFIX_INT}`, "d"),
    ["keyword.other.unit.octal", "constant.numeric.octal", "keyword.other.unit.suffix.integer"],
  ],
  [
    new RegExp(
      `^(0[Xx])([0-9A-Fa-f](?:[0-9A-Fa-f]|${SEP})*)((?<!')([Pp])(\\+?)(-?)([0-9](?:[0-9]|${SEP})*))?${SUFFIX_INT}`,
      "d",
    ),
    [
      "keyword.other.unit.hexadecimal",
      "constant.numeric.hexadecimal",
      undefined,
      "keyword.other.unit.exponent.hexadecimal",
      "keyword.operator.plus.exponent.hexadecimal",
      "keyword.operator.minus.exponent.hexadecimal",
      "constant.numeric.exponent.hexadecimal",
      "keyword.other.unit.suffix.integer",
    ],
  ],
  [
    new RegExp(
      `^((?=[.0-9])(?!0[BXbx]))([0-9](?:[0-9]|${SEP})*)((?<!')([Ee])(\\+?)(-?)([0-9](?:[0-9]|${SEP})*))?${SUFFIX_INT}`,
      "d",
    ),
    [
      undefined,
      "constant.numeric.decimal",
      undefined,
      "keyword.other.unit.exponent.decimal",
      "keyword.operator.plus.exponent.decimal",
      "keyword.operator.minus.exponent.decimal",
      "constant.numeric.exponent.decimal",
      "keyword.other.unit.suffix.integer",
    ],
  ],
];

/** A number literal, scoped as the C / C++ grammar does (`sfx`: `.c` or `.cpp`). */
export function cNumber(
  text: string,
  out: Emitter,
  sfx: string,
  rename?: Readonly<Record<string, string>>,
): void {
  if (text.length > 200) return out.emit(text);
  for (const [re, names] of NUMBERS) {
    const m = re.exec(text);
    if (!m) continue;
    const scopes: string[] = new Array<string>(text.length).fill("");
    const idx = m.indices!;
    for (let g = 1; g < idx.length; g++) {
      const r = idx[g];
      const name = names[g - 1];
      if (!r || !name) continue;
      for (let k = r[0]; k < r[1]; k++)
        scopes[k] =
          text[k] === "'" && name.startsWith("constant.numeric")
            ? "punctuation.separator.constant.numeric"
            : rename && Object.hasOwn(rename, name)
              ? rename[name]!
              : name + sfx;
    }
    return emitRuns(text, scopes, out);
  }
  out.emit(text);
}

/** The grammars' operators, in order: the first that matches at a position wins. */
const OPERATORS: Array<[RegExp, string]> = [
  [/--/y, "keyword.operator.decrement"],
  [/\+\+/y, "keyword.operator.increment"],
  [/(?:[-%*+]|(?<!\()\/)=/y, "keyword.operator.assignment.compound"],
  [/(?:[&^]|<<|>>|\|)=/y, "keyword.operator.assignment.compound.bitwise"],
  [/<<|>>/y, "keyword.operator.bitwise.shift"],
  [/!=|<=|>=|==|[<>]/y, "keyword.operator.comparison"],
  [/&&|!|\|\|/y, "keyword.operator.logical"],
  [/[&^|~]/y, "keyword.operator"],
  [/=/y, "keyword.operator.assignment"],
  [/[-%*+/]/y, "keyword.operator"],
  [/\?/y, "keyword.operator.ternary"],
];

/** C++'s operators, in its grammar's order (shifts before comparisons, `&=` is `&` and `=`). */
export const CPP_OPERATORS: Array<[RegExp, string]> = [
  [/--/y, "keyword.operator.decrement"],
  [/\+\+/y, "keyword.operator.increment"],
  [/<<|>>/y, "keyword.operator.bitwise.shift"],
  [/!=|<=|>=|==|[<>]/y, "keyword.operator.comparison"],
  [/&&|!|\|\|/y, "keyword.operator.logical"],
  [/[&^|~]/y, "keyword.operator.bitwise"],
  [/(?:[-%*+]|(?<!\()\/)=/y, "keyword.operator.assignment.compound"],
  [/=/y, "keyword.operator.assignment"],
  [/[-%*+/]/y, "keyword.operator.arithmetic"],
  [/\?/y, "keyword.operator.ternary"],
];

/** An operator token's text, split the way the grammar matches it. */
export function cOperator(
  text: string,
  out: Emitter,
  sfx: string,
  operators: Array<[RegExp, string]> = OPERATORS,
): void {
  let p = 0;
  while (p < text.length) {
    let done = false;
    for (const [re, name] of operators) {
      re.lastIndex = p;
      const m = re.exec(text);
      if (m) {
        out.emit(m[0], name + sfx);
        p += m[0].length;
        done = true;
        break;
      }
    }
    if (!done) out.emit(text[p++]!);
  }
}

const ESCAPE =
  /\\(?:["'?\\abefnprtv]|[0-3][0-7]{0,2}|[4-7]\d?|x[0-9A-Fa-f]{0,2}|u[0-9A-Fa-f]{0,4}|U[0-9A-Fa-f]{0,8})/y;
const PLACEHOLDER =
  /%(\d+\$)?[- #'+0]*[,:;_]?((-?\d+)|\*(-?\d+\$)?)?(\.((-?\d+)|\*(-?\d+\$)?)?)?(hh?|ll|[Ljlqtz]|vh|vl?|hv|hl)?[%AC-GOSUXac-ginopsux]/y;

/**
 * A string or character literal (`kind`: `string.quoted.double.c`, …): its quotes, escapes and
 * (in double-quoted strings) printf placeholders. `code` and `end` (the literal's end in it) are
 * for the grammar's lookahead past a lone `%` (`"%" PRIu64` isn't an error).
 */
export function cString(
  text: string,
  kind: string,
  out: Emitter,
  code: string,
  end: number,
  escapeRe: RegExp = ESCAPE,
): void {
  const sfx = kind.slice(kind.lastIndexOf("."));
  const q = text[0]!;
  out.emit(q, kind + " punctuation.definition.string.begin" + sfx);
  const bodyEnd = text.length > 1 && text[text.length - 1] === q ? text.length - 1 : text.length;
  const body = text.slice(1, bodyEnd);
  const placeholders = q === '"';
  let start = 0;
  for (let k = 0; k < body.length; k++) {
    const ch = body.charCodeAt(k);
    let len = 0;
    let scope = "";
    if (ch === 0x5c) {
      if (body[k + 1] === "\n") {
        len = 1;
        scope = "constant.character.escape.line-continuation" + sfx;
      } else {
        escapeRe.lastIndex = k;
        const m = escapeRe.exec(body);
        if (m) {
          len = m[0].length;
          scope = "constant.character.escape" + sfx;
        } else if (k + 1 < body.length) {
          len = 2;
          scope = "invalid.illegal.unknown-escape" + sfx;
        }
      }
    } else if (ch === 0x25 && placeholders) {
      PLACEHOLDER.lastIndex = k;
      const m = PLACEHOLDER.exec(body);
      if (m) {
        len = m[0].length;
        scope = "constant.other.placeholder" + sfx;
      } else if (!(k === body.length - 1 && /^\s*(?:PRI|SCN)/.test(code.slice(end, end + 40)))) {
        len = 1;
        scope = "invalid.illegal.placeholder" + sfx;
      }
    }
    if (len > 0) {
      out.emit(body.slice(start, k), kind);
      out.emit(body.slice(k, k + len), kind + " " + scope);
      k += len - 1;
      start = k + 1;
    }
  }
  out.emit(body.slice(start), kind);
  if (bodyEnd < text.length) out.emit(q, kind + " punctuation.definition.string.end" + sfx);
}

const DOXYGEN_TAGS = new Set(
  (
    "callergraph callgraph else endif f$ f[ f] hidecallergraph hidecallgraph hiderefby hiderefs hideinitializer htmlinclude n nosubgrouping private privatesection protected protectedsection public publicsection pure showinitializer showrefby showrefs tableofcontents " +
    "a anchor b c cite copybrief copydetail copydoc def dir dontinclude e em emoji enum example extends file idlexcept implements include includedoc includelineno latexinclude link memberof namespace p package ref refitem related relates relatedalso relatesalso verbinclude " +
    "addindex addtogroup category class defgroup diafile dotfile elseif fn headerfile if ifnot image ingroup interface line mainpage mscfile name overload page property protocol section skip skipline snippet snippetdoc snippetlineno struct subpage subsection subsubsection typedef union until vhdlflow weakgroup " +
    "arg attention author authors brief bug copyright date deprecated details exception invariant li note par paragraph param post pre remark remarks result return returns retval sa see short since test throw todo tparam version warning xrefitem " +
    "code cond docbookonly dot htmlonly internal latexonly link manonly msc parblock rtfonly secreflist uml verbatim xmlonly endcode endcond enddocbookonly enddot endhtmlonly endinternal endlatexonly endlink endmanonly endmsc endparblock endrtfonly endsecreflist enduml endverbatim endxmlonly"
  ).split(" "),
);

/** A documentation comment's text (after its opening): doxygen's `@tag`s / `\tag`s, gtk-doc's `NAME:`. */
export function cDoc(body: string, kind: string, out: Emitter, sfx: string): void {
  const tag = "storage.type.class.doxygen" + sfx;
  let start = 0;
  const flush = (k: number) => {
    if (k > start) out.emit(body.slice(start, k), kind);
  };
  for (let k = 0; k < body.length; k++) {
    const ch = body.charCodeAt(k);
    if (ch === 0x40 || ch === 0x5c) {
      // `[@\\]tag` after `[!*/\s]` (or the comment's start, which follows `*`, `/` or `!`)
      const before = k === 0 ? 0x2a : body.charCodeAt(k - 1);
      if (!(before === 0x21 || before === 0x2a || before === 0x2f || before <= 0x20)) continue;
      let e = k + 1;
      while (e < body.length && isWordCode(body.charCodeAt(e))) e++;
      const name = body.slice(k + 1, e);
      if (ch === 0x40 && e < body.length && body[e] === ":" && /^[_a-z]+$/.test(name)) {
        flush(k);
        out.emit(body.slice(k, e + 1), kind + " storage.type.class.gtkdoc");
        start = e + 1;
        k = e;
        continue;
      }
      if (!DOXYGEN_TAGS.has(name)) continue;
      flush(k);
      out.emit(body.slice(k, e), kind + " " + tag);
      start = e;
      // `@param name`, `@a word`, `@b word`, `@c word`
      const m =
        name === "param"
          ? /^(?:\s*\[((?:,?\s*(?:in|out)\s*)+)\])?\s+\b(\w+)\b/.exec(body.slice(e, e + 200))
          : null;
      const w =
        !m && /^(?:a|em?|b|c|p)$/.test(name) ? /^\s+(\S+)/.exec(body.slice(e, e + 200)) : null;
      if (m) {
        const arg = m[2]!;
        const at = e + m[0].length - arg.length;
        // `[in,out]`: directions
        const head = body.slice(e, at);
        let h = 0;
        for (const d of m[1] === undefined ? [] : head.matchAll(/in|out/g)) {
          out.emit(head.slice(h, d.index), kind);
          out.emit(d[0], kind + " keyword.other.parameter.direction." + d[0] + sfx);
          h = d.index + d[0].length;
        }
        out.emit(head.slice(h), kind);
        out.emit(arg, kind + " variable.parameter" + sfx);
        start = at + arg.length;
        k = start - 1;
      } else if (w) {
        const arg = w[1]!;
        const at = e + w[0].length - arg.length;
        out.emit(body.slice(e, at), kind);
        out.emit(
          arg,
          kind +
            (name === "b"
              ? " markup.bold.doxygen" + sfx
              : name === "c" || name === "p"
                ? " markup.inline.raw.string" + sfx
                : " markup.italic.doxygen" + sfx),
        );
        start = at + arg.length;
        k = start - 1;
      } else k = e - 1;
    } else if (ch >= 0x41 && ch <= 0x5a && (k === 0 || !isWordCode(body.charCodeAt(k - 1)))) {
      // gtk-doc: `\b[A-Z]+:`
      let e = k + 1;
      while (e < body.length && body.charCodeAt(e) >= 0x41 && body.charCodeAt(e) <= 0x5a) e++;
      if (body[e] === ":") {
        flush(k);
        out.emit(body.slice(k, e + 1), kind + " storage.type.class.gtkdoc");
        start = e + 1;
      }
      k = e - 1;
    }
  }
  flush(body.length);
}
