// Ruby's TextMate scopes, as VS Code's (and Shiki's) Ruby grammar (`source.ruby`) gives them.
// That grammar is a flat list of line regexes (keywords, `name(` calls, `.name` calls, assignments
// at a line's start, symbols, hash keys, `%` literals, heredocs, …), so this scoper reads the code's
// text line by line the same way: at each position the grammar's first rule that matches there,
// with a stack for what spans lines or nests (strings, regexes, heredocs, `#{…}`, calls' parens,
// `def` parameters, block parameters).
import type { Scoper } from "./emit";

const enum C {
  Root,
  /** A string-like literal: `end` closes it, `inner` says what it contains. */
  Str,
  /** `#{ … }` in a string: code, with `{ … }` nesting. */
  Embedded,
  /** `name(` … `)`: code. */
  Call,
  /** `def name(` … `)` */
  DefParams,
  /** `def name a, b` up to the line's end */
  DefBare,
  /** `->(` … `)` */
  Lambda,
  /** `{ |a, b|`: block parameters. */
  Block,
  /** `require …` up to the line's end. */
  Require,
  /** A heredoc's lines, up to its end line. */
  Heredoc,
  /** `=begin` … `=end` */
  BlockComment,
  /** After `__END__`: the rest is text. */
  End,
  /** A nested `( … )` / `{ … }` / `[ … ]` of method parameters (with its own scopes). */
  ParamGroup,
  /** `ENV[` … `]` */
  Env,
}

/** What a string-like literal contains. */
const enum In {
  /** Nothing special but its escape (`\'`, `\\`). */
  Single,
  /** Interpolation (`#{…}`, `#@x`) and escapes. */
  Interpolated,
  /** A regex: interpolation, escapes, classes, groups, repetitions. */
  Regex,
  /** `%w[…]`-like: escapes of the delimiter, and nested brackets. */
  Words,
  /** `%i(…)`-like with `\.` only. */
  Raw,
}

interface Ctx {
  kind: C;
  /** Meta scopes inside (the stack after the root, without the content's own scope). */
  meta: string;
  /** The scope of the content (contentName), "" for none. */
  content: string;
  /** Str: the closing delimiter (a character or a regex). */
  close: string;
  /** Str: the scope of the closing delimiter. */
  closeScope: string;
  /** Str: the opening delimiter for nesting ("" for none); depth of nesting. */
  open: string;
  depth: number;
  inner: In;
  /** Str: whether the close may be followed by regex flags. */
  flags: boolean;
  /** Heredoc: its end regex. */
  endRe?: RegExp;
  /** DefParams / Lambda / DefBare: at a parameter's start. */
  paramStart: boolean;
  /** Block: inside a parameter region (after its name). */
  inParam: boolean;
}

const KEYWORDS =
  /\b(BEGIN|begin|case|class|else|elsif|END|end|ensure|for|if|in|module|rescue|then|unless|until|when|while)\b(?![!?])/y;
const PSEUDO =
  /\b(alias|alias_method|break|next|redo|retry|return|super|undef|yield)\b(?![!?])|\bdefined\?|\b(block_given|iterator)\?/y;
const SPECIAL =
  /\b(initialize|new|loop|include|extend|prepend|raise|fail|attr_reader|attr_writer|attr_accessor|attr|catch|throw|private|private_class_method|module_function|public|public_class_method|protected|refine|using)\b(?![!?])/y;
const KERNEL =
  /\b(?:(abort|at_exit|autoload|binding|callcc|caller|caller_locations|chomp|chop|eval|exec|exit|fork|format|gets|global_variables|gsub|lambda|load|local_variables|open|p|printf??|proc|putc|puts|rand|readlines??|select|set_trace_func|sleep|spawn|sprintf|srand|sub|syscall|system|test|trace_var|trap|untrace_var|warn)\b(?![!?])|autoload\?|exit!)/y;
const NAME_PART = "(?:[A-Za-z_]\\w*(?:\\.|::))?";
const DEF_NAME = `(?:${NAME_PART}(?:[A-Za-z_]\\w*(?:[!?]|=(?!>))?|===?|!=|>[=>]?|<=>|<[<=]?|[%&/\`|]|\\*\\*?|=?~|[-+]@?|\\[\\]=?))`;
const DEF_PARENS = new RegExp(`(def)(\\s+)(${DEF_NAME})(\\s*)(\\()`, "y");
const DEF_BARE = new RegExp(`(def)(\\s+)(${DEF_NAME})([\\t ])(?=[\\t ]*[^#;\\s])`, "y");
const DEF_NONE = new RegExp(`(def)\\b(?:(\\s+)(${DEF_NAME}))?`, "y");
const NUMBER =
  /\b(?:\d(?:_?\d)*(?:\.(?![^\s\d])(?:_?\d)*)?(?:[Ee][-+]?\d(?:_?\d)*)?|0(?:[Xx][0-9A-Fa-f](?:_?[0-9A-Fa-f])*|[Oo]?[0-7](?:_?[0-7])*|[Bb][01](?:_?[01])*|[Dd]\d(?:_?\d)*))\b/y;
const SYMBOL =
  /(?<!:)(:)([$A-Za-z_]\w*(?:[!?]|=(?![=>]))?|===?|<=>|>[=>]?|<[<=]?|[%&/`|]|\*\*?|=?~|[-+]@?|\[\]=?|@@?[A-Za-z_]\w*)/y;
const CHAR_LITERAL =
  /(?<!\w)\?(?:\\(?:x[0-9A-Fa-f]{1,2}(?![0-9A-Fa-f])\b|0[0-7]{0,2}(?![0-7])\b|[^0CMx])|(?:\\[CM]-)+\w|[^\\\s])/y;
const REGEX_START =
  /(?<![)\w])\/(?![*+?])(?![ \t]*$)(?=(?=((?:\\\/|[^/\n])*))\1\/[eimnosux]*[ \t]*(?:[\]#),.:?}]|\|\||&&|<=>|=>|==|=~|!~|!=|;|$|if|else|elsif|then|do|end|unless|while|until|or|and))/my;
const HEREDOC = /((?:<<[-~]?(["'`]?)([A-Za-z_]\w*)\2,\s?)*<<[-~]?(["'`]?)([A-Za-z_]\w*)\4)(.*)/y;
const HEREDOC_ASSIGN = /=\s*<<(["'`]?)([A-Za-z_]\w*)\1/y;
const EMBEDDED_LANG =
  /^(?:[_\w]+_|)(?:HTML|HAML|XML|SQL|G(?:RAPHQL|QL)|CSS|CPP|C|J(?:S|AVASCRIPT)|JQUERY|SH(?:|ELL)|LUA|RUBY|YA?ML|SLIM)$/;
const ESCAPE = /\\(?:[0-7]{1,3}|x[A-Fa-f\d]{1,2}|.)/y;

export const ruby: Scoper = (segs, out) => {
  let src = "";
  {
    const parts: string[] = new Array(segs.length);
    for (let k = 0; k < segs.length; k++) parts[k] = segs[k]!.text;
    src = parts.join("");
  }
  const stack: Ctx[] = [ctx(C.Root, "", "")];
  /** Heredocs opened on this line (their bodies start on the next one). */
  let pendingHeredoc: Ctx | undefined;
  let lineStart = 0;
  let line = "";
  // pieces of plain text are gathered, then emitted with the meta scopes they were seen in
  let plainFrom = -1;
  let plainMeta = "";
  let plainText = "";

  while (lineStart < src.length) {
    const nl = src.indexOf("\n", lineStart);
    const lineEnd = nl < 0 ? src.length : nl + 1;
    line = src.slice(lineStart, lineEnd);
    lexLine(line, stack, 0);
    flush();
    if (pendingHeredoc) {
      stack.push(pendingHeredoc);
      pendingHeredoc = undefined;
    }
    lineStart = lineEnd;
  }

  function ctx(kind: C, meta: string, content: string): Ctx {
    return {
      kind,
      meta,
      content,
      close: "",
      closeScope: "",
      open: "",
      depth: 0,
      inner: In.Single,
      flags: false,
      paramStart: false,
      inParam: false,
    };
  }

  function flush(): void {
    if (plainFrom < 0) return;
    out.meta = plainMeta;
    out.emit(plainText);
    plainFrom = -1;
    plainText = "";
  }
  function plain(text: string, meta: string): void {
    if (plainFrom >= 0 && meta !== plainMeta) flush();
    if (plainFrom < 0) {
      plainFrom = 0;
      plainMeta = meta;
    }
    plainText += text;
  }
  function emit(text: string, meta: string, scope: string): void {
    if (!text) return;
    flush();
    out.meta = meta;
    out.emit(text, scope);
  }

  /** Lexes one line (with its `\n`) from `col`, with the context stack `st`. */
  function lexLine(l: string, st: Ctx[], col: number): void {
    const first = col === 0;
    // a heredoc's or a block comment's lines
    while (col < l.length) {
      const c = st[st.length - 1]!;
      const m = metaOf(c);
      if (c.kind === C.End) {
        plain(l.slice(col), m);
        return;
      }
      if (c.kind === C.BlockComment) {
        if (col === 0 && l.startsWith("=end")) {
          emit("=end", m, "punctuation.definition.comment.ruby");
          st.pop();
          col = 4;
          continue;
        }
        emit(l.slice(col), m, "");
        return;
      }
      if (c.kind === C.Heredoc && col === 0 && first) {
        const e = c.endRe!.exec(l.endsWith("\n") ? l.slice(0, -1) : l);
        if (e) {
          emit(e[0], c.meta, "string.definition.end.ruby");
          st.pop();
          col = e[0].length;
          continue;
        }
      }
      col = stepIn(l, st, col);
    }
  }

  /** The meta scopes of a context's content. */
  function metaOf(c: Ctx): string {
    return c.content ? cat(c.meta, c.content) : c.meta;
  }

  /** One step in the innermost context: returns the next column. */
  function stepIn(l: string, st: Ctx[], col: number): number {
    const c = st[st.length - 1]!;
    const m = metaOf(c);
    const ch = l[col]!;
    switch (c.kind) {
      case C.Str:
        return strStep(l, st, c, col);
      case C.Heredoc: {
        // interpolation and escapes (single-quoted heredocs too: the grammar doesn't tell)
        const n = interpolation(l, st, col, m) || escape(l, col, m);
        if (n) return col + n;
        if (col === 0) {
          // a nested heredoc's start at a line's start
          const h = /^<<[-~]?[A-Za-z_]\w*/.exec(l);
          if (h) {
            // the grammar scopes the rest of that line as code
            const sub = [ctx(C.Root, m, "")];
            lexLine(l.slice(0, l.length), sub, 0);
            return l.length;
          }
        }
        plain(ch, m);
        return col + 1;
      }
      case C.Embedded: {
        if (ch === "}") {
          if (c.depth > 0) {
            c.depth--;
            emit(ch, m, "punctuation.section.scope.ruby");
            return col + 1;
          }
          st.pop();
          emit(ch, c.meta, "punctuation.section.embedded.end.ruby");
          return col + 1;
        }
        if (ch === "{") {
          c.depth++;
          emit(ch, m, "punctuation.section.scope.ruby");
          return col + 1;
        }
        return root(l, st, col, m);
      }
      case C.Call:
        if (ch === ")") {
          st.pop();
          emit(ch, c.meta, "punctuation.section.function.ruby");
          return col + 1;
        }
        return root(l, st, col, m);
      case C.Env:
        if (ch === "]") {
          st.pop();
          emit(ch, c.meta, "");
          return col + 1;
        }
        return root(l, st, col, m);
      case C.Require:
        if (ch === "\n" || ch === "#" || ch === "}") {
          st.pop();
          return col;
        }
        return root(l, st, col, m);
      case C.DefParams:
      case C.Lambda:
        if (ch === ")") {
          st.pop();
          emit(ch, c.meta, c.kind === C.DefParams ? "punctuation.definition.parameters.ruby" : "");
          return col + 1;
        }
        return params(l, st, c, col, m);
      case C.DefBare: {
        if (
          ch === ";" ||
          (/[\]!"')?`}\w]/.test(l[col - 1] ?? "") && restIsBlankOrComment(l, col))
        ) {
          st.pop();
          return col;
        }
        if (ch === "\n") {
          // the parameter region ends with the line; the definition goes on (the grammar's end
          // wants a name or a closing bracket before the line's end)
          c.paramStart = true;
          plain(ch, m);
          return col + 1;
        }
        return params(l, st, c, col, m);
      }
      case C.ParamGroup: {
        const close = c.close;
        if (ch === close) {
          st.pop();
          emit(ch, c.meta, c.closeScope);
          return col + 1;
        }
        const n = paramGroup(l, st, col, m);
        if (n) return n;
        return root(l, st, col, m);
      }
      case C.Block: {
        if (ch === "|" && l[col - 1] !== "|" && l[col + 1] !== "|") {
          st.pop();
          emit(ch, c.meta, "punctuation.separator.variable.ruby");
          return col + 1;
        }
        if (ch === ",") {
          emit(ch, c.meta, "punctuation.separator.variable.ruby");
          c.inParam = false;
          return col + 1;
        }
        if (!c.inParam && !/[(,|\s]/.test(ch)) {
          c.inParam = true;
          const p = /((?:&|\*\*?)?)([A-Za-z_]\w*)/y;
          p.lastIndex = col;
          const pm = p.exec(l);
          if (pm) {
            emit(pm[1]!, c.meta, "storage.type.variable.ruby");
            emit(pm[2]!, c.meta, "variable.other.block.ruby");
            return col + pm[0].length;
          }
        }
        if (c.inParam && ch === "|") {
          // `|a|`'s end inside the parameter region: the region ends first
          c.inParam = false;
        }
        plain(ch, m);
        return col + 1;
      }
      default:
        return root(l, st, col, m);
    }
  }

  /** In method parameters: a parameter's name (`&b`, `*a`, `**o`, `key:`) at its start. */
  function params(l: string, st: Ctx[], c: Ctx, col: number, m: string): number {
    const ch = l[col]!;
    if (ch === ",") {
      c.paramStart = true;
      emit(ch, m, "punctuation.separator.object.ruby");
      return col + 1;
    }
    if (c.paramStart && /[&*A-Za-z_]/.test(ch)) {
      c.paramStart = false;
      const p = /(&|\*\*?)?(?:([A-Za-z_]\w*[!?]?)(:)|([A-Za-z_]\w*))/y;
      p.lastIndex = col;
      const pm = p.exec(l);
      if (pm) {
        emit(pm[1] ?? "", m, "storage.type.variable.ruby");
        if (pm[2]) {
          emit(pm[2], m, "constant.other.symbol.hashkey.parameter.function.ruby");
          emit(
            pm[3]!,
            m,
            "constant.other.symbol.hashkey.parameter.function.ruby punctuation.definition.constant.ruby",
          );
        } else emit(pm[4]!, m, "variable.parameter.function.ruby");
        return col + pm[0].length;
      }
    }
    const n = paramGroup(l, st, col, m);
    if (n) return n;
    return root(l, st, col, m);
  }

  /** `(`, `{`, `[` in method parameters: their own scopes, nesting. */
  function paramGroup(l: string, st: Ctx[], col: number, m: string): number {
    const ch = l[col]!;
    const kind =
      ch === "("
        ? ["punctuation.section.function.begin.ruby", ")", "punctuation.section.function.end.ruby"]
        : ch === "{"
          ? ["punctuation.section.scope.begin.ruby", "}", "punctuation.section.scope.end.ruby"]
          : ch === "["
            ? ["punctuation.section.array.begin.ruby", "]", "punctuation.section.array.end.ruby"]
            : undefined;
    if (!kind) return 0;
    emit(ch, m, kind[0]!);
    const g = ctx(C.ParamGroup, m, "");
    g.close = kind[1]!;
    g.closeScope = kind[2]!;
    st.push(g);
    return col + 1;
  }

  /** `#{`, `#@x`, `#@@x`, `#$x` at `col`: returns the length taken (0 if none). */
  function interpolation(l: string, st: Ctx[], col: number, m: string): number {
    if (l[col] !== "#") return 0;
    const n = l[col + 1];
    if (n === "{") {
      const meta = cat(m, "meta.embedded.line.ruby");
      emit("#{", meta, "punctuation.section.embedded.begin.ruby");
      st.push(ctx(C.Embedded, meta, "source.ruby"));
      return 2;
    }
    const v = /#(@@?|\$)([A-Za-z_]\w*)/y;
    v.lastIndex = col;
    const vm = v.exec(l);
    if (vm) {
      const kind = vm[1] === "@" ? "instance" : vm[1] === "@@" ? "class" : "global";
      const s = "variable.other.readwrite." + kind + ".ruby";
      emit("#" + vm[1], m, s + " punctuation.definition.variable.ruby");
      emit(vm[2]!, m, s);
      return vm[0].length;
    }
    return 0;
  }

  function escape(l: string, col: number, m: string): number {
    if (l[col] !== "\\") return 0;
    ESCAPE.lastIndex = col;
    const e = ESCAPE.exec(l);
    if (!e) return 0;
    emit(e[0], m, "constant.character.escape.ruby");
    return e[0].length;
  }

  /** One step in a string-like literal. */
  function strStep(l: string, st: Ctx[], c: Ctx, col: number): number {
    const m = metaOf(c);
    const ch = l[col]!;
    // the end (or a nested bracket's end), the content's rules, then a nested bracket's start
    if (ch === c.close) {
      if (c.depth > 0) {
        c.depth--;
        emit(ch, m, c.inner === In.Raw ? "" : "punctuation.section.scope.ruby");
        return col + 1;
      }
      let e = col + 1;
      if (c.flags) while (e < l.length && "eimnosux".includes(l[e]!)) e++;
      st.pop();
      emit(l.slice(col, e), c.meta + (c.meta && c.closeScope ? " " : "") + c.closeScope, "");
      return e;
    }
    switch (c.inner) {
      case In.Single: {
        if (ch === "\\" && (l[col + 1] === c.close || l[col + 1] === "\\")) {
          emit(l.slice(col, col + 2), m, "constant.character.escape.ruby");
          return col + 2;
        }
        break;
      }
      case In.Words: {
        if (ch === "\\" && (l[col + 1] === c.close || l[col + 1] === "\\")) {
          emit(l.slice(col, col + 2), m, "constant.character.escape.ruby");
          return col + 2;
        }
        break;
      }
      case In.Raw:
        if (ch === "\\" && col + 1 < l.length) {
          plain(l.slice(col, col + 2), m);
          return col + 2;
        }
        break;
      case In.Interpolated: {
        const n = interpolation(l, st, col, m) || escape(l, col, m);
        if (n) return col + n;
        break;
      }
      case In.Regex: {
        const n = regexStep(l, st, c, col, m);
        if (n) return n;
        break;
      }
    }
    if (c.open && ch === c.open) {
      c.depth++;
      emit(ch, m, c.inner === In.Raw ? "" : "punctuation.section.scope.ruby");
      return col + 1;
    }
    plain(ch, m);
    return col + 1;
  }

  /** In a regex: interpolation, escapes, `{m,n}`, `[…]`, `(?#…)`, `( … )`. */
  function regexStep(l: string, st: Ctx[], c: Ctx, col: number, m: string): number {
    const n = interpolation(l, st, col, m) || escape(l, col, m);
    if (n) return col + n;
    const ch = l[col]!;
    if (ch === "{") {
      const r = /\{(\d+(?:,\d+)?)\}/y;
      r.lastIndex = col;
      const rm = r.exec(l);
      if (rm) {
        const s = "string.regexp.arbitrary-repetition.ruby";
        emit("{", m, s + " punctuation.definition.arbitrary-repetition.ruby");
        emit(rm[1]!, m, s);
        emit("}", m, s + " punctuation.definition.arbitrary-repetition.ruby");
        return col + rm[0].length;
      }
    }
    if (ch === "[") {
      let e = col + 1;
      if (l[e] === "]") e++;
      else if (l[e] === "^" && l[e + 1] === "]") e += 2;
      const cls = "string.regexp.character-class.ruby";
      emit(l.slice(col, e), m, cls + " punctuation.definition.character-class.ruby");
      // the class: escapes, up to `]`
      while (e < l.length && l[e] !== "]") {
        if (l[e] === "\\") {
          ESCAPE.lastIndex = e;
          const x = ESCAPE.exec(l);
          if (x) {
            emit(x[0], m, cls + " constant.character.escape.ruby");
            e += x[0].length;
            continue;
          }
        }
        emit(l[e]!, m, cls);
        e++;
      }
      if (e < l.length) {
        emit("]", m, cls + " punctuation.definition.character-class.ruby");
        e++;
      }
      return e;
    }
    if (ch === "(") {
      if (l.startsWith("(?#", col)) {
        const close = l.indexOf(")", col);
        const e = close < 0 ? l.length : close + 1;
        const s = "comment.line.number-sign.ruby";
        emit("(?#", m, s + " punctuation.definition.comment.begin.ruby");
        emit(l.slice(col + 3, close < 0 ? l.length : close), m, s);
        if (close >= 0) emit(")", m, s + " punctuation.definition.comment.end.ruby");
        return e;
      }
      emit(ch, m, "string.regexp.group.ruby punctuation.definition.group.ruby");
      const g = ctx(C.Str, m, "string.regexp.group.ruby");
      g.close = ")";
      g.closeScope = "string.regexp.group.ruby punctuation.definition.group.ruby";
      g.inner = In.Regex;
      st.push(g);
      return col + 1;
    }
    if (
      ch === "#" &&
      (col === 0 || /\s/.test(l[col - 1]!)) &&
      ((REGEX_COMMENT.lastIndex = col), REGEX_COMMENT.test(l))
    ) {
      const s = "comment.line.number-sign.ruby";
      emit("#", m, s + " punctuation.definition.comment.ruby");
      const rest = l.slice(col + 1);
      const body = rest.endsWith("\n") ? rest.slice(0, -1) : rest;
      emit(body, m, s);
      if (rest.endsWith("\n")) emit("\n", m, s + " punctuation.definition.comment.ruby");
      return l.length;
    }
    return 0;
  }

  /** Opens a string-like literal. */
  function openStr(
    st: Ctx[],
    m: string,
    name: string,
    begin: string,
    beginScope: string,
    close: string,
    closeScope: string,
    inner: In,
    open = "",
    flags = false,
  ): void {
    const meta = cat(m, name);
    emit(begin, meta, beginScope);
    const c = ctx(C.Str, meta, "");
    c.close = close;
    c.closeScope = closeScope;
    c.inner = inner;
    c.open = open;
    c.flags = flags;
    st.push(c);
  }

  /** The grammar's root rules at `col` (their first match there): returns the next column. */
  function root(l: string, st: Ctx[], col: number, m: string): number {
    const ch = l[col]!;
    const code = l.charCodeAt(col);
    // whitespace: nothing (but it may start the rules anchored at a line's start)
    if (col === 0 && (ch === " " || ch === "\t" || isNameStart(code))) {
      const n = lineStartAssignment(l, m);
      if (n) return n;
    }
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      plain(ch, m);
      return col + 1;
    }
    if (col === 0 && l.startsWith("__END__\n")) {
      emit("__END__\n", m, "string.unquoted.program-block.ruby");
      st.push(ctx(C.End, m, ""));
      return l.length;
    }
    if (isNameStart(code)) return word(l, st, col, m);
    if (code >= 0x30 && code <= 0x39) {
      NUMBER.lastIndex = col;
      const nm = NUMBER.exec(l);
      if (nm && (col === 0 || !/\w/.test(l[col - 1]!))) {
        emit(nm[0], m, "constant.numeric.ruby");
        return col + nm[0].length;
      }
      let e = col + 1;
      while (e < l.length && /\w/.test(l[e]!)) e++;
      plain(l.slice(col, e), m);
      return e;
    }
    switch (ch) {
      case "@": {
        const v = /(@@?)([A-Za-z_]\w*)/y;
        v.lastIndex = col;
        const vm = v.exec(l);
        if (vm) {
          const s =
            vm[1] === "@"
              ? "variable.other.readwrite.instance.ruby"
              : "variable.other.readwrite.class.ruby";
          emit(vm[1]!, m, s + " punctuation.definition.variable.ruby");
          emit(vm[2]!, m, s);
          return col + vm[0].length;
        }
        break;
      }
      case "$": {
        const v = /(\$)([A-Za-z_]\w*)/y;
        v.lastIndex = col;
        let vm = v.exec(l);
        if (vm) {
          emit("$", m, "variable.other.readwrite.global.ruby punctuation.definition.variable.ruby");
          emit(vm[2]!, m, "variable.other.readwrite.global.ruby");
          return col + vm[0].length;
        }
        const p = /(\$)([!&'+@`]|\d+|["$*,./:-?\\_~]|-[0FIadilpv])/y;
        p.lastIndex = col;
        vm = p.exec(l);
        if (vm) {
          const s = "variable.other.readwrite.global.pre-defined.ruby";
          emit("$", m, s + " punctuation.definition.variable.ruby");
          emit(vm[2]!, m, s);
          return col + vm[0].length;
        }
        break;
      }
      case ":": {
        // `:name =>` (a hash key), `:'…'`, `:"…"`, `:name`, `::`, `:`
        const hk = /(?<!:)(:)([A-Za-z_]\w*[!?]?)(?=\s*=>)/y;
        hk.lastIndex = col;
        const hm = hk.exec(l);
        if (hm) {
          emit(
            ":",
            m,
            "constant.language.symbol.hashkey.ruby punctuation.definition.constant.ruby",
          );
          emit(hm[2]!, m, "constant.language.symbol.hashkey.ruby");
          return col + hm[0].length;
        }
        if (l[col + 1] === "'" && l[col - 1] !== undefined ? true : l[col + 1] === "'") {
          if (l[col + 1] === "'") {
            openStr(
              st,
              m,
              "constant.language.symbol.ruby",
              ":'",
              "punctuation.definition.symbol.begin.ruby",
              "'",
              "punctuation.definition.symbol.end.ruby",
              In.Single,
            );
            return col + 2;
          }
        }
        if (l[col + 1] === '"') {
          openStr(
            st,
            m,
            "constant.language.symbol.interpolated.ruby",
            ':"',
            "punctuation.section.symbol.begin.ruby",
            '"',
            "punctuation.section.symbol.end.ruby",
            In.Interpolated,
          );
          return col + 2;
        }
        SYMBOL.lastIndex = col;
        const sm = SYMBOL.exec(l);
        if (sm) {
          emit(":", m, "constant.language.symbol.ruby punctuation.definition.constant.ruby");
          emit(sm[2]!, m, "constant.language.symbol.ruby");
          return col + sm[0].length;
        }
        if (l[col + 1] === ":") {
          let e = col + 2;
          while (l[e] === " " || l[e] === "\t") e++;
          if (/[A-Z]/.test(l[e] ?? "")) emit("::", m, "punctuation.separator.namespace.ruby");
          else emit("::", m, "punctuation.separator.method.ruby");
          if (e > col + 2) plain(l.slice(col + 2, e), m);
          return e;
        }
        emit(":", m, "punctuation.separator.other.ruby");
        return col + 1;
      }
      case "/": {
        if (l[col + 1] === "=" && l[col - 1] !== "(") {
          emit("/=", m, "keyword.operator.assignment.augmented.ruby");
          return col + 2;
        }
        REGEX_START.lastIndex = col;
        if (REGEX_START.test(l)) {
          openStr(
            st,
            m,
            "",
            "/",
            "string.regexp.interpolated.ruby punctuation.section.regexp.ruby",
            "/",
            "string.regexp.interpolated.ruby punctuation.section.regexp.ruby",
            In.Regex,
            "",
            true,
          );
          st[st.length - 1]!.content = "string.regexp.interpolated.ruby";
          return col + 1;
        }
        break;
      }
      case "'":
        openStr(
          st,
          m,
          "string.quoted.single.ruby",
          "'",
          "punctuation.definition.string.begin.ruby",
          "'",
          "punctuation.definition.string.end.ruby",
          In.Single,
        );
        return col + 1;
      case '"':
        openStr(
          st,
          m,
          "string.quoted.double.interpolated.ruby",
          '"',
          "punctuation.definition.string.begin.ruby",
          '"',
          "punctuation.definition.string.end.ruby",
          In.Interpolated,
        );
        return col + 1;
      case "`":
        if (l[col - 1] !== ".") {
          openStr(
            st,
            m,
            "string.interpolated.ruby",
            "`",
            "punctuation.definition.string.begin.ruby",
            "`",
            "punctuation.definition.string.end.ruby",
            In.Interpolated,
          );
          return col + 1;
        }
        break;
      case "%": {
        const n = percent(l, st, col, m);
        if (n) return n;
        break;
      }
      case "#": {
        // a comment, to the line's end
        {
          const body = l.endsWith("\n") ? l.slice(col + 1, -1) : l.slice(col + 1);
          emit("#", m, "comment.line.number-sign.ruby punctuation.definition.comment.ruby");
          emit(body, m, "comment.line.number-sign.ruby");
          if (l.endsWith("\n")) emit("\n", m, "comment.line.number-sign.ruby");
          return l.length;
        }
        break;
      }
      case "=": {
        if (col === 0 && l.startsWith("=begin")) {
          const meta = m
            ? m + " comment.block.documentation.ruby"
            : "comment.block.documentation.ruby";
          emit("=begin", meta, "punctuation.definition.comment.ruby");
          st.push(ctx(C.BlockComment, meta, ""));
          return col + 6;
        }
        HEREDOC_ASSIGN.lastIndex = col;
        const ha = HEREDOC_ASSIGN.exec(l);
        if (ha) {
          emit(ha[0], m, "string.definition.begin.ruby");
          const c = ctx(C.Heredoc, m, "string.unquoted.heredoc.ruby");
          c.endRe = new RegExp("^" + escapeRe(ha[2]!) + "$");
          st.push(c);
          return col + ha[0].length;
        }
        break;
      }
      case "?": {
        CHAR_LITERAL.lastIndex = col;
        const cm = CHAR_LITERAL.exec(l);
        if (cm) {
          emit(cm[0], m, "constant.numeric.ruby");
          return col + cm[0].length;
        }
        break;
      }
      case "<": {
        if (l[col + 1] === "<") {
          const n = heredoc(l, st, col, m);
          if (n) return n;
        }
        break;
      }
      case "|": {
        if (blockParamsStart(l, col)) {
          const meta = cat(m, "meta.block.parameters.ruby");
          emit("|", meta, "punctuation.separator.variable.ruby");
          st.push(ctx(C.Block, meta, ""));
          return col + 1;
        }
        break;
      }
      case "-":
        if (l[col + 1] === ">" && l[col + 2] === "(") {
          emit("->", m, "support.function.kernel.ruby");
          plain("(", m);
          const c = ctx(C.Lambda, m, "");
          c.paramStart = true;
          st.push(c);
          return col + 3;
        }
        break;
    }
    return operator(l, col, m);
  }

  /** The rules for `^\s*name op=` and `^\s*name =` (at a line's start). */
  function lineStartAssignment(l: string, m: string): number {
    const r = /^([ \t]*)([a-z_][0-9A-Za-z_]*)([ \t]*)((?:&&|\|\||[-%*+/]|\*\*|[&^|]|<<|>>)=)/.exec(
      l,
    );
    if (r) {
      plain(r[1]!, m);
      emit(r[2]!, m, "variable.ruby");
      plain(r[3]!, m);
      emit(r[4]!, m, "keyword.operator.assignment.augmented.ruby");
      return r[0].length;
    }
    const a = /^([ \t]*)([a-z_][0-9A-Za-z_]*)(?=[ \t]*=[^=>])/.exec(l);
    if (a) {
      plain(a[1]!, m);
      emit(a[2]!, m, "variable.ruby");
      return a[0].length;
    }
    return 0;
  }

  /** `%w[…]`, `%i(…)`, `%q{…}`, `%r{…}`, `%(…)`, … */
  function percent(l: string, st: Ctx[], col: number, m: string): number {
    const t = l[col + 1];
    const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}", "<": ">" };
    const nonWord = (x: string | undefined) => x !== undefined && !/[\w\s]/.test(x);
    if (t === "r" && nonWord(l[col + 2])) {
      const d = l[col + 2]!;
      const close = pairs[d] ?? d;
      const name = "string.regexp.interpolated.ruby";
      openStr(
        st,
        m,
        name,
        "%r" + d,
        "punctuation.section.regexp.begin.ruby",
        close,
        "punctuation.section.regexp.end.ruby",
        In.Regex,
        pairs[d] ? d : "",
        true,
      );
      return col + 3;
    }
    if ((t === "I" || t === "i" || t === "W" || t === "w") && nonWord(l[col + 2])) {
      const d = l[col + 2]!;
      const close = pairs[d] ?? d;
      const name =
        t === "I"
          ? "constant.language.symbol.interpolated.ruby"
          : t === "i"
            ? "constant.language.symbol.ruby"
            : t === "W"
              ? "string.quoted.other.interpolated.ruby"
              : "string.quoted.other.ruby";
      const inner = t === "I" || t === "W" ? In.Interpolated : pairs[d] ? In.Words : In.Raw;
      openStr(
        st,
        m,
        name,
        "%" + t + d,
        "punctuation.section.array.begin.ruby",
        close,
        "punctuation.section.array.end.ruby",
        inner,
        pairs[d] ? d : "",
      );
      return col + 3;
    }
    if ((t === "q" || t === "s") && nonWord(l[col + 2])) {
      const d = l[col + 2]!;
      const close = pairs[d] ?? d;
      const name = t === "q" ? "string.quoted.other.ruby" : "constant.language.symbol.ruby";
      const p = t === "q" ? "punctuation.definition.string" : "punctuation.definition.symbol";
      openStr(
        st,
        m,
        name,
        "%" + t + d,
        p + ".begin.ruby",
        close,
        p + ".end.ruby",
        pairs[d] ? In.Words : In.Raw,
        pairs[d] ? d : "",
      );
      return col + 3;
    }
    if ((t === "Q" || t === "x") && nonWord(l[col + 2])) {
      const d = l[col + 2]!;
      const close = pairs[d] ?? d;
      openStr(
        st,
        m,
        "string.quoted.other.interpolated.ruby",
        "%" + t + d,
        "punctuation.definition.string.begin.ruby",
        close,
        "punctuation.definition.string.end.ruby",
        In.Interpolated,
        pairs[d] ? d : "",
      );
      return col + 3;
    }
    if (t !== undefined && t !== "=" && !/[\w\s]/.test(t)) {
      const close = pairs[t] ?? t;
      openStr(
        st,
        m,
        "string.quoted.other.interpolated.ruby",
        "%" + t,
        "punctuation.definition.string.begin.ruby",
        close,
        "punctuation.definition.string.end.ruby",
        In.Interpolated,
        pairs[t] ? t : "",
      );
      return col + 2;
    }
    return 0;
  }

  /** A heredoc's start at `col` (`<<~ID`, `<<-ID`, `<<ID`): returns the next column, 0 if none. */
  function heredoc(l: string, st: Ctx[], col: number, m: string): number {
    HEREDOC.lastIndex = col;
    const h = HEREDOC.exec(l);
    if (!h) return 0;
    const id = h[5]!;
    const begin = h[1]!;
    if (EMBEDDED_LANG.test(id)) {
      // a block in another language: its lines aren't scoped here (the grammar embeds the language)
      emit(begin, m, "string.definition.begin.ruby");
      const rest = h[6]!;
      if (rest) lexLine(rest, [ctx(C.Root, m, "")], 0);
      const c = ctx(C.Heredoc, m, "");
      c.endRe = new RegExp("^\\s*" + escapeRe(id) + "$");
      pendingHeredoc = c;
      return col + h[0].length;
    }
    emit(begin, m, "string.definition.begin.ruby");
    // the rest of the line is code
    const rest = h[6]!;
    if (rest) lexLine(rest, [ctx(C.Root, m, "")], 0);
    const c = ctx(C.Heredoc, m, "string.unquoted.heredoc.ruby");
    c.endRe = new RegExp("^\\s*" + escapeRe(id) + "$");
    pendingHeredoc = c;
    return col + h[0].length;
  }

  /** A name at `col`: keywords, constants, calls, … (the grammar's rules on names, in order). */
  function word(l: string, st: Ctx[], col: number, m: string): number {
    let e = col + 1;
    while (e < l.length && isNameChar(l.charCodeAt(e))) e++;
    const w = l.slice(col, e);
    const next = l[e];
    const prev = l[col - 1];
    const dotBefore = prev === ".";
    const afterDot = prev === "." && col >= 2 && l[col - 2] !== ".";
    const afterColons = prev === ":" && l[col - 2] === ":";
    // class / module headers
    if (w === "class" || w === "module") {
      const r =
        w === "class"
          ? /(class)(\s+)([0-9A-Za-z_]+(?:::[0-9A-Za-z_]+)*)(?:(\s*)(<)(\s*)([0-9A-Za-z_]+(?:::[0-9A-Za-z_]+)*))?/y
          : /(module)(\s+)([0-9A-Za-z_]+(?:::[0-9A-Za-z_]+)*)/y;
      r.lastIndex = col;
      const cm = col === 0 || !/\w/.test(prev!) ? r.exec(l) : null;
      if (cm) {
        const meta = cat(m, "meta." + w + ".ruby");
        emit(cm[1]!, meta, "keyword.control." + w + ".ruby");
        emit(cm[2]!, meta, "");
        names(cm[3]!, meta, "entity.name.type." + w + ".ruby");
        if (cm[5]) {
          emit(cm[4]!, meta, "");
          emit(cm[5], meta, "punctuation.separator.inheritance.ruby");
          emit(cm[6]!, meta, "");
          names(cm[7]!, meta, "entity.other.inherited-class.ruby");
        }
        return col + cm[0].length;
      }
      if (w === "class") {
        const s = /(class)(\s*)(<<)(\s*)/y;
        s.lastIndex = col;
        const sm = s.exec(l);
        if (sm) {
          const meta = cat(m, "meta.class.ruby");
          emit(sm[1]!, meta, "keyword.control.class.ruby");
          emit(sm[2]!, meta, "");
          emit(sm[3]!, meta, "punctuation.separator.inheritance.ruby");
          emit(sm[4]!, meta, "");
          return col + sm[0].length;
        }
      }
    }
    if (w === "else" && !dotBefore) {
      const r = /else(\s)+if\b/y;
      r.lastIndex = col;
      const em = r.exec(l);
      if (em) {
        emit(em[0], m, "invalid.deprecated.ruby");
        return col + em[0].length;
      }
    }
    // `if x ||= …`, `while y = …`
    if (!dotBefore && /^(case|if|elsif|unless|until|while)$/.test(w)) {
      const r =
        /(\s*)((?:\(+\s*)?)()([a-z_][0-9A-Za-z_]*)(\s*)((?:&&|\|\||[-%*+/]|\*\*|[&^|]|<<|>>)?=)(?=[^=>]|$)/y;
      r.lastIndex = e;
      const am = r.exec(l);
      if (am && (am[6] !== "=" || /[^=>]/.test(l[e + am[0].length] ?? "\n"))) {
        emit(w, m, "keyword.control.ruby");
        plain(am[1]! + am[2]! + am[3]!, m);
        emit(am[4]!, m, "variable.ruby");
        plain(am[5]!, m);
        if (am[6] !== "=") {
          emit(am[6]!, m, "keyword.operator.assignment.augmented.ruby");
          return e + am[0].length;
        }
        // the rule's match takes the `=` and the character after it, unscoped
        const after = e + am[0].length;
        plain("=" + (l[after] ?? ""), m);
        return Math.min(l.length, after + 1);
      }
    }
    // hash keys `name:`
    {
      let k = e;
      if (l[k] === "!" || l[k] === "?") k++;
      if (l[k] === ":" && l[k + 1] !== ":") {
        emit(l.slice(col, k), m, "constant.language.symbol.hashkey.ruby");
        emit(
          ":",
          m,
          "constant.language.symbol.hashkey.ruby punctuation.definition.constant.hashkey.ruby",
        );
        return k + 1;
      }
    }
    const bang = next === "!" || next === "?";
    if (!dotBefore) {
      KEYWORDS.lastIndex = col;
      const km = KEYWORDS.exec(l);
      if (km && km[0].length === w.length) {
        emit(w, m, "keyword.control.ruby");
        return e;
      }
      if (w === "do") {
        emit(w, m, "keyword.control.start-block.ruby");
        return e;
      }
    }
    {
      PSEUDO.lastIndex = col;
      const pm = PSEUDO.exec(l);
      if (pm && (!dotBefore || pm[1] === undefined)) {
        emit(pm[0], m, "keyword.control.pseudo-method.ruby");
        return col + pm[0].length;
      }
    }
    if (!bang) {
      if (w === "nil") return (emit(w, m, "constant.language.nil.ruby"), e);
      if (w === "true" || w === "false") return (emit(w, m, "constant.language.boolean.ruby"), e);
      if (w === "__FILE__" || w === "__LINE__") return (emit(w, m, "variable.language.ruby"), e);
      if (w === "self") return (emit(w, m, "variable.language.self.ruby"), e);
    }
    SPECIAL.lastIndex = col;
    if (SPECIAL.test(l) && SPECIAL.lastIndex === e) {
      emit(w, m, "keyword.other.special-method.ruby");
      return e;
    }
    if ((w === "require" || w === "require_relative") && !bang && !afterDot && !afterColons) {
      const meta = cat(m, "meta.require.ruby");
      emit(w, meta, "keyword.other.special-method.ruby");
      st.push(ctx(C.Require, meta, ""));
      return e;
    }
    if (w === "ENV" && next === "[") {
      const meta = cat(m, "meta.environment-variable.ruby");
      emit(w, meta, "variable.other.constant.ruby");
      emit("[", meta, "");
      st.push(ctx(C.Env, meta, ""));
      return e + 1;
    }
    const upper = w.charCodeAt(0) >= 0x41 && w.charCodeAt(0) <= 0x5a;
    if (upper && /^(?:(?:\.|::)[A-Za-z]|\[)/.test(l.slice(e, e + 3))) {
      emit(w, m, "support.class.ruby");
      return e;
    }
    KERNEL.lastIndex = col;
    const kn = KERNEL.exec(l);
    if (kn) {
      emit(kn[0], m, "support.function.kernel.ruby");
      return col + kn[0].length;
    }
    if (upper || w.charCodeAt(0) === 0x5f) {
      emit(w, m, "variable.other.constant.ruby");
      return e;
    }
    // def
    if (w === "def" && (col === 0 || /\s/.test(prev!))) {
      DEF_PARENS.lastIndex = col;
      let dm = DEF_PARENS.exec(l);
      if (dm) {
        const meta = m
          ? m + " meta.function.method.with-arguments.ruby"
          : "meta.function.method.with-arguments.ruby";
        emit("def", meta, "keyword.control.def.ruby");
        emit(dm[2]!, meta, "");
        emit(dm[3]!, meta, "entity.name.function.ruby");
        emit(dm[4]!, meta, "");
        emit("(", meta, "punctuation.definition.parameters.ruby");
        const c = ctx(C.DefParams, meta, "");
        c.paramStart = true;
        st.push(c);
        return col + dm[0].length;
      }
      DEF_BARE.lastIndex = col;
      dm = DEF_BARE.exec(l);
      if (dm) {
        const meta = m
          ? m + " meta.function.method.with-arguments.ruby"
          : "meta.function.method.with-arguments.ruby";
        emit("def", meta, "keyword.control.def.ruby");
        emit(dm[2]!, meta, "");
        emit(dm[3]!, meta, "entity.name.function.ruby");
        emit(dm[4]!, meta, "");
        const c = ctx(C.DefBare, meta, "");
        c.paramStart = true;
        st.push(c);
        return col + dm[0].length;
      }
      DEF_NONE.lastIndex = col;
      dm = DEF_NONE.exec(l)!;
      const meta = m
        ? m + " meta.function.method.without-arguments.ruby"
        : "meta.function.method.without-arguments.ruby";
      emit("def", meta, "keyword.control.def.ruby");
      if (dm[2]) {
        emit(dm[2], meta, "");
        emit(dm[3]!, meta, "entity.name.function.ruby");
      }
      return col + dm[0].length;
    }
    // `and`, `or`, `not`
    if (!dotBefore && !bang && (w === "and" || w === "or" || w === "not")) {
      emit(w, m, "keyword.operator.logical.ruby");
      return e;
    }
    // `.name` / `::name`: a method call
    if ((afterDot || afterColons) && /[A-Za-z]/.test(w[0]!)) {
      let k = e;
      while (k < l.length && /[!?\w]/.test(l[k]!)) k++;
      if (k < l.length) {
        emit(l.slice(col, k), cat(m, "meta.function-call.ruby"), "entity.name.function.ruby");
        return k;
      }
    }
    // `name(`
    {
      let k = e;
      if (l[k] === "!" || l[k] === "?") k++;
      if (l[k] === "(" && /[A-Za-z]/.test(w[0]!)) {
        const meta = cat(m, "meta.function-call.ruby");
        emit(l.slice(col, k), meta, "entity.name.function.ruby");
        emit("(", meta, "punctuation.section.function.ruby");
        st.push(ctx(C.Call, meta, ""));
        return k + 1;
      }
    }
    plain(w, m);
    return e;
  }

  /** `A::B::C` with `::` separators. */
  function names(text: string, meta: string, scope: string): void {
    // the grammar captures only the last `::`
    const parts = text.split("::");
    parts.forEach((p, k) => {
      if (k > 0)
        emit(
          "::",
          meta,
          scope + (k === parts.length - 1 ? " punctuation.separator.namespace.ruby" : ""),
        );
      emit(p, meta, scope);
    });
  }

  function operator(l: string, col: number, m: string): number {
    const two = l.slice(col, col + 2);
    const three = l.slice(col, col + 3);
    const ch = l[col]!;
    if (two === "=>") return (emit(two, m, "punctuation.separator.key-value"), col + 2);
    if (two === "->") return (emit(two, m, "support.function.kernel.ruby"), col + 2);
    // augmented assignments (and `<<`)
    for (const op of ["<<=", "**=", "&&=", "||="])
      if (three === op) return (emit(op, m, "keyword.operator.assignment.augmented.ruby"), col + 3);
    for (const op of ["%=", "&=", "*=", "+=", "-=", "^=", "|=", "<<"])
      if (two === op) return (emit(op, m, "keyword.operator.assignment.augmented.ruby"), col + 2);
    // comparisons
    if (three === "<=>" || three === "===")
      return (emit(three, m, "keyword.operator.comparison.ruby"), col + 3);
    if (ch === "<" && l[col + 1] !== "<" && l[col + 1] !== "=")
      return (emit("<", m, "keyword.operator.comparison.ruby"), col + 1);
    if (ch === ">" && l[col + 1] !== "<" && l[col + 1] !== "=" && l[col + 1] !== ">")
      return (emit(">", m, "keyword.operator.comparison.ruby"), col + 1);
    for (const op of ["<=", ">=", "==", "=~", "!=", "!~"])
      if (two === op) return (emit(op, m, "keyword.operator.comparison.ruby"), col + 2);
    if (ch === "?" && (l[col - 1] === " " || l[col - 1] === "\t"))
      return (emit("?", m, "keyword.operator.comparison.ruby"), col + 1);
    // logical
    if (
      ch === "!" &&
      (col === 0 || l[col - 1] === " " || l[col - 1] === "\t" || l[col - 1] === "!")
    )
      return (emit("!", m, "keyword.operator.logical.ruby"), col + 1);
    if (two === "&&" || two === "||")
      return (emit(two, m, "keyword.operator.logical.ruby"), col + 2);
    if (ch === "^") return (emit("^", m, "keyword.operator.logical.ruby"), col + 1);
    if (two === "&.") {
      let e = col + 2;
      while (l[e] === " " || l[e] === "\t") e++;
      if (!/[A-Z]/.test(l[e] ?? "")) {
        emit("&.", m, "keyword.operator.logical.ruby");
        return col + 2;
      }
    }
    if (two === "**") return (emit(two, m, "keyword.operator.arithmetic.ruby"), col + 2);
    if ("%&*+-/".includes(ch)) return (emit(ch, m, "keyword.operator.arithmetic.ruby"), col + 1);
    if (ch === "=") return (emit(ch, m, "keyword.operator.assignment.ruby"), col + 1);
    if (two === ">>") return (emit(two, m, "keyword.operator.other.ruby"), col + 2);
    if (ch === "|" || ch === "~") return (emit(ch, m, "keyword.operator.other.ruby"), col + 1);
    if (ch === ";") return (emit(ch, m, "punctuation.separator.statement.ruby"), col + 1);
    if (ch === ",") return (emit(ch, m, "punctuation.separator.object.ruby"), col + 1);
    if (ch === ".") {
      let e = col + 1;
      while (l[e] === " " || l[e] === "\t") e++;
      if (!/[A-Z]/.test(l[e] ?? "")) {
        emit(".", m, "punctuation.separator.method.ruby");
        return col + 1;
      }
      plain(".", m);
      return col + 1;
    }
    if (ch === "{") return (emit(ch, m, "punctuation.section.scope.begin.ruby"), col + 1);
    if (ch === "}") return (emit(ch, m, "punctuation.section.scope.end.ruby"), col + 1);
    if (ch === "[") return (emit(ch, m, "punctuation.section.array.begin.ruby"), col + 1);
    if (ch === "]") return (emit(ch, m, "punctuation.section.array.end.ruby"), col + 1);
    if (ch === "(" || ch === ")")
      return (emit(ch, m, "punctuation.section.function.ruby"), col + 1);
    plain(ch, m);
    return col + 1;
  }
};

/** The longest meta scope stack kept: deeper nesting reuses it (time and memory stay linear). */
const MAX_META = 600;
/** Meta scopes `b` nested in `a` (past MAX_META characters, `a` alone). */
const cat = (a: string, b: string) => (a.length > MAX_META ? a : a ? a + " " + b : b);

const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f || c >= 0x80;
const isNameChar = (c: number) => isNameStart(c) || (c >= 0x30 && c <= 0x39);
/** A regex's `# comment` (extended mode): `#`, a space, then simple characters to the line's end. */
const REGEX_COMMENT = /#\s[-\t !,.0-9?A-Za-z\u0080-\uffff]*$/my;

/** Only spaces, then a comment or the line's end, from `col`. */
function restIsBlankOrComment(l: string, col: number): boolean {
  let k = col;
  while (l[k] === " " || l[k] === "\t") k++;
  return k >= l.length || l[k] === "#" || l[k] === "\n";
}

/** The grammar's `(?<=\{|\{\s+|[^$0-:@-Z_a-z]do|^do|[^$0-:@-Z_a-z]do\s+|^do\s+)` before `|`. */
function blockParamsStart(l: string, col: number): boolean {
  let k = col - 1;
  while (k >= 0 && /\s/.test(l[k]!)) k--;
  if (k < 0) return false;
  if (l[k] === "{") return true;
  if (k >= 1 && l[k] === "o" && l[k - 1] === "d") {
    const b = k - 2;
    return b < 0 || !/[$0-:@-Z_a-z]/.test(l[b]!);
  }
  return false;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
