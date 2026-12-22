// Dev-only: regexes of Shiki's grammars replaced at generation time (gen-grammar.ts) by equivalent
// ones that don't backtrack far: each the same match, with the same captures the rule reads, on
// every text, checked against Oniguruma by scripts/textmate/check-patches.ts (exhaustively on short
// texts, at every position of corpus lines, fuzz strings and the slow texts) and by
// check-grammars.ts (the grammar's scopes, exactly as before). A patch applies only where the rule
// still has its original source: when Shiki's grammar changes, the patch is reported as stale and
// skipped (gen-grammar.ts exits with an error; check the new source, then update or drop the patch).
// Each patch is listed in the grammar's licence record (licenses.ts: `modifications`) and so in
// LICENSE-THIRD-PARTY.md.

export interface RegexPatch {
  /** The grammar (its id in the manifest). */
  grammar: string;
  /** The rule: its path in the grammar's JSON, `/`-separated (`repository/name/patterns/0`). */
  rule: string;
  /** Which of the rule's regexes. */
  key: "match" | "begin" | "end" | "while";
  /** Oniguruma's source as the grammar has it. */
  original: string;
  /** The source it is replaced by. */
  replacement: string;
  /** Why (for the licence record: "rule …'s regex rewritten to match the same, <reason>"). */
  reason: string;
  /** Pieces of text for check-patches.ts: all texts of up to `exhaustive` pieces, random longer ones. */
  pieces: string[];
  exhaustive: number;
  /** Slow texts (a unit repeated) for check-patches.ts, compared while the original is fast enough. */
  slow: string[];
}

// PureScript's string with `::` in parentheses: `\((.*?)("(?:C|E…)*(::|∷)(C|E…)*")`, C a printable
// ASCII character but `\`, E an escape (`\NUL`…, `\o17`, `\x1f`, `^@`…). Every `(` tries every `"`
// after it, and from each the first repeat runs to the line's end and gives back one character at
// a time looking for `::`, the second as much again for a `"` (`"` and `:` are C): on `"("("(…` with
// no `::` Shiki takes 1.7 s at 1000 characters, 13 s at 2000. The escapes overlap (`^\` is an escape
// and `^` then `\…`), so the repeats also split some texts many ways.
//
// What the original finds. Its repeats are greedy: of the ways they can match, the one that goes
// furthest wins (a repeat's first alternative that leads to a match is taken, and each alternative
// reaches every position past it that the others reach: an escape's text is C characters but for
// its `\`, which the escape takes; `^\` followed by backslashes reaches the end of the run whichever
// way they pair). So from a `"`, the string's characters reach R: positions up to b, the first one
// no way of reading them passes (a character not printable ASCII, `∷`, a `\` without an escape, the
// line's end). Group 2 is then the `"`, up to the last `"` reachable after `∷` if `∷` is at b and
// one is (the furthest `∷`/`::`), else up to the last `"` in R after its first `::`. Group 1 is the
// text up to the first `"` that has one of these: and if a `"` at q has none, no `"` in its R has
// (their R is the end of q's, its `"`s and `::`s a part of q's), so the next to try is past b.
//
// The patch reads the string as deterministic tokens: C (a string character but `^`), `^` with the
// backslashes after it, an escape (its longest form: `\SOH`, not `\SO` and `H`). They reach the
// same positions as the original's repeats where a `"`, `:` or `∷` can be, and stop at the same b.
// Read forward only (SKIP: to b, atomically; SKIP_A: to the first `::`), or with backtracking
// (BACK, for the last `"`: it gives back one token at a time, never splits one, as each is the only
// way to read its text). So from each `"` the string is read a few times, and a `"` that fails
// skips its R (`"SKIP`): each `(` reads the line about three times. Groups 3–12 (each escape's last
// text, the `::`) aren't read by the rule (its captures are 1 and 2): the patch has none.
const PS_C = String.raw`[ -\[\]_-~]`;
const PS_C_COLON = String.raw`[ -9;-\[\]_-~]`;
const PS_NAMES = String.raw`NUL|SOH|STX|ETX|EOT|ENQ|ACK|BEL|BS|HT|LF|VT|FF|CR|SO|SI|DLE|DC1|DC2|DC3|DC4|NAK|SYN|ETB|CAN|EM|SUB|ESC|FS|GS|RS|US|SP|DEL`;
const PS_E = String.raw`\\(?:${PS_NAMES}|["\&'\\abfnrtv]|o[0-7]+|x\h+)`;
// (given back, an escape has no shorter form: `SO` not before `H`, all its digits)
const PS_E_ONE = String.raw`\\(?:${PS_NAMES.replace("|SO|", "|SO(?!H)|")}|["\&'\\abfnrtv]|o[0-7]+(?![0-7])|x\h+(?!\h))`;
const PS_SKIP = String.raw`(?>${PS_C}*(?:(?:\^\\*|${PS_E})${PS_C}*)*)`;
const PS_SKIP_A = String.raw`(?>${PS_C_COLON}*(?:(?::(?!:)|\^\\*|${PS_E})${PS_C_COLON}*)*)`;
const PS_BACK = String.raw`${PS_C}*(?:(?:\^\\*(?!\\)|${PS_E_ONE})${PS_C}*)*`;

export const REGEX_PATCHES: RegexPatch[] = [
  {
    grammar: "purescript",
    rule: "repository/string_double_colon_parens/patterns/0",
    key: "match",
    original: String.raw`\((.*?)("(?:[ -\[\]-~]|(\\(?:NUL|SOH|STX|ETX|EOT|ENQ|ACK|BEL|BS|HT|LF|VT|FF|CR|SO|SI|DLE|DC1|DC2|DC3|DC4|NAK|SYN|ETB|CAN|EM|SUB|ESC|FS|GS|RS|US|SP|DEL|["\&'\\abfnrtv]))|(\\o[0-7]+)|(\\x\h+)|(\^[@-_]))*(::|∷)([ -\[\]-~]|(\\(?:NUL|SOH|STX|ETX|EOT|ENQ|ACK|BEL|BS|HT|LF|VT|FF|CR|SO|SI|DLE|DC1|DC2|DC3|DC4|NAK|SYN|ETB|CAN|EM|SUB|ESC|FS|GS|RS|US|SP|DEL|["\&'\\abfnrtv]))|(\\o[0-7]+)|(\\x\h+)|(\^[@-_]))*")`,
    replacement: String.raw`\(((?:[^"\n]|"${PS_SKIP})*?)("(?:${PS_SKIP}∷${PS_BACK}"|${PS_SKIP_A}::${PS_BACK}"))`,
    reason:
      'without catastrophic backtracking (a string with `::` in parentheses: Shiki takes seconds on a line of nested `"(`)',
    pieces: [
      "(",
      '"',
      ":",
      "::",
      "∷",
      "\\",
      "^",
      "\\o1",
      "7",
      "x",
      "NUL",
      "SO",
      "H",
      "@",
      "a",
      " ",
      ")",
      "é",
      "\n",
    ],
    exhaustive: 4,
    slow: ['"(', "(", '("', '"(::', '(":: ', '"(\\', '"(^\\', "\\o7", "^@"],
  },
  // Slim's inline text: `([^#<]|\\#|\\<)*\n`, the text up to the last line break before which each
  // `#` and `<` has a `\` before it. A `\` is read either way by the original (on its own, or with
  // the `#` or `<` after it); the patch reads it with the `#` or `<` where one follows, the only way
  // that goes on: one way to read each text, linear backtracking to the line break. (Group 1, the
  // last character read, isn't read by the rule.) Not catastrophic, but on a line longer than the
  // engine's window it fails at every position, after reading to the window's end: about 3x faster.
  {
    grammar: "slim",
    rule: "repository/inline-text/patterns/2",
    key: "match",
    original: String.raw`([^#<]|\\#|\\<)*\n`,
    replacement: String.raw`[^#<\\]*(?:\\[#<]?[^#<\\]*)*\n`,
    reason: "reading each text one way (inline text: faster on long lines)",
    pieces: ["a", "/", "#", "<", "\\", "\n", " ", "é"],
    exhaustive: 6,
    slow: ["a/b ", "\\", "\\#", "a\\<", "#"],
  },
];

/** A patch's place, for messages. */
export const where = (p: RegexPatch) => `${p.grammar} ${p.rule} (${p.key})`;

/**
 * `g` (a grammar in vscode-textmate's JSON form) with the patches for grammar `name` applied, the
 * objects on each patched rule's path copied (the rest shared). A patch whose rule isn't there or
 * no longer has the original source is skipped and returned in `stale`.
 */
export function applyRegexPatches(
  name: string,
  g: any,
  patches: readonly RegexPatch[] = REGEX_PATCHES,
): { grammar: any; applied: RegexPatch[]; stale: string[] } {
  const applied: RegexPatch[] = [];
  const stale: string[] = [];
  let out = g;
  for (const p of patches) {
    if (p.grammar !== name) continue;
    const keys = p.rule.split("/");
    let rule = out;
    for (const k of keys) rule = rule?.[k];
    if (!rule || typeof rule !== "object") {
      stale.push(`${where(p)}: no such rule`);
      continue;
    }
    if (rule[p.key] !== p.original) {
      stale.push(
        `${where(p)}: the source changed: ${JSON.stringify(String(rule[p.key])).slice(0, 200)}`,
      );
      continue;
    }
    // (copied along the path: the grammar itself stays as Shiki has it)
    const root = Array.isArray(out) ? [...out] : { ...out };
    let parent: any = root;
    for (const k of keys.slice(0, -1)) {
      const v = parent[k];
      parent = parent[k] = Array.isArray(v) ? [...v] : { ...v };
    }
    const last = keys[keys.length - 1]!;
    parent[last] = { ...parent[last], [p.key]: p.replacement };
    out = root;
    applied.push(p);
  }
  return { grammar: out, applied, stale };
}
