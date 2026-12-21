// Shell (bash, sh, zsh) TextMate scopes, as VS Code's (and Shiki's) shell grammar (`source.shell`)
// gives them. That grammar reads statements (a command's name, then its options and arguments),
// assignments, `if … fi` / `while … done` / `case … esac` blocks, `[[ … ]]`, strings and expansions
// with line regexes and nested begin/end rules, so this scoper reads the code's text line by line
// the same way, with a stack of the rules that are open (their end, and the rules inside them).
import type { Scoper } from "./emit";

/** The rules open on the stack. */
const enum C {
  /** The grammar's `initial_context`: the top, a function's body, `{ … }`, `$( … )`, blocks. */
  Initial,
  /** `normal_statement`: a statement (its `typical_statements`). */
  Statement,
  /** `command_statement`: a command's name, options and arguments. */
  Command,
  /** `command_name_range` */
  CommandName,
  /** `argument` */
  Argument,
  /** `option` */
  Option,
  /** `normal_assignment_statement` */
  Assignment,
  /** `modified_assignment_statement` (`export`, `local`, …) */
  Modified,
  /** `meta.statement.command.env`: the command after `X=1 Y=2`. */
  Env,
  /** `array_value`: `a=( … )` */
  Array,
  /** `"…"` */
  Double,
  /** `'…'` and `$'…'` */
  Single,
  /** `${…}` */
  Expansion,
  /** `[ … ]`, `[[ … ]]` */
  Logical,
  /** `(( … ))`, and `( … )` in a logical expression */
  Arithmetic,
  /** `$( … )` */
  Subshell,
  /** `( … )` (`parenthese`) */
  Paren,
  /** `` `…` `` */
  Backtick,
  /** `if … fi`, `while … done`, `for … in … done`, `select … done` */
  Block,
  /** `{ … }` (`misc_ranges`' group) */
  Group,
  /** `case … esac` */
  Case,
  CasePattern,
  CaseBody,
  /** `( … )` in a case pattern */
  CaseGroup,
  /** `for x in …` / `for (( … ))` up to the statement's end */
  For,
  /** `while …` (`while_statement`) up to the statement's end */
  While,
  /** `function f() …` / `f() …`: up to the end of its body */
  Function,
  FunctionBody,
  /** A heredoc's lines */
  Heredoc,
  /** `<<< '…'` / `<<< "…"` */
  Herestring,
  /** `@( … )` extglob, `<( … )` process substitution */
  Extglob,
  Process,
  /** `alias x=…` */
  Alias,
  /** A quoted command name's rest (`"my cmd"`) */
  QuotedName,
}

interface Ctx {
  kind: C;
  /** Meta scopes inside it (root excluded). */
  meta: string;
  /** Content scopes (contentName) added inside. */
  content: string;
  /** Where it began (line number and column): the `\G` anchor. */
  line: number;
  col: number;
  /** Block: the word that ends it (`fi`, `done`); Heredoc: its end regex; Logical: `]` or `]]`. */
  end: string;
  endRe?: RegExp;
  /** Heredoc: the scope of its end line. */
  endScope: string;
}

const RESERVED =
  /^(?:nocorrect|function|foreach|repeat|logout|coproc|select|while|pushd|until|case|done|elif|else|esac|popd|then|time|for|end|fi|do|in|if)(?:\W|$)/;
const RESERVED_CMD =
  /^(?:nocorrect|readonly|function|foreach|coproc|logout|export|select|repeat|pushd|until|while|local|case|done|elif|else|esac|popd|then|time|for|end|fi|do|in|if)(?:[ \t\n]|$)/;
const BUILTIN =
  /^(?:unfunction|continue|autoload|unsetopt|bindkey|builtin|getopts|command|declare|unalias|history|unlimit|typeset|suspend|source|printf|unhash|disown|ulimit|return|which|alias|break|false|print|shift|times|umask|unset|read|type|exec|eval|wait|echo|dirs|jobs|kill|hash|stat|exit|test|trap|true|let|set|pwd|cd|fg|bg|fc|[.:])(?![/\w-])/;
const ASSIGN =
  /[\t ]*((?<!\w)[-0-9A-Za-z_]+(?!\w))(?:(\[)((?:\$?(?<!\w)[-0-9A-Za-z_]+(?!\w)|@)|\*|(-?\d+))(\]))?(?:(=)|(\+=)|(-=))/y;
const NUMBER =
  /(?<=[\t =]|^|[(\[{])(?:(0[Xx][0-9A-Fa-f]+)|(0\d+)|(\d{1,2}#[0-9@-Z_a-z]+)|(-?\d+\.\d+)|(-?\d+(?:\.\d+)+)|(-?\d+))(?=[\t ]|$|[);}])/my;
const NUMBER_SCOPES = [
  "",
  "constant.numeric.shell constant.numeric.hex.shell",
  "constant.numeric.shell constant.numeric.octal.shell",
  "constant.numeric.shell constant.numeric.other.shell",
  "constant.numeric.shell constant.numeric.decimal.shell",
  "constant.numeric.shell constant.numeric.version.shell",
  "constant.numeric.shell constant.numeric.integer.shell",
];
const REDIRECT = /(?<![<>])(?:&>|\d*>&\d*|\d*(?:>>|[<>])|\d*<&|\d*<>)(?![<>])/y;
const UNQUOTED_ARG = /[\t ]*([^\t\n "$&-);<>\\`|]+)(?!>)/y;
const COMMAND_NAME = /[^\t\n\r "&');->`{|]+/y;
const FUNCTION_DEF =
  /[\t ]*(?:\b(function)\b([\t ]*)([^\t\n\r "'()=]+)(?:([\t ]*)(\()([\t ]*)(\)))?|([^\t\n\r "'()=]+)([\t ]*)(\()([\t ]*)(\)))/y;
const HEREDOC_QUOTED = /((?<!<)<<-?)([\t ]*)(["'])([\t ]*)([^"']+?)(?=["&';<\s])(\3)(.*)/y;
const HEREDOC_PLAIN = /((?<!<)<<-?)(?!<)([\t ]*)([^\t "']+)(?=["&';<\s])(.*)/y;
const MATH_OP =
  /\+{1,2}|-{1,2}|[!~]|\*{1,2}|[%/]|<[<=]?|>[=>]?|==|!=|\|{1,2}|&{1,2}|[,:=?]|[-%&*+/^|]=|<<=|>>=/y;
const SPECIAL_EXPANSION = /!|:[-=?]?|[*@]|##?|%%|[%/]/y;

/**
 * The longest meta scope stack kept: deeper nesting (hundreds of open blocks) reuses it, so time
 * and memory stay linear in the code's length.
 */
const MAX_META = 600;
const S_CMD = "entity.name.function.call.shell entity.name.command.shell";
/**
 * What a rule returns when it opened a rule at column 0 without taking anything (0 would read as
 * "no match"): the next step goes on at column 0.
 */
const PUSHED_AT_0 = -1;

export const bash: Scoper = (segs, out) => {
  let src = "";
  {
    const parts: string[] = new Array(segs.length);
    for (let k = 0; k < segs.length; k++) parts[k] = segs[k]!.text;
    src = parts.join("");
  }
  let lineNo = 0;
  const stack: Ctx[] = [ctx(C.Initial, "", "")];
  let pendText = "";
  let pendMeta = "";
  let l = "";

  function ctx(kind: C, meta: string, content: string, col = 0): Ctx {
    return { kind, meta, content, line: lineNo, col, end: "", endScope: "" };
  }
  function top(): Ctx {
    return stack[stack.length - 1]!;
  }
  function metaOf(c: Ctx): string {
    return c.content ? join(c.meta, c.content) : c.meta;
  }
  /** Meta scopes nested in `a`: past MAX_META characters (deeply nested code) they stop growing. */
  function join(a: string, b: string): string {
    if (a.length > MAX_META) return a;
    return a ? (b ? a + " " + b : a) : b;
  }

  function flush(): void {
    if (!pendText) return;
    out.meta = pendMeta;
    out.emit(pendText);
    pendText = "";
  }
  function plain(text: string, meta: string): void {
    if (pendText && meta !== pendMeta) flush();
    pendMeta = meta;
    pendText += text;
  }
  function emit(text: string, meta: string, scope: string): void {
    if (!text) return;
    flush();
    out.meta = meta;
    out.emit(text, scope);
  }
  /** Whether `col` is the `\G` anchor of the innermost rule. */
  function atAnchor(c: Ctx, col: number): boolean {
    return c.line === lineNo && c.col === col;
  }
  /** For each column of the line, the next column that isn't a space or a tab. */
  let blank = new Int32Array(1);
  function setLine(text: string): void {
    l = text;
    if (blank.length < l.length + 1) blank = new Int32Array(l.length * 2 + 1);
    blank[l.length] = l.length;
    for (let k = l.length - 1; k >= 0; k--) {
      const c = l.charCodeAt(k);
      blank[k] = c === 0x20 || c === 0x09 ? blank[k + 1]! : k;
    }
  }

  function sticky(re: RegExp, col: number): RegExpExecArray | null {
    re.lastIndex = col;
    return re.exec(l);
  }
  /** The statement's end: `(?=[\n&);`{|}]|[\t ]*#|])(?<!\\)`. */
  function statementEnd(col: number): boolean {
    if (l[col - 1] === "\\") return false;
    const ch = l[col];
    if (ch === undefined || "\n&);`{|}]".includes(ch)) return true;
    return l[blank[col]!] === "#";
  }

  /** One step in the innermost rule: returns the next column. */
  function step(col: number): number {
    const c = top();
    const m = metaOf(c);
    const ch = l[col]!;
    switch (c.kind) {
      case C.Heredoc: {
        if (col === 0) {
          const e = c.endRe!.exec(l);
          if (e) {
            emit(e[0], c.meta, c.endScope);
            stack.pop();
            return e[0].length;
          }
        }
        if (c.end === "plain") {
          const n =
            (ch === "\\" && /[\n"$\\`]/.test(l[col + 1] ?? "") ? escape(col, m, 2) : 0) ||
            variable(col, m) ||
            interpolation(col, m);
          if (n) return n;
        }
        plain(ch, m);
        return col + 1;
      }
      case C.Double: {
        if (ch === '"') {
          stack.pop();
          emit(ch, c.meta, "punctuation.definition.string.end.shell");
          return col + 1;
        }
        if (ch === "\\" && /[\n"$\\`]/.test(l[col + 1] ?? "")) return escape(col, m, 2);
        const n = variable(col, m) || interpolation(col, m);
        if (n) return n;
        plain(ch, m);
        return col + 1;
      }
      case C.Single: {
        if (ch === "'") {
          stack.pop();
          emit(ch, c.meta, "punctuation.definition.string.end.shell");
          return col + 1;
        }
        if (c.end === "$" && ch === "\\") {
          const e =
            sticky(/\\['\\abefnrtv]/y, col)?.[0] ??
            sticky(/\\[0-9]{3}"/y, col)?.[0] ??
            sticky(/\\x[0-9A-Fa-f]{2}"/y, col)?.[0] ??
            sticky(/\\c."/y, col)?.[0];
          if (e) {
            const kind =
              e[1] === "x"
                ? "hex"
                : e[1] === "c"
                  ? "control-char"
                  : /\d/.test(e[1]!)
                    ? "octal"
                    : "ansi-c";
            emit(e, m, "constant.character.escape." + kind + ".shell");
            return col + e.length;
          }
        }
        plain(ch, m);
        return col + 1;
      }
      case C.Herestring: {
        if (ch === c.end) {
          stack.pop();
          emit(
            ch,
            c.meta,
            "string.quoted." +
              (ch === "'" ? "single" : "double") +
              ".shell punctuation.definition.string.end.shell",
          );
          return col + 1;
        }
        if (c.end === '"') {
          if (ch === "\\" && /[\n"$\\`]/.test(l[col + 1] ?? "")) return escape(col, m, 2);
          const n = variable(col, m) || interpolation(col, m);
          if (n) return n;
        }
        plain(ch, m);
        return col + 1;
      }
      case C.Expansion:
        return expansion(c, col, m);
      case C.QuotedName: {
        if (ch === c.end) {
          stack.pop();
          const kind = ch === '"' ? "double" : "single";
          emit(
            ch,
            c.meta,
            "string.quoted." + kind + ".shell punctuation.definition.string.end.shell " + S_CMD,
          );
          return col + 1;
        }
        if (c.end === '"') {
          if (ch === "\\" && /[\n"$\\`]/.test(l[col + 1] ?? "")) return escape(col, m, 2);
          const n = variable(col, m) || interpolation(col, m);
          if (n) return n;
        }
        plain(ch, m);
        return col + 1;
      }
      case C.Backtick: {
        if (ch === "`") {
          stack.pop();
          emit(ch, c.meta, "punctuation.definition.evaluation.backticks.shell");
          return col + 1;
        }
        if (ch === "\\" && /[$\\`]/.test(l[col + 1] ?? "")) return escape(col, m, 2);
        if (ch === "#" && col > 0 && /\W/.test(l[col - 1]!) && l[col + 1] !== "{") {
          const close = l.indexOf("`", col);
          const e = close < 0 ? l.length : close;
          emit("#", m, "comment.line.number-sign.shell punctuation.definition.comment.shell");
          emit(l.slice(col + 1, e), m, "comment.line.number-sign.shell");
          return e;
        }
        return initial(col, m);
      }
      case C.Statement:
      case C.Command:
      case C.Assignment:
      case C.Modified:
      case C.Env:
      case C.For:
      case C.While:
        if (statementEnd(col)) {
          stack.pop();
          return col;
        }
        break;
      case C.CommandName: {
        if (
          ch === "\t" ||
          ch === " " ||
          ch === "&" ||
          ch === ";" ||
          ch === "|" ||
          ch === "\n" ||
          ch === ")" ||
          ch === "`" ||
          ch === "<"
        ) {
          stack.pop();
          return col;
        }
        return commandName(c, col, m);
      }
      case C.Argument: {
        if (
          ch === "\t" ||
          ch === " " ||
          ch === "&" ||
          ch === ";" ||
          ch === "|" ||
          ch === "\n" ||
          ch === ")" ||
          ch === "`"
        ) {
          stack.pop();
          return col;
        }
        const u = sticky(UNQUOTED_ARG, col);
        if (u) return unquotedArgument(col, u, m);
        if (ch === "\\" && l[col + 1] === "\n")
          return (emit(ch, m, "constant.character.escape.line-continuation.shell"), col + 1);
        return normal(col, m);
      }
      case C.Option: {
        if (ch === " " || ch === "\t" || statementEnd(col)) {
          stack.pop();
          return col;
        }
        return optionContext(col, m);
      }
      case C.Logical: {
        if (l.startsWith(c.end, col)) {
          stack.pop();
          emit(c.end, c.meta, "punctuation.definition.logical-expression.shell");
          return col + c.end.length;
        }
        return logical(col, m);
      }
      case C.Arithmetic: {
        if (c.end === "))") {
          const e = sticky(/\)\s*\)/y, col);
          if (e) {
            stack.pop();
            emit(e[0], c.meta, "punctuation.section.arithmetic.double.shell");
            return col + e[0].length;
          }
        } else if (ch === ")") {
          stack.pop();
          emit(ch, c.meta, "punctuation.section.arithmetic.single.shell");
          return col + 1;
        }
        return math(col, m);
      }
      case C.Subshell:
        if (ch === ")") {
          stack.pop();
          emit(ch, c.meta, "punctuation.definition.subshell.single.shell");
          return col + 1;
        }
        if (ch === "(") return paren(col, m);
        return initial(col, m);
      case C.Paren:
        if (ch === ")") {
          stack.pop();
          emit(ch, c.meta, "punctuation.section.parenthese.shell");
          return col + 1;
        }
        return initial(col, m);
      case C.Process:
        if (ch === ")") {
          stack.pop();
          emit(ch, c.meta, "punctuation.definition.string.end.shell");
          return col + 1;
        }
        return initial(col, m);
      case C.Extglob:
        if (ch === ")") {
          stack.pop();
          emit(ch, c.meta, "punctuation.definition.extglob.shell");
          return col + 1;
        }
        return initial(col, m);
      case C.Group:
        if (ch === "}") {
          stack.pop();
          emit(ch, c.meta, "punctuation.definition.group.shell");
          return col + 1;
        }
        return initial(col, m);
      case C.Block: {
        // `fi` / `done` after `^`, `&`, `;` or a space
        if (l.startsWith(c.end, col) && (col === 0 || /[&;\s]/.test(l[col - 1]!))) {
          const after = l[col + c.end.length];
          if (after === undefined || /[&;\s]/.test(after) || (c.end === "done" && after === ")")) {
            stack.pop();
            emit(
              c.end,
              c.meta,
              c.end === "fi" ? "keyword.control.fi.shell" : "keyword.control.shell",
            );
            return col + c.end.length;
          }
        }
        return initial(col, m);
      }
      case C.Function: {
        // the body: `{ … }`, `( … )`, or anything else (then the function ends after a `)` / `}`)
        if (col > 0 && /[)}]/.test(l[col - 1]!) && !atAnchor(c, col)) {
          stack.pop();
          return col;
        }
        if (atAnchor(c, col) && /[\t\n ]/.test(ch)) {
          plain(ch, m);
          c.col++;
          return col + 1;
        }
        if (ch === "{" || ch === "(") {
          const body = join(c.meta, "meta.function.body.shell");
          emit(
            ch,
            body,
            "punctuation.definition.group.shell punctuation.section.function.definition.shell",
          );
          const b = ctx(C.FunctionBody, body, "");
          b.end = ch === "{" ? "}" : ")";
          stack.push(b);
          return col + 1;
        }
        return initial(col, m);
      }
      case C.FunctionBody:
        if (ch === c.end) {
          stack.pop();
          emit(
            ch,
            c.meta,
            "punctuation.definition.group.shell punctuation.section.function.definition.shell",
          );
          return col + 1;
        }
        return initial(col, m);
      case C.Array: {
        if (ch === ")") {
          stack.pop();
          emit(ch, c.meta, "punctuation.definition.array.shell");
          return col + 1;
        }
        const n = comment(col, m);
        if (n) return n;
        const a = sticky(/((?<!\w)[-0-9A-Za-z_]+(?!\w))(=)/y, col);
        if (a) {
          emit(a[1]!, m, "variable.other.assignment.array.shell entity.other.attribute-name.shell");
          emit("=", m, "keyword.operator.assignment.shell punctuation.definition.assignment.shell");
          return col + a[0].length;
        }
        const b = sticky(/(\[)(.+?)(\])(=)/y, col);
        if (b) {
          emit("[", m, "punctuation.definition.bracket.named-array.shell");
          emit(b[2]!, m, "string.unquoted.shell entity.other.attribute-name.bracket.shell");
          emit("]", m, "punctuation.definition.bracket.named-array.shell");
          emit("=", m, "punctuation.definition.assignment.shell");
          return col + b[0].length;
        }
        const k = normal(col, m, true);
        if (k) return k;
        return simpleUnquoted(col, m);
      }
      case C.Case:
        return caseStep(c, col, m);
      case C.CasePattern: {
        if (/^esac\b/.test(l.slice(col, col + 5)) && (col === 0 || /\W/.test(l[col - 1]!))) {
          stack.pop();
          return col;
        }
        if (ch === ")") {
          stack.pop();
          emit(ch, c.meta, "keyword.operator.pattern.case.shell");
          return col + 1;
        }
        return casePattern(col, m);
      }
      case C.CaseGroup:
        if (ch === ")") {
          stack.pop();
          emit(
            ch,
            c.meta,
            "punctuation.definition.group.shell punctuation.definition.regex.group.shell",
          );
          return col + 1;
        }
        return casePattern(col, m);
      case C.CaseBody: {
        if (l.startsWith(";;", col)) {
          stack.pop();
          emit(";;", c.meta, "punctuation.terminator.statement.case.shell");
          return col + 2;
        }
        if (/^esac\b/.test(l.slice(col, col + 5)) && (col === 0 || /\W/.test(l[col - 1]!))) {
          stack.pop();
          return col;
        }
        return typical(col, m) || initial(col, m);
      }
      case C.Alias: {
        if (ch === " " || ch === "\t" || ch === "\n") {
          stack.pop();
          return col;
        }
        const sep = separator(col, c.meta);
        if (sep) {
          stack.pop();
          return sep;
        }
        return normal(col, m) || (plain(ch, m), col + 1);
      }
    }
    switch (c.kind) {
      case C.Statement:
        return typical(col, m) || (plain(ch, m), col + 1);
      case C.Command:
        return commandStep(c, col, m);
      case C.Assignment:
        return assignmentStep(c, col, m);
      case C.Modified: {
        const o = sticky(/(?<!\w)-\w+\b/y, col);
        if (o)
          return (
            emit(o[0], m, "string.unquoted.argument.shell constant.other.option.shell"),
            col + o[0].length
          );
        const a = arrayValue(col, m);
        if (a) return a;
        const v = sticky(
          /((?<!\w)[-0-9A-Za-z_]+(?!\w))(?:(\[)((?:\$?(?<!\w)[-0-9A-Za-z_]+(?!\w)|@)|\*|(-?\d+))(\]))?(?:(=)|(\+=)|(-=))?/y,
          col,
        );
        if (v) {
          emit(v[1]!, m, "variable.other.assignment.shell");
          let k = col + v[1]!.length;
          if (v[2]) {
            emit("[", m, "punctuation.definition.array.access.shell");
            emit(
              v[3]!,
              m,
              v[4]
                ? "constant.numeric.shell constant.numeric.integer.shell"
                : "variable.other.assignment.shell",
            );
            emit("]", m, "punctuation.definition.array.access.shell");
            k += 2 + v[3]!.length;
          }
          const op = v[6] ?? v[7] ?? v[8];
          if (op) {
            emit(
              op,
              m,
              op === "="
                ? "keyword.operator.assignment.shell"
                : "keyword.operator.assignment.compound.shell",
            );
            k += op.length;
            const num = sticky(NUMBER, k);
            if (num) {
              emit(num[0], m, numberScope(num));
              k += num[0].length;
            }
          }
          return k;
        }
        return normal(col, m) || (plain(ch, m), col + 1);
      }
      case C.Env:
        return commandStep(c, col, m);
      case C.For: {
        if (c.end === "in") {
          const n = string(col, m) || simpleUnquoted(col, m) || normal(col, m);
          if (n) return n;
        } else {
          const n = arithmeticDouble(col, m) || normal(col, m);
          if (n) return n;
        }
        plain(ch, m);
        return col + 1;
      }
      case C.While: {
        if (ch === "\\" && l[col + 1] === "\n")
          return (emit(ch, m, "constant.character.escape.line-continuation.shell"), col + 1);
        const mo = sticky(MATH_OP, col);
        if (mo && mo[0])
          return (emit(mo[0], m, "keyword.operator.arithmetic.shell"), col + mo[0].length);
        const n = option(col, m) || simpleUnquoted(col, m) || normal(col, m) || string(col, m);
        if (n) return n;
        plain(ch, m);
        return col + 1;
      }
    }
    return initial(col, m);
  }

  function numberScope(num: RegExpExecArray): string {
    for (let k = 1; k <= 6; k++) if (num[k]) return NUMBER_SCOPES[k]!;
    return "";
  }

  function escape(col: number, m: string, len: number): number {
    emit(l.slice(col, col + len), m, "constant.character.escape.shell");
    return col + len;
  }

  /** The grammar's `initial_context` rules at `col`. */
  function initial(col: number, m: string): number {
    const ch = l[col]!;
    if (ch === " " || ch === "\t") {
      // a run of blanks: the rules that take leading blanks are tried at its start only (they'd
      // match from any column of it alike), and a statement may start one blank after a keyword
      const n =
        comment(col, m) ||
        assignment(col, m) ||
        functionDef(col, m) ||
        alias(col, m) ||
        statement(col, m);
      if (n) return n;
      const k = blank[col]!;
      if (
        k > col + 1 &&
        /(?:until|while|elif|else|then|do|if)$/.test(l.slice(Math.max(0, col - 5), col))
      ) {
        plain(ch, m);
        return col + 1;
      }
      plain(l.slice(col, k), m);
      return k;
    }
    let n =
      comment(col, m) ||
      pipeline(col, m) ||
      separator(col, m) ||
      logicalStart(col, m, true) ||
      assignment(col, m) ||
      caseStart(col, m) ||
      forStart(col, m) ||
      loop(col, m) ||
      functionDef(col, m);
    if (n) return n;
    if (ch === "\\" && l[col + 1] === "\n")
      return (emit(ch, m, "constant.character.escape.line-continuation.shell"), col + 1);
    n =
      arithmeticDouble(col, m) ||
      miscRanges(col, m) ||
      variable(col, m) ||
      interpolation(col, m) ||
      heredoc(col, m) ||
      herestring(col, m) ||
      redirection(col, m) ||
      pathname(col, m) ||
      floatingKeyword(col, m) ||
      alias(col, m) ||
      statement(col, m) ||
      string(col, m) ||
      support(col, m);
    if (n) return n;
    plain(ch, m);
    return col + 1;
  }

  /** `typical_statements` at `col` (0 if none matches). */
  function typical(col: number, m: string): number {
    const n =
      assignment(col, m) ||
      caseStart(col, m) ||
      forStart(col, m) ||
      whileStatement(col, m) ||
      functionDef(col, m) ||
      command(col, m);
    if (n) return n;
    if (l[col] === "\\" && l[col + 1] === "\n")
      return (emit("\\", m, "constant.character.escape.line-continuation.shell"), col + 1);
    return arithmeticDouble(col, m) || normal(col, m);
  }

  /** `normal_context` at `col` (0 if none matches). */
  function normal(col: number, m: string, noParen = false): number {
    const n =
      comment(col, m) ||
      pipeline(col, m) ||
      separator(col, m) ||
      miscRanges(col, m) ||
      boolean(col, m) ||
      redirectNumber(col, m) ||
      numeric(col, m) ||
      string(col, m) ||
      variable(col, m) ||
      interpolation(col, m) ||
      heredoc(col, m) ||
      herestring(col, m) ||
      redirection(col, m) ||
      pathname(col, m) ||
      floatingKeyword(col, m) ||
      support(col, m);
    if (n) return n;
    if (!noParen && l[col] === "(") return paren(col, m);
    return 0;
  }

  function optionContext(col: number, m: string): number {
    const n =
      miscRanges(col, m) ||
      string(col, m) ||
      variable(col, m) ||
      interpolation(col, m) ||
      heredoc(col, m) ||
      herestring(col, m) ||
      redirection(col, m) ||
      pathname(col, m) ||
      floatingKeyword(col, m) ||
      support(col, m);
    if (n) return n;
    plain(l[col]!, m);
    return col + 1;
  }

  function comment(col: number, m: string): number {
    if (col > 0 && l[col] !== " " && l[col] !== "\t") return 0;
    const k = blank[col]!;
    if (l[k] !== "#") return 0;
    plain(l.slice(col, k), m);
    const body = l.endsWith("\n") ? l.slice(k, -1) : l.slice(k);
    if (body.startsWith("#!")) {
      emit(
        "#!",
        m,
        "comment.line.number-sign.shell meta.shebang.shell punctuation.definition.comment.shebang.shell",
      );
      emit(body.slice(2), m, "comment.line.number-sign.shell meta.shebang.shell");
    } else {
      emit("#", m, "comment.line.number-sign.shell punctuation.definition.comment.shell");
      emit(body.slice(1), m, "comment.line.number-sign.shell");
    }
    return k + body.length;
  }

  function pipeline(col: number, m: string): number {
    const ch = l[col];
    if (ch === "!" || ch === "|") return (emit(ch, m, "keyword.operator.pipe.shell"), col + 1);
    if (
      l.startsWith("time", col) &&
      (col === 0 || /[&;\s]/.test(l[col - 1]!)) &&
      /^(?:[&;\s]|$)/.test(l.slice(col + 4, col + 5))
    )
      return (emit("time", m, "keyword.other.shell"), col + 4);
    return 0;
  }

  function separator(col: number, m: string): number {
    const ch = l[col];
    if (ch === ";")
      return (emit(";", m, "punctuation.terminator.statement.semicolon.shell"), col + 1);
    if (ch === "&" && l[col + 1] === "&")
      return (emit("&&", m, "punctuation.separator.statement.and.shell"), col + 2);
    if (ch === "|" && l[col + 1] === "|")
      return (emit("||", m, "punctuation.separator.statement.or.shell"), col + 2);
    if (ch === "&")
      return (emit("&", m, "punctuation.separator.statement.background.shell"), col + 1);
    return 0;
  }

  /** `[[` / `[` (the double first when `doubleFirst`). */
  function logicalStart(col: number, m: string, doubleFirst: boolean): number {
    if (l[col] !== "[") return 0;
    const double = doubleFirst && l[col + 1] === "[";
    const meta = join(m, "meta.scope.logical-expression.shell");
    const open = double ? "[[" : "[";
    emit(open, meta, "punctuation.definition.logical-expression.shell");
    const c = ctx(C.Logical, meta, "", col + open.length);
    c.end = double ? "]]" : "]";
    stack.push(c);
    return col + open.length;
  }

  function logical(col: number, m: string): number {
    const ch = l[col]!;
    if (l.startsWith("=~", col))
      return (emit("=~", m, "keyword.operator.logical.regex.shell"), col + 2);
    if (ch === "(") {
      const meta = join(m, "meta.arithmetic.shell");
      emit("(", meta, "punctuation.section.arithmetic.single.shell");
      const c = ctx(C.Arithmetic, meta, "");
      c.end = ")";
      stack.push(c);
      return col + 1;
    }
    const op = sticky(/=[=~]?|!=?|[<>]|&&|\|\|/y, col);
    if (op) return (emit(op[0], m, "keyword.operator.logical.shell"), col + op[0].length);
    const t = sticky(/(?<!\S)-(?:nt|ot|ef|eq|ne|l[et]|g[et]|[GLNOSa-hknopr-uwxz])\b/y, col);
    if (t) return (emit(t[0], m, "keyword.operator.logical.shell"), col + t[0].length);
    const n =
      logicalStart(col, m, false) ||
      comment(col, m) ||
      boolean(col, m) ||
      redirectNumber(col, m) ||
      numeric(col, m) ||
      pipeline(col, m) ||
      separator(col, m) ||
      string(col, m) ||
      variable(col, m) ||
      interpolation(col, m) ||
      heredoc(col, m) ||
      herestring(col, m) ||
      pathname(col, m) ||
      floatingKeyword(col, m) ||
      support(col, m);
    if (n) return n;
    plain(ch, m);
    return col + 1;
  }

  function assignment(col: number, m: string): number {
    return arrayValue(col, m) || modified(col, m) || normalAssignment(col, m);
  }

  function arrayValue(col: number, m: string): number {
    const a = sticky(ASSIGN, col);
    if (!a) return 0;
    let k = col + a[0].length;
    const sp = sticky(/[\t ]*\(/y, k);
    if (!sp) return 0;
    assignHead(a, m);
    plain(sp[0].slice(0, -1), m);
    emit("(", m, "punctuation.definition.array.shell");
    stack.push(ctx(C.Array, m, ""));
    k += sp[0].length;
    return k;
  }

  function assignHead(a: RegExpExecArray, m: string): void {
    const lead = blanks(a[0]);
    plain(a[0].slice(0, lead), m);
    emit(a[1]!, m, "variable.other.assignment.shell");
    if (a[2]) {
      emit("[", m, "punctuation.definition.array.access.shell");
      emit(
        a[3]!,
        m,
        a[4]
          ? "constant.numeric.shell constant.numeric.integer.shell"
          : "variable.other.assignment.shell",
      );
      emit("]", m, "punctuation.definition.array.access.shell");
    }
    const op = a[6] ?? a[7] ?? a[8]!;
    emit(
      op,
      m,
      op === "="
        ? "keyword.operator.assignment.shell"
        : "keyword.operator.assignment.compound.shell",
    );
  }

  function modified(col: number, m: string): number {
    const w = sticky(/(?<=^|[\t &;])(readonly|declare|typeset|export|local)(?=[\t &;]|$)/my, col);
    if (!w) return 0;
    const meta = join(m, "meta.statement.shell meta.expression.assignment.modified.shell");
    emit(w[1]!, meta, "storage.modifier." + w[1] + ".shell");
    stack.push(ctx(C.Modified, meta, ""));
    return col + w[0].length;
  }

  function normalAssignment(col: number, m: string): number {
    const a = sticky(ASSIGN, col);
    if (!a) return 0;
    const meta = join(m, "meta.expression.assignment.shell");
    assignHead(a, meta);
    stack.push(ctx(C.Assignment, meta, ""));
    return col + a[0].length;
  }

  function assignmentStep(c: Ctx, col: number, m: string): number {
    const ch = l[col]!;
    const n = comment(col, m) || string(col, m) || normalAssignment(col, m);
    if (n) return n;
    // the command after the assignments
    if (
      col > 0 &&
      (l[col - 1] === " " || l[col - 1] === "\t") &&
      ch !== " " &&
      ch !== "\t" &&
      !/^\w+=/.test(l.slice(col, col + 64))
    ) {
      const meta = join(c.meta, "meta.statement.command.env.shell");
      const e = ctx(C.Env, meta, "", col);
      stack.push(e);
      return col;
    }
    const s = simpleUnquoted(col, m);
    if (s) return s;
    return normal(col, m) || (plain(ch, m), col + 1);
  }

  function simpleUnquoted(col: number, m: string): number {
    const ch = l[col]!;
    if (/[\t\n "$&-);<>\\`|]/.test(ch)) return 0;
    emit(ch, m, "string.unquoted.shell");
    return col + 1;
  }

  function caseStart(col: number, m: string): number {
    if (!l.startsWith("case", col) || (col > 0 && /\w/.test(l[col - 1]!))) return 0;
    const r = sticky(/\b(case)\b([\t ]*)(.+?)([\t ]*)\b(in)\b/y, col);
    if (!r) return 0;
    const meta = join(m, "meta.case.shell");
    emit("case", meta, "keyword.control.case.shell");
    plain(r[2]!, meta);
    // the subject, as code (on its own)
    sub(r[3]!, col + 4 + r[2]!.length, meta);
    plain(r[4]!, meta);
    emit("in", meta, "keyword.control.in.shell");
    stack.push(ctx(C.Case, meta, ""));
    return col + r[0].length;
  }

  /** Scopes `text` (at `at` in the line) with `initial_context`, on its own. */
  function sub(text: string, at: number, m: string): void {
    // the text on its own line, after a few characters of the real one (for lookbehinds); a rule
    // of its own on the stack, so what it opens is closed at its end
    const savedLine = l;
    const savedBlank = blank;
    const keep = Math.min(at, 16);
    blank = new Int32Array(1);
    setLine(savedLine.slice(at - keep, at) + text);
    const base = stack.length;
    stack.push(ctx(C.Initial, m, ""));
    let col = keep;
    let guard = 0;
    while (col < l.length) {
      const next = Math.max(step(col), col);
      if (next <= col) {
        if (++guard > 4) {
          plain(l[col]!, metaOf(top()));
          col++;
          guard = 0;
        }
      } else {
        guard = 0;
        col = next;
      }
    }
    flush();
    stack.length = base;
    l = savedLine;
    blank = savedBlank;
  }

  function caseStep(c: Ctx, col: number, m: string): number {
    const ch = l[col]!;
    if (
      l.startsWith("esac", col) &&
      (col === 0 || /\W/.test(l[col - 1]!)) &&
      !/\w/.test(l[col + 4] ?? "")
    ) {
      stack.pop();
      emit("esac", c.meta, "keyword.control.esac.shell");
      return col + 4;
    }
    const n = comment(col, m);
    if (n) return n;
    const d = sticky(/([\t ]*)(\* *\))/y, col);
    if (d) {
      plain(d[1]!, m);
      emit(d[2]!, m, "keyword.operator.pattern.case.default.shell");
      return col + d[0].length;
    }
    if (l[col - 1] === ")" && col > 0) {
      stack.push(ctx(C.CaseBody, join(m, "meta.case.entry.body.shell"), ""));
      return col;
    }
    const k = blank[col]!;
    if (!(
      k >= l.length ||
      l[k] === "\n" ||
      (l.startsWith("esac", k) && !/\w/.test(l[k + 4] ?? ""))
    )) {
      stack.push(ctx(C.CasePattern, join(m, "meta.case.entry.pattern.shell"), ""));
      return col;
    }
    plain(ch, m);
    return col + 1;
  }

  function casePattern(col: number, m: string): number {
    const ch = l[col]!;
    switch (ch) {
      case "*":
        return (
          emit(
            ch,
            m,
            "variable.language.special.quantifier.star.shell keyword.operator.quantifier.star.shell punctuation.definition.arbitrary-repetition.shell punctuation.definition.regex.arbitrary-repetition.shell",
          ),
          col + 1
        );
      case "+":
        return (
          emit(
            ch,
            m,
            "variable.language.special.quantifier.plus.shell keyword.operator.quantifier.plus.shell punctuation.definition.arbitrary-repetition.shell punctuation.definition.regex.arbitrary-repetition.shell",
          ),
          col + 1
        );
      case "?":
        return (
          emit(
            ch,
            m,
            "variable.language.special.quantifier.question.shell keyword.operator.quantifier.question.shell punctuation.definition.arbitrary-repetition.shell punctuation.definition.regex.arbitrary-repetition.shell",
          ),
          col + 1
        );
      case "@":
        return (
          emit(
            ch,
            m,
            "variable.language.special.at.shell keyword.operator.at.shell punctuation.definition.regex.at.shell",
          ),
          col + 1
        );
      case "|":
        return (
          emit(
            ch,
            m,
            "keyword.operator.orvariable.language.special.or.shell keyword.operator.alternation.ruby.shell punctuation.definition.regex.alternation.shell punctuation.separator.regex.alternation.shell",
          ),
          col + 1
        );
      case "\\":
        if (col + 1 < l.length) return escape(col, m, 2);
        break;
      case "(": {
        if (/(?:\tin| in|[\t ]|;;)$/.test(l.slice(Math.max(0, col - 3), col)))
          return (emit(ch, m, "keyword.operator.pattern.case.shell"), col + 1);
        if (col > 0 && /\S/.test(l[col - 1]!)) {
          const meta = join(m, "meta.parenthese.shell");
          emit(
            ch,
            meta,
            "punctuation.definition.group.shell punctuation.definition.regex.group.shell",
          );
          stack.push(ctx(C.CaseGroup, meta, ""));
          return col + 1;
        }
        break;
      }
      case "[": {
        const close = l.indexOf("]", col + 1);
        const e = close < 0 ? l.length : close;
        const cls = join(m, "string.regexp.character-class.shell");
        emit("[", cls, "punctuation.definition.character-class.shell");
        for (let k = col + 1; k < e; k++) {
          if (l[k] === "\\" && k + 1 < e) {
            emit(l.slice(k, k + 2), cls, "constant.character.escape.shell");
            k++;
          } else plain(l[k]!, cls);
        }
        if (close >= 0) emit("]", cls, "punctuation.definition.character-class.shell");
        return close < 0 ? l.length : close + 1;
      }
    }
    const s = string(col, m);
    if (s) return s;
    if (!/[\t\n )*?@[|]/.test(ch))
      return (emit(ch, m, "string.unquoted.pattern.shell string.regexp.unquoted.shell"), col + 1);
    plain(ch, m);
    return col + 1;
  }

  function forStart(col: number, m: string): number {
    if (
      !l.startsWith("for", col) ||
      (col > 0 && /\w/.test(l[col - 1]!)) ||
      /\w/.test(l[col + 3] ?? "")
    )
      return 0;
    const r = sticky(/(for)([\t ]*)((?<!\w)[-0-9A-Za-z_]+(?!\w))([\t ]*)\b(in)\b/y, col);
    if (r) {
      const meta = join(m, "meta.for.in.shell");
      emit("for", meta, "keyword.control.for.shell");
      plain(r[2]!, meta);
      emit(r[3]!, meta, "variable.other.for.shell");
      plain(r[4]!, meta);
      emit("in", meta, "keyword.control.in.shell");
      const c = ctx(C.For, meta, "");
      c.end = "in";
      stack.push(c);
      return col + r[0].length;
    }
    const meta = join(m, "meta.for.shell");
    emit("for", meta, "keyword.control.for.shell");
    stack.push(ctx(C.For, meta, ""));
    return col + 3;
  }

  /** `loop`: `while`/`until … done`, `select … done`, `if … fi` (for's is never reached). */
  function loop(col: number, m: string): number {
    if (col > 0 && !/[&;\s]/.test(l[col - 1]!)) return 0;
    const w = sticky(/(while|until|if)(?=[&;\s]|$)/y, col);
    if (w) {
      const isIf = w[1] === "if";
      const meta = join(m, isIf ? "meta.scope.if-block.shell" : "meta.scope.while-loop.shell");
      emit(w[1]!, meta, isIf ? "keyword.control.if.shell" : "keyword.control.shell");
      const c = ctx(C.Block, meta, "");
      c.end = isIf ? "fi" : "done";
      stack.push(c);
      return col + w[1]!.length;
    }
    const s = sticky(/(select)(\s+)((?:[^\\\s]|\\.)+)(?=[&;\s]|$)/y, col);
    if (s) {
      const meta = join(m, "meta.scope.select-block.shell");
      emit("select", meta, "keyword.control.shell");
      plain(s[2]!, meta);
      emit(s[3]!, meta, "variable.other.loop.shell");
      const c = ctx(C.Block, meta, "");
      c.end = "done";
      stack.push(c);
      return col + s[0].length;
    }
    return 0;
  }

  function whileStatement(col: number, m: string): number {
    if (
      !l.startsWith("while", col) ||
      (col > 0 && /\w/.test(l[col - 1]!)) ||
      /\w/.test(l[col + 5] ?? "")
    )
      return 0;
    const meta = join(m, "meta.while.shell");
    emit("while", meta, "keyword.control.while.shell");
    stack.push(ctx(C.While, meta, ""));
    return col + 5;
  }

  function functionDef(col: number, m: string): number {
    const f = sticky(FUNCTION_DEF, col);
    if (!f) return 0;
    const meta = join(m, "meta.function.shell");
    const lead = blanks(f[0]);
    plain(l.slice(col, col + lead), meta);
    if (f[1]) {
      emit("function", meta, "storage.type.function.shell");
      plain(f[2]!, meta);
      emit(f[3]!, meta, "entity.name.function.shell");
      if (f[5]) {
        plain(f[4]!, meta);
        emit("(", meta, "punctuation.definition.arguments.shell");
        plain(f[6]!, meta);
        emit(")", meta, "punctuation.definition.arguments.shell");
      }
    } else {
      emit(f[8]!, meta, "entity.name.function.shell");
      plain(f[9]!, meta);
      emit("(", meta, "punctuation.definition.arguments.shell");
      plain(f[11]!, meta);
      emit(")", meta, "punctuation.definition.arguments.shell");
    }
    stack.push(ctx(C.Function, meta, "", col + f[0].length));
    return col + f[0].length;
  }

  function arithmeticDouble(col: number, m: string): number {
    if (!l.startsWith("((", col)) return 0;
    const meta = join(m, "meta.arithmetic.shell");
    emit("((", meta, "punctuation.section.arithmetic.double.shell");
    const c = ctx(C.Arithmetic, meta, "");
    c.end = "))";
    stack.push(c);
    return col + 2;
  }

  function math(col: number, m: string): number {
    const n = variable(col, m);
    if (n) return n;
    const op = sticky(MATH_OP, col);
    if (op && op[0])
      return (emit(op[0], m, "keyword.operator.arithmetic.shell"), col + op[0].length);
    for (const [re, scope] of [
      [/0[Xx][0-9A-Fa-f]+/y, "constant.numeric.hex.shell"],
      [/;/y, "punctuation.separator.semicolon.range"],
      [/0\d+/y, "constant.numeric.octal.shell"],
      [/\d{1,2}#[0-9@-Z_a-z]+/y, "constant.numeric.other.shell"],
      [/\d+/y, "constant.numeric.integer.shell"],
      [/(?<!\w)[0-9A-Za-z_]+(?!\w)/y, "variable.other.normal.shell"],
    ] as const) {
      const r = sticky(re, col);
      if (r) return (emit(r[0], m, scope), col + r[0].length);
    }
    const s = string(col, m);
    if (s) return s;
    plain(l[col]!, m);
    return col + 1;
  }

  function miscRanges(col: number, m: string): number {
    const ch = l[col];
    if (ch === "[") return logicalStart(col, m, false);
    if (ch === "$" && l[col + 1] === "(") return subshell(col, m);
    if (
      ch === "{" &&
      (col === 0 || l[col - 1] === " " || l[col - 1] === "\t") &&
      !/[$\w]/.test(l[col + 1] ?? "")
    ) {
      const meta = join(m, "meta.scope.group.shell");
      emit("{", meta, "punctuation.definition.group.shell");
      stack.push(ctx(C.Group, meta, ""));
      return col + 1;
    }
    return 0;
  }

  function subshell(col: number, m: string): number {
    const meta = join(m, "meta.scope.subshell");
    emit("$(", meta, "punctuation.definition.subshell.single.shell");
    stack.push(ctx(C.Subshell, meta, ""));
    return col + 2;
  }

  function paren(col: number, m: string): number {
    const meta = join(m, "meta.parenthese.group.shell");
    emit("(", meta, "punctuation.section.parenthese.shell");
    stack.push(ctx(C.Paren, meta, ""));
    return col + 1;
  }

  function boolean(col: number, m: string): number {
    const b = sticky(/\b(?:true|false)\b/y, col);
    if (!b) return 0;
    emit(b[0], m, "constant.language." + b[0] + ".shell");
    return col + b[0].length;
  }

  function redirectNumber(col: number, m: string): number {
    if (col === 0 || (l[col - 1] !== " " && l[col - 1] !== "\t")) return 0;
    const r = sticky(/(\d+)(?=>)/y, col);
    if (!r) return 0;
    const d = r[1]!;
    emit(
      d,
      m,
      d === "1"
        ? "keyword.operator.redirect.stdout.shell"
        : d === "2"
          ? "keyword.operator.redirect.stderr.shell"
          : "keyword.operator.redirect." + d + ".shell",
    );
    return col + d.length;
  }

  function numeric(col: number, m: string): number {
    const c = l.charCodeAt(col);
    if (!((c >= 0x30 && c <= 0x39) || c === 0x2d)) return 0;
    const r = sticky(NUMBER, col);
    if (!r) return 0;
    emit(r[0], m, numberScope(r));
    return col + r[0].length;
  }

  function string(col: number, m: string): number {
    const ch = l[col];
    if (ch === "\\" && col + 1 < l.length) return escape(col, m, 2);
    if (ch === "'") {
      const meta = join(m, "string.quoted.single.shell");
      emit("'", meta, "punctuation.definition.string.begin.shell");
      stack.push(ctx(C.Single, meta, ""));
      return col + 1;
    }
    if (ch === '"' || (ch === "$" && l[col + 1] === '"')) {
      const meta = join(m, "string.quoted.double.shell");
      const open = ch === "$" ? '$"' : '"';
      emit(open, meta, "punctuation.definition.string.begin.shell");
      stack.push(ctx(C.Double, meta, ""));
      return col + open.length;
    }
    if (ch === "$" && l[col + 1] === "'") {
      const meta = join(m, "string.quoted.single.dollar.shell");
      emit("$'", meta, "punctuation.definition.string.begin.shell");
      const c = ctx(C.Single, meta, "");
      c.end = "$";
      stack.push(c);
      return col + 2;
    }
    return 0;
  }

  function variable(col: number, m: string): number {
    if (l[col] !== "$") return 0;
    const n = l[col + 1];
    if (n === undefined) return 0;
    if (n === "@" && !/\w/.test(l[col + 2] ?? "")) {
      emit("$", m, "punctuation.definition.variable.shell variable.parameter.positional.all.shell");
      emit("@", m, "variable.parameter.positional.all.shell");
      return col + 2;
    }
    if (/[0-9]/.test(n) && !/\w/.test(l[col + 2] ?? "")) {
      emit("$", m, "punctuation.definition.variable.shell variable.parameter.positional.shell");
      emit(n, m, "variable.parameter.positional.shell");
      return col + 2;
    }
    if (/[-!#$*0?_]/.test(n) && !/\w/.test(l[col + 2] ?? "")) {
      emit("$", m, "punctuation.definition.variable.shell variable.language.special.shell");
      emit(n, m, "variable.language.special.shell");
      return col + 2;
    }
    if (n === "{") {
      const positional = /^\{[\t ]*\d/.test(l.slice(col + 1, col + 8));
      const p = positional ? " variable.parameter.positional.shell" : "";
      emit("$", m, "punctuation.definition.variable.shell" + p);
      emit(
        "{",
        m,
        "punctuation.section.bracket.curly.variable.begin.shell punctuation.definition.variable.shell" +
          p,
      );
      const c = ctx(C.Expansion, m, "meta.parameter-expansion");
      c.end = p;
      stack.push(c);
      return col + 2;
    }
    const w = sticky(/\$(\w+)(?!\w)/y, col);
    if (w) {
      emit("$", m, "punctuation.definition.variable.shell variable.other.normal.shell");
      emit(w[1]!, m, "variable.other.normal.shell");
      return col + w[0].length;
    }
    return 0;
  }

  function expansion(c: Ctx, col: number, m: string): number {
    const ch = l[col]!;
    if (ch === "}") {
      stack.pop();
      emit(
        "}",
        c.meta,
        "punctuation.section.bracket.curly.variable.end.shell punctuation.definition.variable.shell" +
          c.end,
      );
      return col + 1;
    }
    const se = sticky(SPECIAL_EXPANSION, col);
    if (se) return (emit(se[0], m, "keyword.operator.expansion.shell"), col + se[0].length);
    if (ch === "[") {
      const a = sticky(/(\[)([^\][]+)(\])/y, col);
      if (a) {
        emit("[", m, "punctuation.section.array.shell");
        sub2(a[2]!, col + 1, m);
        emit("]", m, "punctuation.section.array.shell");
        return col + a[0].length;
      }
    }
    if (c.end) {
      const d = sticky(/[0-9]+/y, col);
      if (d) return (emit(d[0], m, "variable.parameter.positional.shell"), col + d[0].length);
    }
    const w = sticky(/(?<!\w)[-0-9A-Za-z_]+(?!\w)/y, col);
    if (w) return (emit(w[0], m, "variable.other.normal.shell"), col + w[0].length);
    const n = variable(col, m) || string(col, m);
    if (n) return n;
    plain(ch, m);
    return col + 1;
  }

  /** An array index in `${a[…]}`: expansion operators, strings, variables. */
  function sub2(text: string, at: number, m: string): void {
    let k = 0;
    while (k < text.length) {
      const col = at + k;
      const se = sticky(SPECIAL_EXPANSION, col);
      if (se && se.index === col && col + se[0].length <= at + text.length) {
        emit(se[0], m, "keyword.operator.expansion.shell");
        k += se[0].length;
        continue;
      }
      if (text[k] === "$") {
        const w = /^\$(\w+)/.exec(text.slice(k));
        if (w) {
          emit("$", m, "punctuation.definition.variable.shell variable.other.normal.shell");
          emit(w[1]!, m, "variable.other.normal.shell");
          k += w[0].length;
          continue;
        }
      }
      plain(text[k]!, m);
      k++;
    }
  }

  function interpolation(col: number, m: string): number {
    if (l[col] === "$" && l[col + 1] === "(") return subshell(col, m);
    if (l[col] === "`") {
      const meta = join(m, "string.interpolated.backtick.shell");
      emit("`", meta, "punctuation.definition.evaluation.backticks.shell");
      stack.push(ctx(C.Backtick, meta, ""));
      return col + 1;
    }
    return 0;
  }

  function heredoc(col: number, m: string): number {
    if (l[col] !== "<" || l[col + 1] !== "<") return 0;
    const q = sticky(HEREDOC_QUOTED, col);
    if (q) {
      const indent = q[1] === "<<-";
      const id = q[5]!;
      emit(q[1]!, m, "keyword.operator.heredoc.shell");
      plain(q[2]!, m);
      emit(q[3]!, m, "punctuation.definition.string.heredoc.quote.shell");
      plain(q[4]!, m);
      emit(id, m, "punctuation.definition.string.heredoc.delimiter.shell");
      emit(q[6]!, m, "punctuation.definition.string.heredoc.quote.shell");
      const restAt = col + q[0].length - q[7]!.length;
      if (q[7]) sub(q[7], restAt, m);
      const c = ctx(
        C.Heredoc,
        m,
        "string.quoted.heredoc." + (indent ? "indent." : "no-indent.") + id,
      );
      c.endRe = new RegExp("^" + (indent ? "\\t*" : "") + escapeRe(id) + "(?=[&;\\s]|$)");
      c.endScope = indent
        ? "punctuation.definition.string.heredoc." + id + ".shell"
        : "punctuation.definition.string.heredoc.delimiter.shell";
      c.end = "quoted";
      stack.push(c);
      return col + q[0].length;
    }
    const p = sticky(HEREDOC_PLAIN, col);
    if (p) {
      const indent = p[1] === "<<-";
      const id = p[3]!;
      emit(p[1]!, m, "keyword.operator.heredoc.shell");
      plain(p[2]!, m);
      emit(id, m, "punctuation.definition.string.heredoc.delimiter.shell");
      const restAt = col + p[0].length - p[4]!.length;
      if (p[4]) sub(p[4], restAt, m);
      const c = ctx(
        C.Heredoc,
        m,
        "string.unquoted.heredoc." + (indent ? "indent." : "no-indent.") + id,
      );
      c.endRe = new RegExp("^" + (indent ? "\\t*" : "") + escapeRe(id) + "(?=[&;\\s]|$)");
      c.endScope = "punctuation.definition.string.heredoc.delimiter.shell";
      c.end = "plain";
      stack.push(c);
      return col + p[0].length;
    }
    return 0;
  }

  function herestring(col: number, m: string): number {
    if (!l.startsWith("<<<", col)) return 0;
    const h = sticky(/(<<<)(\s*)(['"])/y, col);
    if (h) {
      const meta = join(m, "meta.herestring.shell");
      const kind = h[3] === "'" ? "single" : "double";
      emit("<<<", meta, "keyword.operator.herestring.shell");
      plain(h[2]!, meta);
      emit(
        h[3]!,
        meta,
        "string.quoted." + kind + ".shell punctuation.definition.string.begin.shell",
      );
      const c = ctx(C.Herestring, meta, "string.quoted." + kind + ".shell");
      c.end = h[3]!;
      stack.push(c);
      return col + h[0].length;
    }
    const u = sticky(/(<<<)(\s*)((?:[^)\\\s]|\\.)+)/y, col);
    if (u) {
      const meta = join(m, "meta.herestring.shell");
      emit("<<<", meta, "keyword.operator.herestring.shell");
      plain(u[2]!, meta);
      sub(u[3]!, col + 3 + u[2]!.length, join(meta, "string.unquoted.herestring.shell"));
      return col + u[0].length;
    }
    return 0;
  }

  function redirection(col: number, m: string): number {
    const ch = l[col];
    if ((ch === "<" || ch === ">") && l[col + 1] === "(") {
      const meta = join(m, "string.interpolated.process-substitution.shell");
      emit(ch + "(", meta, "punctuation.definition.string.begin.shell");
      stack.push(ctx(C.Process, meta, ""));
      return col + 2;
    }
    const c = l.charCodeAt(col);
    if (ch !== "&" && ch !== "<" && ch !== ">" && !(c >= 0x30 && c <= 0x39)) return 0;
    const r = sticky(REDIRECT, col);
    if (!r || !r[0]) return 0;
    emit(r[0], m, "keyword.operator.redirect.shell");
    return col + r[0].length;
  }

  function pathname(col: number, m: string): number {
    const ch = l[col];
    if (ch === "~" && (col === 0 || /[:=\s]/.test(l[col - 1]!)))
      return (emit("~", m, "keyword.operator.tilde.shell"), col + 1);
    if (
      (ch === "!" || ch === "*" || ch === "+" || ch === "?" || ch === "@") &&
      l[col + 1] === "("
    ) {
      const meta = join(m, "meta.structure.extglob.shell");
      emit(ch, meta, "keyword.operator.extglob.shell");
      emit("(", meta, "punctuation.definition.extglob.shell");
      stack.push(ctx(C.Extglob, meta, ""));
      return col + 2;
    }
    if (ch === "*" || ch === "?") return (emit(ch, m, "keyword.operator.glob.shell"), col + 1);
    return 0;
  }

  function floatingKeyword(col: number, m: string): number {
    if (col > 0 && !/[\t &;]/.test(l[col - 1]!)) return 0;
    const k = sticky(/(?:then|elif|else|done|end|do|if|fi)(?=[\t &;]|$)/my, col);
    if (!k) return 0;
    emit(k[0], m, "keyword.control." + k[0] + ".shell");
    return col + k[0].length;
  }

  function support(col: number, m: string): number {
    const ch = l[col];
    if (
      (ch === "." || ch === ":") &&
      (col === 0 || /[&;\s]/.test(l[col - 1]!)) &&
      /^(?:[&;\s]|$)/.test(l.slice(col + 1, col + 2))
    )
      return (emit(ch, m, "support.function.builtin.shell"), col + 1);
    return 0;
  }

  function alias(col: number, m: string): number {
    const a = sticky(
      /([\t ]*)(alias)([\t ]*)((?:(?<!\w)-\w+\b[\t ]*)*)([\t ]*)((?<!\w)[-0-9A-Za-z_]+(?!\w))(?:(\[)((?:\$?(?<!\w)[-0-9A-Za-z_]+(?!\w)|@)|\*|(-?\d+))(\]))?(?:(=)|(\+=)|(-=))/y,
      col,
    );
    if (!a) return 0;
    const meta = join(m, "meta.expression.assignment.alias.shell");
    plain(a[1]!, meta);
    emit("alias", meta, "storage.type.alias.shell");
    plain(a[3]!, meta);
    if (a[4]) {
      for (const p of a[4].split(/(\s+)/)) {
        if (/^-\w+$/.test(p))
          emit(p, meta, "string.unquoted.argument.shell constant.other.option.shell");
        else plain(p, meta);
      }
    }
    plain(a[5]!, meta);
    emit(a[6]!, meta, "variable.other.assignment.shell");
    if (a[7]) {
      emit("[", meta, "punctuation.definition.array.access.shell");
      emit(
        a[8]!,
        meta,
        a[9]
          ? "constant.numeric.shell constant.numeric.integer.shell"
          : "variable.other.assignment.shell",
      );
      emit("]", meta, "punctuation.definition.array.access.shell");
    }
    const op = a[11] ?? a[12] ?? a[13]!;
    emit(
      op,
      meta,
      op === "="
        ? "keyword.operator.assignment.shell"
        : "keyword.operator.assignment.compound.shell",
    );
    stack.push(ctx(C.Alias, meta, ""));
    return col + a[0].length;
  }

  /** `normal_statement`'s begin at `col`. */
  function statement(col: number, m: string): number {
    const atStart = col === 0 || /[!&(;`{|]/.test(l[col - 1]!);
    if (!atStart) {
      // after `then `, `do `, `if `, … (the keyword, then one space)
      const pre = /(?:until|while|elif|else|then|do|if) $/.exec(l.slice(Math.max(0, col - 6), col));
      if (!pre) return 0;
      const kw = col - pre[0].length;
      if (kw > 0 && l[kw - 1] !== " " && l[kw - 1] !== "\t") return 0;
    }
    let k = col;
    while (l[k] === " " || l[k] === "\t") k++;
    if (col === 0 && (l[k] === "\n" || k >= l.length)) return 0;
    if (RESERVED.test(l.slice(k, k + 10))) return 0;
    const meta = join(m, "meta.statement.shell");
    if (statementEnd(k)) {
      if (k === col) {
        // pushed and popped without advancing: the grammar engine gives up on the line's rest
        plain(l.slice(col), m);
        return l.length;
      }
      plain(l.slice(col, k), meta);
      return k;
    }
    plain(l.slice(col, k), meta);
    stack.push(ctx(C.Statement, meta, "", k));
    return k === 0 ? PUSHED_AT_0 : k;
  }

  /** `command_statement`'s begin at `col`. */
  function command(col: number, m: string): number {
    let k = col;
    while (l[k] === " " || l[k] === "\t") k++;
    const ch = l[k];
    if (ch === undefined || /[\n!#&()<>[{|\t ;]/.test(ch)) return 0;
    if (RESERVED_CMD.test(l.slice(k, k + 11))) return 0;
    if (ch === "\\" && /^\\\n?$/.test(l.slice(k))) return 0;
    const meta = join(m, "meta.statement.command.shell");
    plain(l.slice(col, k), meta);
    const c = ctx(C.Command, meta, "", k);
    stack.push(c);
    stack.push(ctx(C.CommandName, join(meta, "meta.statement.command.name.shell"), "", k));
    return k === 0 ? PUSHED_AT_0 : k;
  }

  function commandStep(c: Ctx, col: number, m: string): number {
    const ch = l[col]!;
    if (c.kind === C.Env && !c.end) {
      c.end = "named";
      stack.push(ctx(C.CommandName, join(m, "meta.statement.command.name.shell"), "", col));
      return col;
    }
    if (ch === "\\" && l[col + 1] === "\n")
      return (emit(ch, m, "constant.character.escape.line-continuation.shell"), col + 1);
    const o = option(col, m);
    if (o) return o;
    const a = sticky(/[\t ]+(?![\n#&(\[|]|$|;)/my, col);
    if (a) {
      const meta = join(m, "meta.argument.shell");
      plain(a[0], meta);
      stack.push(ctx(C.Argument, meta, "", col + a[0].length));
      return col + a[0].length;
    }
    const s = string(col, m) || heredoc(col, m);
    if (s) return s;
    plain(ch, m);
    return col + 1;
  }

  function option(col: number, m: string): number {
    const o = sticky(/([\t ]+)(-)(?![\n!#&()<>[{|]|$|[\t ;])/my, col);
    if (!o) return 0;
    plain(o[1]!, m);
    emit("-", m, "string.unquoted.argument.shell constant.other.option.dash.shell");
    stack.push(ctx(C.Option, m, "string.unquoted.argument constant.other.option"));
    return col + o[0].length;
  }

  function commandName(c: Ctx, col: number, m: string): number {
    const ch = l[col]!;
    const before = l[col - 1];
    if (col === 0 || !/\w/.test(before!)) {
      const k = sticky(/(?:continue|return|break)(?!\w)/y, col);
      if (k)
        return (emit(k[0], m, S_CMD + " keyword.control." + k[0] + ".shell"), col + k[0].length);
      const b = BUILTIN.exec(l.slice(col, col + 12));
      if (b) return (emit(b[0], m, S_CMD + " support.function.builtin.shell"), col + b[0].length);
    }
    const v = variable(col, m);
    if (v) return v;
    if ((col === 0 || !/\w/.test(before!)) && (atAnchor(c, col) || /["')}]/.test(before ?? ""))) {
      const n = sticky(COMMAND_NAME, col);
      if (n) return (emit(n[0], m, S_CMD), col + n[0].length);
    }
    if (
      (ch === '"' || ch === "'" || (ch === "$" && /["']/.test(l[col + 1] ?? ""))) &&
      (atAnchor(c, col) || !/[\t\n #&;{|]/.test(before ?? ""))
    ) {
      // a quoted command name
      const dollar = ch === "$" ? 1 : 0;
      const q = l[col + dollar]!;
      const kind = q === '"' ? "double" : "single";
      if (dollar)
        emit(
          "$",
          m,
          "meta.statement.command.name.quoted.shell punctuation.definition.string.shell " + S_CMD,
        );
      emit(
        q,
        m,
        "meta.statement.command.name.quoted.shell string.quoted." +
          kind +
          ".shell punctuation.definition.string.begin.shell " +
          S_CMD,
      );
      // its continuation, up to the closing quote
      const q2 = ctx(
        C.QuotedName,
        m,
        "meta.statement.command.name.continuation string.quoted." +
          kind +
          " entity.name.function.call entity.name.command",
      );
      q2.end = q;
      stack.push(q2);
      return col + dollar + 1;
    }
    if (ch === "\\" && l[col + 1] === "\n")
      return (emit(ch, m, "constant.character.escape.line-continuation.shell"), col + 1);
    const s = simpleUnquoted(col, m);
    if (s) return s;
    plain(ch, m);
    return col + 1;
  }

  function unquotedArgument(col: number, u: RegExpExecArray, m: string): number {
    const word = u[1]!;
    const at = col + u[0].length - word.length;
    plain(l.slice(col, at), m);
    const s = join(m, "string.unquoted.argument.shell");
    // inside: `*`, numbers, true / false
    const num = sticky(NUMBER, at);
    if (num && num[0].length === word.length) {
      emit(word, s, numberScope(num));
      return at + word.length;
    }
    let k = 0;
    while (k < word.length) {
      const ch = word[k]!;
      if (ch === "*") {
        emit("*", s, "variable.language.special.wildcard.shell");
        k++;
        continue;
      }
      if (k > 0 && "= ([{".includes(word[k - 1]!)) {
        const nm = sticky(NUMBER, at + k);
        if (nm && at + k + nm[0].length <= at + word.length) {
          emit(nm[0], s, numberScope(nm));
          k += nm[0].length;
          continue;
        }
      }
      const tf = /^(true|false)(?!\w)/.exec(word.slice(k));
      if (tf && (at + k === 0 || !/\w/.test(l[at + k - 1]!))) {
        emit(tf[1]!, s, "constant.language." + tf[1] + ".shell");
        k += tf[1]!.length;
        continue;
      }
      let e = k + 1;
      while (e < word.length && word[e] !== "*" && !/[tf=([{]/.test(word[e]!)) e++;
      if (e < word.length && /[=([{]/.test(word[e]!)) e++;
      plain(word.slice(k, e), s);
      k = e;
    }
    return at + word.length;
  }
  for (let start = 0; start < src.length; lineNo++) {
    const nl = src.indexOf("\n", start);
    const end = nl < 0 ? src.length : nl + 1;
    setLine(src.slice(start, end));
    let col = 0;
    let guard = 0;
    while (col < l.length) {
      const next = Math.max(step(col), col);
      if (next <= col) {
        // a rule that took nothing twice at the same place: move on (as the grammar engine does)
        if (++guard > 4) {
          plain(l[col]!, metaOf(top()));
          col++;
          guard = 0;
        }
      } else {
        guard = 0;
        col = next;
      }
    }
    flush();
    start = end;
  }
};

/** The length of the spaces and tabs `s` starts with (not other white space: the grammar's `[\t ]*`). */
function blanks(s: string): number {
  let k = 0;
  while (s[k] === " " || s[k] === "\t") k++;
  return k;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
