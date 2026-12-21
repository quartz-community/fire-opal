// Rich tokens for SQL: what Prism's SQL grammar leaves as plain text.
//
//   FROM t a, s.u JOIN v             t, u, v: class-name (the tables a statement names)
//   INSERT INTO t, UPDATE t, CREATE TABLE IF NOT EXISTS t, REFERENCES t, CREATE VIEW v
//   WITH cte AS (…)                  cte: class-name
//   t.col, s.t.col                   col: property-access (a qualified name's last parts)
//   upper(x), FROM unnest(a)         upper, unnest: function (a call)
//   CREATE TABLE t (id INT, …)       id: property (a column's definition)
//
// Prism already has keywords (a long list, any case: many dialects' words), its own list of
// functions (`COUNT(`), strings (`"…"` too: quoted names are strings to it), variables (`@x`),
// numbers and comments: those stay as they are. Columns without a qualifier, aliases, the
// qualifier of `t.col` (a table or an alias), schemas, and every name where the statement is
// unclear stay plain: `SELECT … INTO v` (a variable or a table), `FROM` in a call's arguments
// (`EXTRACT(YEAR FROM d)`) or after `DISTINCT` (`IS DISTINCT FROM b`), `REVOKE … FROM role`,
// `ON DUPLICATE KEY UPDATE a = …`, a name a keyword ends the table list at.
//
// One pass over the units with a stack of parentheses (a call's arguments, a table's column
// definitions, other) and a small state for the table a keyword introduces. Every lookahead is
// the next units or a bracket's partner: linear.
import type { TokenStream } from "../core/token";
import {
  glued,
  ID,
  isPunct,
  type Lexicon,
  refiner,
  TOKEN,
  TokenKind,
  tokenOf,
  uncoloured,
  type Unit,
} from "./engine";

/** `[A-Za-z_][A-Za-z0-9_$]*`. */
const ASCII = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
  if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f) ASCII[c] = 3;
  else if ((c >= 0x30 && c <= 0x39) || c === 0x24) ASCII[c] = 2;
}

const LEXICON: Lexicon = {
  ascii: ASCII,
  hash: false,
  tokens: { comment: TokenKind.Space },
};

interface Frame {
  close: number;
  /** A call's arguments (after a name or one of Prism's functions). */
  call: boolean;
  /** `CREATE TABLE t (…)`: its column definitions; at one's start (after `(` or `,`). */
  columns: boolean;
  start: boolean;
}

const enum Expect {
  /** No table now. */
  None,
  /** A table's name (after `FROM`, `JOIN`, `INTO`, …; `IF NOT EXISTS` may come first). */
  Table,
  /** After a table in a `FROM` list: an alias, then `,` and another table. */
  Alias,
}

/** A keyword token's text, upper case ("" for any other unit). */
function kw(u: Unit | undefined): string {
  return u !== undefined && u.kind === TOKEN && u.type === "keyword" ? u.text.toUpperCase() : "";
}

/** Keywords before a name's `(` that make it no call (`INDEX idx (col)`, `AS v(a, b)`). */
const NOT_CALL = new Set([
  "INDEX",
  "KEY",
  "KEYS",
  "CONSTRAINT",
  "UNIQUE",
  "PRIMARY",
  "FOREIGN",
  "ON",
  "USING",
  "AS",
  "TABLE",
  "INTO",
  "VIEW",
  "REFERENCES",
  "TRIGGER",
]);

/** Keywords after which `UPDATE` starts a statement (else `ON UPDATE`, `FOR UPDATE`, …). */
const STATEMENT_BEFORE = new Set(["BEGIN", "THEN", "ELSE", "DO", "AS", "FOR EACH ROW", "LOOP"]);

/** Words before a table's name that Prism leaves plain: `FROM ONLY t`, `JOIN LATERAL f(x)`. */
function modifier(u: Unit, host: TokenStream): boolean {
  const s = host[u.at] as string;
  const len = u.end - u.offset;
  if (len !== 4 && len !== 7) return false;
  const w = s.slice(u.offset, u.end).toUpperCase();
  return w === "ONLY" || w === "LATERAL";
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const stack: Frame[] = [{ close: -1, call: false, columns: false, start: false }];
  let expect = Expect.None;
  /** The table's introducer allows a list (`FROM a, b`), at this depth. */
  let list = false;
  let listDepth = 0;
  /** `CREATE TABLE t`: the next `(` right after its name holds its column definitions. */
  let createTable = false;
  let columnsNext = -1;
  /** `CREATE INDEX i` / `CREATE TRIGGER x`: its `ON t` names a table. */
  let onTable = false;
  /** `REVOKE … FROM role`, `COPY t FROM 'file'`: no table after `FROM`. */
  let noFrom = false;
  /** `MERGE` and `DELETE`: `USING t` names a table (not `EXECUTE … USING x`). */
  let using = false;
  let prev: Unit | undefined;

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const next = units[i + 1];
    const start = f.start;
    f.start = false;

    if (expect === Expect.Table && (u.kind === ID || u.type === "identifier")) {
      // (a comment before the name: Prism's `#` comment takes T-SQL's `#temp` to the line's end)
      if (commentBefore(prev, u, host)) expect = Expect.None;
    }
    if (expect === Expect.Table) {
      // a table's name (a schema's before a `.`)
      if (u.kind === ID) {
        if (glued(u, host)) expect = Expect.None;
        else if (isPunct(next, ".")) {
          // `s.t`: the schema stays plain
        } else if (
          modifier(u, host) &&
          next !== undefined &&
          (next.kind === ID || isPunct(next, "("))
        ) {
          // `ONLY t`
        } else {
          if (isPunct(next, "(") && !next!.nl && list) u.cls = "function";
          else {
            u.cls = "class-name";
            if (createTable && isPunct(next, "(")) columnsNext = i + 1;
          }
          expect = list ? Expect.Alias : Expect.None;
        }
        prev = u;
        continue;
      }
      if (u.kind === TOKEN && u.type === "identifier") {
        // `` `t` ``: Obsidian leaves it uncoloured
        if (!isPunct(next, ".")) {
          if (uncoloured(tokenOf(u, host))) u.cls = "class-name";
          if (createTable && isPunct(next, "(")) columnsNext = i + 1;
          expect = list ? Expect.Alias : Expect.None;
        }
        prev = u;
        continue;
      }
      const k = kw(u);
      if (isPunct(u, ".") || k === "IF" || k === "EXISTS" || isNot(u)) {
        prev = u;
        continue;
      }
      expect = Expect.None;
    } else if (expect === Expect.Alias) {
      if (u.kind === ID || kw(u) === "AS" || (u.kind === TOKEN && u.type === "identifier")) {
        prev = u;
        continue;
      }
      if (isPunct(u, ",") && stack.length === listDepth) {
        expect = Expect.Table;
        prev = u;
        continue;
      }
      expect = Expect.None;
    }

    if (u.kind === ID) {
      let cls: string | undefined;
      if (isPunct(prev, ".") && !u.nl) cls = "property-access";
      else if ((prev === undefined || isPunct(prev, ";")) && isWordAny(u, host, "COPY")) {
        // `COPY t FROM 'file'`: its table, and no table after its `FROM`
        noFrom = true;
        introduce(false);
      } else if (f.columns && start) cls = "property";
      else if (f.columns && isProperty(prev)) {
        // a column's type: `id NUMBER(10)`, `name VARCHAR2(20)`
        cls = "class-name";
      } else if (isPunct(next, "(") && !next!.nl) {
        // (`WITH cte(a, b) AS (…)`: a common table expression's columns)
        const close = partner[i + 1]!;
        if (close >= 0 && kw(units[close + 1]) === "AS" && isPunct(units[close + 2], "("))
          cls = "class-name";
        else if (!NOT_CALL.has(kw(prev))) cls = "function";
      } else if (kw(next) === "AS" && isPunct(units[i + 2], "(")) {
        // `WITH cte AS (…)`
        cls = "class-name";
      } else if (isPunct(next, ".") && kw(prev) === "COLUMN" && kw(units[i - 2]) === "ON") {
        // `COMMENT ON COLUMN t.c`
        cls = "class-name";
      }
      if (cls !== undefined && !glued(u, host)) u.cls = cls;
      prev = u;
      continue;
    }

    if (u.kind === TOKEN) {
      const t = u.text;
      if (u.type === "punctuation") {
        if (t === "(") {
          const p = prev;
          const call =
            p !== undefined &&
            (p.kind === ID || (p.kind === TOKEN && p.type === "function")) &&
            p.cls !== "class-name";
          const columns = columnsNext === i;
          stack.push({ close: partner[i]!, call, columns, start: columns });
          if (columns) createTable = false;
        } else if (t === ")") {
          if (partner[i]! >= 0) while (stack.length > 1) if (stack.pop()!.close === i) break;
        } else if (t === ",") {
          if (f.columns) f.start = true;
        } else if (t === ";") {
          noFrom = false;
          using = false;
          onTable = false;
          createTable = false;
        }
      } else if (u.type === "keyword") {
        const k = kw(u);
        const free = !f.call;
        switch (k) {
          case "FROM":
            if (free && !noFrom && kw(prev) !== "DISTINCT") introduce(true);
            break;
          case "JOIN":
          case "REFERENCES":
          case "VIEW":
            if (free) introduce(false);
            break;
          case "USING":
            if (free && using) introduce(false);
            break;
          case "MERGE":
          case "DELETE":
            using = true;
            break;
          case "EXECUTE":
          case "EXEC":
          case "OPEN":
            using = false;
            break;
          case "INTO": {
            const p = kw(prev);
            if (free && (p === "INSERT" || p === "REPLACE" || p === "MERGE" || p === "IGNORE"))
              introduce(false);
            break;
          }
          case "UPDATE": {
            const p = prev;
            if (
              free &&
              (p === undefined || isPunct(p, ";") || isPunct(p, ")") || STATEMENT_BEFORE.has(kw(p)))
            )
              introduce(false);
            break;
          }
          case "TABLE":
            if (free) {
              introduce(false);
              createTable = isCreate(prev);
            }
            break;
          case "INDEX":
          case "TRIGGER":
            if (isCreate(prev) || (kw(prev) === "UNIQUE" && isCreate(units[i - 2]))) onTable = true;
            break;
          case "ON":
            if (onTable && free) {
              onTable = false;
              introduce(false);
            }
            break;
          case "REVOKE":
            noFrom = true;
            break;
        }
      }
    }
    prev = u;
  }

  function introduce(isList: boolean): void {
    expect = Expect.Table;
    list = isList;
    listDepth = stack.length;
  }
}

/** Whether a comment token lies between two units (between `prev`'s item and `u`'s). */
function commentBefore(prev: Unit | undefined, u: Unit, host: TokenStream): boolean {
  for (let k = prev === undefined ? 0 : prev.at + 1; k < u.at; k++) {
    const x = host[k]!;
    if (typeof x !== "string" && x.type === "comment") return true;
  }
  return false;
}

/** Whether an identifier unit is this word, in any case. */
function isWordAny(u: Unit, host: TokenStream, word: string): boolean {
  if (u.end - u.offset !== word.length) return false;
  return (host[u.at] as string).slice(u.offset, u.end).toUpperCase() === word;
}

/** The operator `NOT` (any case). */
const isNot = (u: Unit): boolean =>
  u.kind === TOKEN &&
  u.type === "operator" &&
  u.text.length === 3 &&
  u.text.toUpperCase() === "NOT";

/** `CREATE` (or `CREATE TEMPORARY`, `CREATE OR REPLACE`): the keyword before `TABLE` and its kin. */
function isCreate(u: Unit | undefined): boolean {
  const k = kw(u);
  return k === "CREATE" || k === "TEMPORARY" || k === "TEMP" || k === "GLOBAL" || k === "LOCAL";
}

/** A column definition's name before it (its type comes next). */
const isProperty = (u: Unit | undefined): boolean => u !== undefined && u.cls === "property";

export const sql = refiner(LEXICON, classify);
