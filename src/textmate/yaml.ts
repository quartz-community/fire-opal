// YAML's TextMate scopes, as VS Code's (and Shiki's) YAML grammar gives them. The grammar keeps
// no block structure: keys, plain scalars (strings), typed scalars, flow collections, block
// scalars and comments are recognized on each line, so this scoper reads the stream's text and
// follows the grammar line by line (Prism's YAML tokens leave plain scalars untokenized), with a
// stack for flow collections and multi-line quoted strings. Linear: every step moves forward, and
// the lookaheads stop at the line's end.
import type { Emitter, Scoper } from "./emit";

const BLOCK = 0;
const FLOW_SEQ = 1;
const FLOW_MAP = 2;
const FLOW_PAIR = 3; // after `:` in a flow collection
const FLOW_VALUE = 4;
const FLOW_EXPLICIT = 5; // `? …` in a flow collection
const BLOCK_EXPLICIT = 6; // `? …` in a block
const DOUBLE = 7;
const SINGLE = 8;
const BLOCK_SCALAR = 9; // after `|` / `>`: waiting for the first indented line
const BLOCK_TEXT = 10; // its lines

interface Frame {
  kind: number;
  meta: string;
  /** A block scalar's indentation. */
  indent: string;
}

/** The typed scalars (null, booleans, numbers, timestamps, `=`, `<<`), whole: up to where a plain
 * scalar would end (out of / in flow collections). */
const TYPE_RE =
  "(?:(null|Null|NULL|~)|([Yy]|yes|Yes|YES|[Nn]|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)|([-+]?0b[01_]+|[-+]?0[0-7_]+|[-+]?(?:0|[1-9][0-9_]*)|[-+]?0x[_0-9a-fA-F]+|[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+)|([-+]?(?:[0-9][0-9_]*)?\\.[.0-9]*(?:[Ee][-+][0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\\.[0-9_]*|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))|(\\d{4}-\\d{2}-\\d{2}|\\d{4}-\\d{1,2}-\\d{1,2}(?:[Tt]|[\\t ]+)\\d{1,2}:\\d{2}:\\d{2}(?:\\.\\d*)?(?:[\\t ]*Z|[-+]\\d{1,2}(?::\\d{1,2})?)?)|(=)|(<<))";
const END_OUT = "[\\t ]*(?:\\r?\\n|$)|[\\t ]+#|[\\t ]*:(?:[\\t \\r\\n]|$)";
const TYPES_OUT = new RegExp(TYPE_RE + "(?=" + END_OUT + ")", "y");
const TYPES_IN = new RegExp(
  TYPE_RE + "(?=" + END_OUT + "|[\\t ]*:[\\],\\[{}]|[\\t ]*[\\],\\[{}])",
  "y",
);
const TYPE_SCOPES = [
  "",
  "constant.language.null.yaml",
  "constant.language.boolean.yaml",
  "constant.numeric.integer.yaml",
  "constant.numeric.float.yaml",
  "constant.other.timestamp.yaml",
  "constant.language.value.yaml",
  "constant.language.merge.yaml",
];
const ESCAPE = /\\(?:[ "/0LN\\_abefnprtv]|x\d\d|u\d{4}|U\d{8})/y;
const TAG =
  /!(?:<(?:%[0-9a-fA-F]{2}|[\]!#$&-;=?-[_a-z~])+>|(?:[-0-9A-Za-z]*!)?(?:%[0-9a-fA-F]{2}|[#$&-+\--;=?-Z_a-z~])+|)(?=[\t ]|$)/my;

const isBlank = (c: number) => c === 32 || c === 9;
const isWs = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === -1;
/** Characters a plain scalar can't start with (`-`, `:` and `?` can, before a non-space). */
const INDICATORS = "-]!\"#%&'*,:>?@[`{|}";
const FLOW = "],[{}";

export const yaml: Scoper = (segs, out) => {
  let text = "";
  for (const s of segs) text += s.text;
  scanYaml(text, out);
};

/** Scopes YAML `text` into `out`. */
export function scanYaml(text: string, out: Emitter): void {
  const n = text.length;
  const base = out.meta;
  const stack: Frame[] = [{ kind: BLOCK, meta: base, indent: "" }];
  const metas = new Map<string, string>();
  let p = 0;
  let eolCache = -1;

  const code = (i: number) => (i < n ? text.charCodeAt(i) : -1);
  const eol = (i: number) => {
    if (eolCache < i) {
      eolCache = text.indexOf("\n", i);
      if (eolCache < 0) eolCache = n;
    }
    return eolCache;
  };
  const take = (len: number, scope = "") => {
    out.emit(text.slice(p, p + len), scope);
    p += len;
  };
  const top = () => stack[stack.length - 1]!;
  const push = (kind: number, meta: string, indent = "") => {
    const parent = top().meta;
    let m = parent;
    if (meta) {
      const key = parent + "\n" + meta;
      m = metas.get(key) ?? (parent ? parent + " " + meta : meta);
      metas.set(key, m);
    }
    stack.push({ kind, meta: m, indent });
    out.meta = m;
  };
  const pop = () => {
    stack.pop();
    out.meta = top().meta;
  };
  const atLineStart = (i: number) => i === 0 || text.charCodeAt(i - 1) === 10;

  /** `(?=\s*$|\s+#|\s*:(\s|$))` at `i` (and, in flow, `|\s*:[],\[{}]|\s*[],\[{}]`). */
  function plainEnds(i: number, flow: boolean): boolean {
    let j = i;
    while (isBlank(code(j))) j++;
    const c = code(j);
    if (c === 10 || c === -1 || c === 13) return true;
    if (c === 0x23 && j > i) return true;
    if (c === 0x3a) {
      const d = code(j + 1);
      if (isWs(d)) return true;
      if (flow && FLOW.includes(String.fromCharCode(d))) return true;
    }
    return flow && FLOW.includes(String.fromCharCode(c));
  }

  /** Where a plain scalar from `i` ends. */
  function plainEnd(i: number, flow: boolean): number {
    const end = eol(i);
    let j = i + 1;
    while (j < end) {
      const c = text.charCodeAt(j);
      if (isBlank(c)) {
        // a run of blanks: the scalar ends before it, or goes on after it
        let k = j;
        while (k < end && isBlank(text.charCodeAt(k))) k++;
        if (plainEnds(j, flow)) return j;
        j = k;
        continue;
      }
      if (plainEnds(j, flow)) return j;
      j++;
    }
    return j;
  }

  /** Whether a plain scalar starts at `i` (`[^indicators\s]|[-:?]\S`, `[-:?][^],\[{}\s]` in flow). */
  function plainStarts(i: number, flow: boolean): boolean {
    const c = code(i);
    if (isWs(c)) return false;
    if (!INDICATORS.includes(String.fromCharCode(c))) return true;
    if (c !== 0x2d && c !== 0x3a && c !== 0x3f) return false;
    const d = code(i + 1);
    return !isWs(d) && !(flow && FLOW.includes(String.fromCharCode(d)));
  }

  /** A typed scalar at `p`, ending where a plain scalar would: its length and scope. */
  function typed(flow: boolean): [number, string] | undefined {
    const re = flow ? TYPES_IN : TYPES_OUT;
    re.lastIndex = p;
    const m = re.exec(text);
    if (!m) return undefined;
    for (let g = 1; g <= 7; g++) if (m[g] !== undefined) return [m[0].length, TYPE_SCOPES[g]!];
    return undefined;
  }

  /**
   * An implicit key from `i`: the `:` (followed by a space or the line's end) it ends at, with no
   * ` #` before it; -1 if none.
   */
  function keyColon(i: number, flow: boolean): number {
    if (!plainStarts(i, flow)) return -1;
    const end = eol(i);
    for (let j = i + 1; j < end; j++) {
      const c = text.charCodeAt(j);
      if (isBlank(c)) {
        let k = j;
        while (k < end && isBlank(text.charCodeAt(k))) k++;
        if (k < end && text.charCodeAt(k) === 0x23) return -1;
        if (k < end && text.charCodeAt(k) === 0x3a && isWs(code(k + 1))) return k;
        j = k - 1;
        continue;
      }
      if (c === 0x3a) {
        const d = code(j + 1);
        if (isWs(d)) return j;
        if (flow && FLOW.includes(String.fromCharCode(d))) return -1;
        continue;
      }
      if (flow && FLOW.includes(String.fromCharCode(c))) return -1;
    }
    return -1;
  }

  function comment(): boolean {
    if (code(p) !== 0x23) return false;
    if (!(atLineStart(p) || isBlank(code(p - 1)))) return false;
    // `#\p{print}*$`: no control characters on the rest of the line
    const end = eol(p);
    for (let j = p + 1; j < end; j++) {
      const c = text.charCodeAt(j);
      if (c < 0x20 || c === 0x7f) return false;
    }
    take(1, "comment.line.number-sign.yaml punctuation.definition.comment.yaml");
    if (end > p) take(end - p, "comment.line.number-sign.yaml");
    return true;
  }

  /** `&anchor` and `!tag` (`meta.property.yaml`). */
  function property(): boolean {
    const c = code(p);
    if (c !== 0x26 && c !== 0x21) return false;
    const meta = out.meta;
    out.meta = meta ? meta + " meta.property.yaml" : "meta.property.yaml";
    if (c === 0x26) {
      let j = p + 1;
      while (j < n && !isWs(text.charCodeAt(j)) && !"],/[{}".includes(text[j]!)) j++;
      if (j > p + 1) {
        take(1, "keyword.control.property.anchor.yaml punctuation.definition.anchor.yaml");
        take(j - p, "entity.name.type.anchor.yaml");
        let k = p;
        while (k < n && !isWs(text.charCodeAt(k))) k++;
        if (k > p) take(k - p, "invalid.illegal.character.anchor.yaml");
        out.meta = meta;
        return true;
      }
    } else {
      TAG.lastIndex = p;
      const m = TAG.exec(text);
      if (m) {
        take(m[0].length, "storage.type.tag-handle.yaml");
        out.meta = meta;
        return true;
      }
    }
    let k = p;
    while (k < n && !isWs(text.charCodeAt(k))) k++;
    take(k - p, "invalid.illegal.tag-handle.yaml");
    out.meta = meta;
    return true;
  }

  function alias(): boolean {
    if (code(p) !== 0x2a) return false;
    let j = p + 1;
    while (j < n && !isWs(text.charCodeAt(j)) && !"],/[{}".includes(text[j]!)) j++;
    if (j === p + 1) return false;
    take(1, "keyword.control.flow.alias.yaml punctuation.definition.alias.yaml");
    take(j - p, "variable.other.alias.yaml");
    let k = p;
    while (k < n && !isWs(text.charCodeAt(k)) && !"],}".includes(text[k]!)) k++;
    if (k > p) {
      while (k < n && !isWs(text.charCodeAt(k))) k++;
      take(k - p, "invalid.illegal.character.anchor.yaml");
    }
    return true;
  }

  /** A flow node's scalars and collections; whether one started. */
  function flowNode(flow: boolean): boolean {
    if (comment() || property() || alias()) return true;
    const c = code(p);
    if (c === 0x5b) {
      push(FLOW_SEQ, "meta.flow-sequence.yaml");
      take(1, "punctuation.definition.sequence.begin.yaml");
      return true;
    }
    if (c === 0x7b) {
      push(FLOW_MAP, "meta.flow-mapping.yaml");
      take(1, "punctuation.definition.mapping.begin.yaml");
      return true;
    }
    if (c === 0x22) {
      push(DOUBLE, "string.quoted.double.yaml");
      take(1, "punctuation.definition.string.begin.yaml");
      return true;
    }
    if (c === 0x27) {
      push(SINGLE, "string.quoted.single.yaml");
      take(1, "punctuation.definition.string.begin.yaml");
      return true;
    }
    if (flow && plainStarts(p, true)) {
      const t = typed(true);
      if (t) take(t[0], t[1]);
      else take(plainEnd(p, true) - p, "string.unquoted.plain.in.yaml");
      return true;
    }
    return false;
  }

  function block(f: Frame): void {
    if (comment() || property()) return;
    const c = code(p);
    if (c === 0x25 && atLineStart(p)) return directive();
    if (atLineStart(p) && (text.startsWith("---", p) || text.startsWith("...", p))) {
      take(3, c === 0x2d ? "entity.other.document.begin.yaml" : "entity.other.document.end.yaml");
      return;
    }
    if (c === 0x7c || c === 0x3e) return blockScalar(c);
    if (c === 0x2d && isWs(code(p + 1)))
      return take(1, "punctuation.definition.block.sequence.item.yaml");
    if (c === 0x3f) {
      push(BLOCK_EXPLICIT, "meta.block-mapping.yaml");
      take(1);
      return;
    }
    const colon = keyColon(p, false);
    if (colon >= 0) {
      let end = colon;
      while (isBlank(code(end - 1))) end--;
      const t = typedKey(end, false);
      if (t) take(end - p, t);
      else {
        take(1, "string.unquoted.plain.out.yaml entity.name.tag.yaml");
        if (end > p) take(end - p, "string.unquoted.plain.out.yaml entity.name.tag.yaml");
      }
      return;
    }
    if (c === 0x3a && isWs(code(p + 1))) {
      if (f.kind === BLOCK_EXPLICIT) {
        take(1, "punctuation.separator.key-value.mapping.yaml");
        pop();
        return;
      }
      return take(1, "punctuation.separator.key-value.mapping.yaml");
    }
    if (plainStarts(p, false)) {
      const t = typed(false);
      if (t) return take(t[0], t[1]);
      return take(plainEnd(p, false) - p, "string.unquoted.plain.out.yaml");
    }
    if (flowNode(false)) return;
    plain();
  }

  /** A key that is a typed scalar (`true:`, `1:`): its scope, when the whole key is one. */
  function typedKey(end: number, flow: boolean): string | undefined {
    const t = typed(flow);
    return t && p + t[0] === end ? t[1] : undefined;
  }

  function plain(): void {
    const c = code(p);
    let j = p + 1;
    if (isBlank(c)) while (j < n && isBlank(text.charCodeAt(j))) j++;
    take(j - p);
  }

  function directive(): void {
    const meta = top().meta;
    out.meta = meta ? meta + " meta.directive.yaml" : "meta.directive.yaml";
    take(1, "punctuation.definition.directive.begin.yaml");
    // up to `(?=$|[\t ]+($|#))`
    const line = text.slice(p, eol(p));
    const end = p + line.search(/$|[\t ]+(?:$|#)/);
    let m: RegExpExecArray | null;
    if ((m = /^(YAML)([\t ]+)(\d+\.\d+)/.exec(line))) {
      take(4, "keyword.other.directive.yaml.yaml");
      take(m[2]!.length);
      take(m[3]!.length, "constant.numeric.yaml-version.yaml");
    } else if ((m = /^(\w+)(?:([\t ]+)(\w+)(?:([\t ]+)(\w+))?)?/.exec(line))) {
      const tag = m[1] === "TAG";
      take(
        m[1]!.length,
        tag ? "keyword.other.directive.tag.yaml" : "support.other.directive.reserved.yaml",
      );
      if (!tag && m[3]) {
        take(m[2]!.length);
        take(m[3].length, "string.unquoted.directive-name.yaml");
        if (m[5]) {
          take(m[4]!.length);
          take(m[5].length, "string.unquoted.directive-parameter.yaml");
        }
      }
    }
    while (p < end) {
      const c = code(p);
      let j = p + 1;
      const ws = isBlank(c);
      while (j < end && isBlank(text.charCodeAt(j)) === ws) j++;
      take(j - p, ws ? "" : "invalid.illegal.unrecognized.yaml");
    }
    out.meta = meta;
  }

  function blockScalar(c: number): void {
    take(
      1,
      c === 0x7c
        ? "keyword.control.flow.block-scalar.literal.yaml"
        : "keyword.control.flow.block-scalar.folded.yaml",
    );
    let d = code(p);
    if (d >= 0x31 && d <= 0x39) {
      take(1, "constant.numeric.indentation-indicator.yaml");
      d = code(p);
    }
    if (d === 0x2d || d === 0x2b) take(1, "storage.modifier.chomping-indicator.yaml");
    const end = eol(p);
    // the rest of the line: a comment, or invalid
    let j = p;
    while (j < end && isBlank(text.charCodeAt(j))) j++;
    if (j < end && text.charCodeAt(j) === 0x23 && j > p) {
      take(j - p);
      comment() || take(end - p, "invalid.illegal.expected-comment-or-newline.yaml");
    } else if (end > p) take(end - p, "invalid.illegal.expected-comment-or-newline.yaml");
    if (p < n) take(1); // the line break
    push(BLOCK_SCALAR, "");
  }

  /** A block scalar's lines (at a line's start). */
  function blockLines(f: Frame): void {
    const end = eol(p);
    if (f.kind === BLOCK_SCALAR) {
      const c = code(p);
      if (c === 10) return take(1);
      if (c !== 32) return pop();
      let j = p;
      while (code(j) === 32) j++;
      f.kind = BLOCK_TEXT;
      f.indent = text.slice(p, j);
    } else {
      let j = p;
      while (j < end && isWs(text.charCodeAt(j))) j++;
      if (j < end && !text.startsWith(f.indent, p)) return pop();
    }
    take(end - p, "string.unquoted.block.yaml");
    if (p < n) take(1);
  }

  function flowCollection(f: Frame): void {
    const c = code(p);
    if (f.kind === FLOW_SEQ && c === 0x5d) {
      take(1, "punctuation.definition.sequence.end.yaml");
      return pop();
    }
    if (f.kind === FLOW_MAP && c === 0x7d) {
      take(1, "punctuation.definition.mapping.end.yaml");
      return pop();
    }
    if (isWs(c)) return (plain(), void (c === 10 && take(0)));
    if (comment() || property()) return;
    if (c === 0x2c)
      return take(
        1,
        f.kind === FLOW_SEQ
          ? "punctuation.separator.sequence.yaml"
          : "punctuation.separator.mapping.yaml",
      );
    flowPair();
  }

  /** `#flow-pair` (and `#flow-node` after it). */
  function flowPair(): void {
    const c = code(p);
    if (c === 0x3f) {
      push(FLOW_EXPLICIT, "meta.flow-pair.explicit.yaml");
      take(1, "punctuation.definition.key-value.begin.yaml");
      return;
    }
    const colon = keyColon(p, true);
    if (colon >= 0) {
      let end = colon;
      while (isBlank(code(end - 1))) end--;
      const meta = out.meta;
      out.meta = meta ? meta + " meta.flow-pair.key.yaml" : "meta.flow-pair.key.yaml";
      const t = typedKey(end, true);
      if (t) take(end - p, t);
      else take(end - p, "string.unquoted.plain.in.yaml entity.name.tag.yaml");
      out.meta = meta;
      return;
    }
    if (flowNode(true)) return;
    if (c === 0x3a) {
      const d = code(p + 1);
      if (isWs(d) || FLOW.includes(String.fromCharCode(d))) {
        push(FLOW_PAIR, "meta.flow-pair.yaml");
        take(1, "punctuation.separator.key-value.mapping.yaml");
        if (!"],}".includes(String.fromCharCode(code(p))) || code(p) === -1)
          push(FLOW_VALUE, "meta.flow-pair.value.yaml");
        return;
      }
    }
    plainChar();
  }

  function plainChar(): void {
    const c = code(p);
    if (isWs(c)) return plain();
    take(c >= 0xd800 && c <= 0xdbff ? 2 : 1);
  }

  while (p < n) {
    const f = top();
    out.meta = f.meta;
    switch (f.kind) {
      case BLOCK:
      case BLOCK_EXPLICIT:
        if (isWs(code(p))) {
          if (f.kind === BLOCK_EXPLICIT && atLineStart(p)) {
            // `^ *(:)` ends it
            let j = p;
            while (code(j) === 32) j++;
            if (code(j) === 0x3a) {
              if (j > p) take(j - p);
              take(1, "punctuation.separator.key-value.mapping.yaml");
              pop();
              break;
            }
          }
          plain();
          if (code(p - 1) === 10 || code(p) === 10) {
            /* line breaks: nothing to do */
          }
          break;
        }
        if (f.kind === BLOCK_EXPLICIT && code(p) === 0x3f) {
          pop();
          break;
        }
        block(f);
        break;
      case FLOW_SEQ:
      case FLOW_MAP:
        flowCollection(f);
        break;
      case FLOW_PAIR:
      case FLOW_VALUE:
      case FLOW_EXPLICIT: {
        const c = code(p);
        if (c === 0x5d || c === 0x2c || c === 0x7d) {
          pop();
          break;
        }
        if (isWs(c)) {
          plain();
          if (c === 10) take(1);
          break;
        }
        if (f.kind === FLOW_EXPLICIT) {
          if (c === 0x3a && (isWs(code(p + 1)) || FLOW.includes(text[p + 1] ?? ""))) {
            take(1, "punctuation.separator.key-value.mapping.yaml");
            push(FLOW_VALUE, "meta.flow-pair.value.yaml");
            break;
          }
          flowPair();
          break;
        }
        if (!flowNode(true)) plainChar();
        break;
      }
      case DOUBLE: {
        const c = code(p);
        if (c === 0x22) {
          take(1, "punctuation.definition.string.end.yaml");
          pop();
          break;
        }
        if (c === 0x5c) {
          if (code(p + 1) === 10) {
            take(2, "constant.character.escape.double-quoted.newline.yaml");
            break;
          }
          ESCAPE.lastIndex = p;
          const m = ESCAPE.exec(text);
          if (m) {
            take(m[0].length, "constant.character.escape.yaml");
            break;
          }
          take(1);
          break;
        }
        let j = p + 1;
        while (j < n && text.charCodeAt(j) !== 0x22 && text.charCodeAt(j) !== 0x5c) j++;
        take(j - p);
        break;
      }
      case SINGLE: {
        const c = code(p);
        if (c === 0x27) {
          if (code(p + 1) === 0x27) {
            take(2, "constant.character.escape.single-quoted.yaml");
            break;
          }
          take(1, "punctuation.definition.string.end.yaml");
          pop();
          break;
        }
        let j = p + 1;
        while (j < n && text.charCodeAt(j) !== 0x27) j++;
        take(j - p);
        break;
      }
      default:
        blockLines(f);
    }
  }
  out.meta = base;
}
