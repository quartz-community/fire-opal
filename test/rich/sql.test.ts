// Rich tokens for SQL (src/rich/sql.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/sql-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: tables' keywords, calls, columns. */
const RICH_PIECES = [
  ...PIECES,
  "SELECT ",
  " FROM ",
  " JOIN ",
  "INSERT INTO ",
  "UPDATE ",
  "CREATE TABLE ",
  "CREATE INDEX i ON ",
  " IF NOT EXISTS ",
  " REFERENCES ",
  "WITH x AS (",
  "x(a) AS (",
  " USING ",
  "MERGE ",
  "DELETE ",
  "REVOKE ",
  "COPY ",
  " DISTINCT ",
  " INTO ",
  " AS ",
  "t.c",
  "s.t",
  ".x",
  "f(",
  "(",
  ")",
  ",",
  ";",
  "`t`",
  "# c\n",
  "-- c\n",
  "x",
  "x$y",
  "\n",
  "é",
];

supersetSuite("sql", RICH_PIECES, corpus("sql"), 10000);

describe("SQL refinements", () => {
  const sql = (code: string) => refined("sql", code);
  it("tables: FROM lists, JOIN, INSERT INTO, UPDATE, CREATE TABLE, REFERENCES, CTEs", () => {
    expect(sql("SELECT * FROM a x, s.b AS y JOIN c ON x.id = c.id")).toEqual([
      "a:class-name",
      "b:class-name",
      "c:class-name",
      "id:property-access",
      "id:property-access",
    ]);
    expect(sql("INSERT INTO t (a) VALUES (1); UPDATE u SET a = 1; DELETE FROM v")).toEqual([
      "t:class-name",
      "u:class-name",
      "v:class-name",
    ]);
    expect(sql("DROP TABLE IF EXISTS t; CREATE VIEW v AS SELECT 1")).toEqual([
      "t:class-name",
      "v:class-name",
    ]);
    expect(sql("WITH a AS (SELECT 1), b(x) AS (SELECT 2) SELECT 1")).toEqual([
      "a:class-name",
      "b:class-name",
    ]);
    expect(sql("CREATE INDEX i ON t (c); MERGE INTO t USING s ON 1 = 1")).toEqual([
      "t:class-name",
      "t:class-name",
      "s:class-name",
    ]);
    expect(sql("SELECT * FROM `t`")).toEqual(["`t`:class-name"]);
  });
  it("column definitions and their types", () => {
    expect(sql("CREATE TABLE t (id INT, name VARCHAR2(20), PRIMARY KEY (id))")).toEqual([
      "t:class-name",
      "id:property",
      "name:property",
      "VARCHAR2:class-name",
    ]);
  });
  it("calls, table functions, qualified names", () => {
    expect(sql("SELECT upper(a), t.b, s.t.c FROM generate_series(1, 3)")).toEqual([
      "upper:function",
      "b:property-access",
      "t:property-access",
      "c:property-access",
      "generate_series:function",
    ]);
  });
  it("leaves alone: columns, aliases, variables, names where the statement is unclear", () => {
    expect(sql("SELECT a, b AS c FROM t")).toEqual(["t:class-name"]);
    expect(sql("SELECT EXTRACT(YEAR FROM d)")).toEqual(["EXTRACT:function"]);
    expect(sql("SELECT a IS DISTINCT FROM b")).toEqual([]);
    expect(sql("SELECT a INTO v FROM t")).toEqual(["t:class-name"]);
    expect(sql("INSERT INTO t VALUES (1) ON DUPLICATE KEY UPDATE a = 1")).toEqual(["t:class-name"]);
    expect(sql("SELECT * FROM t FOR UPDATE")).toEqual(["t:class-name"]);
    expect(sql("REVOKE ALL ON t FROM role; GRANT SELECT ON t TO u")).toEqual([]);
    expect(sql("COPY t FROM PROGRAM 'x'")).toEqual(["t:class-name"]);
    expect(sql("EXECUTE IMMEDIATE q INTO v USING a")).toEqual([]);
    expect(sql("SELECT * FROM user u, b")).toEqual([]);
    // (Prism's `#` comment takes T-SQL's `#temp` and the rest of its line)
    expect(sql("CREATE TABLE #t (\n  id INT)")).toEqual([]);
    expect(
      sql("CREATE TABLE t (\n  INDEX idx (c), KEY k (d), CONSTRAINT pk PRIMARY KEY (e))"),
    ).toEqual(["t:class-name"]);
    expect(sql("SELECT 1 FROM a, -- b\n c")).toEqual(["a:class-name"]);
    expect(sql("x.\ny")).toEqual([]);
  });
});

describe("SQL rich tokens: linear time", () => {
  richGrowth("sql", {
    "nested parentheses": "f((",
    "unclosed parentheses": "SELECT (",
    "table lists": "FROM a x, ",
    "create tables": "CREATE TABLE t (a INT, ",
    qualified: "a.b.c.",
    statements: "UPDATE t SET a = 1; ",
    comments: "FROM -- c\n",
  });
});
