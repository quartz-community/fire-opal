// Opal's own nginx grammar (src/textmate/grammars-src/nginx.tmLanguage.json, compiled by
// scripts/textmate/gen-local.ts) on the engine, with Lua embedded in *_by_lua_block: the scopes of
// representative constructs, and linear time on long and repetitive input.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize } from "../../src/textmate/engine";
import c from "../../src/textmate/grammars/c";
import lua from "../../src/textmate/grammars/lua";
import nginx from "../../src/textmate/grammars/nginx";

const reg = new Registry([c, lua, nginx]);
const run = (code: string) => {
  const out = new Emitter("source.nginx");
  tokenize(reg, "source.nginx", code, out);
  return out.tokens;
};
/** The scopes (root left out) of the `nth` whole-word occurrence of `text`, which must be one token. */
function scopeOf(code: string, text: string, nth = 0, whole = true): string {
  const word = (i: number) => i >= 0 && i < code.length && /\w/.test(code[i]!);
  let at = -1;
  for (let k = 0; k <= nth; k++) {
    do at = code.indexOf(text, at + 1);
    while (
      at >= 0 &&
      whole &&
      ((/^\w/.test(text) && word(at - 1)) || (/\w$/.test(text) && word(at + text.length)))
    );
    if (at < 0) throw new Error(`no ${text}`);
  }
  let pos = 0;
  for (const t of run(code)) {
    if (pos <= at && at < pos + t.content.length) {
      expect(t.content.trim(), `token at ${JSON.stringify(text)}`).toBe(text);
      return t.scopes.split(" ").slice(1).join(" ");
    }
    pos += t.content.length;
  }
  throw new Error("not covered");
}
const last = (s: string) => s.split(" ").pop();

describe("nginx grammar: scopes", () => {
  it("directives, blocks, comments", () => {
    const code = "http {\n    sendfile on; # fast\n    server_tokens  off;\n}\nuser nobody#x;\n";
    expect(last(scopeOf(code, "http"))).toBe("keyword.other.directive.nginx");
    expect(last(scopeOf(code, "{"))).toBe("punctuation.section.block.begin.nginx");
    expect(last(scopeOf(code, "sendfile"))).toBe("keyword.other.directive.nginx");
    expect(last(scopeOf(code, "on"))).toBe("constant.language.boolean.nginx");
    expect(last(scopeOf(code, "off"))).toBe("constant.language.boolean.nginx");
    expect(last(scopeOf(code, "fast"))).toBe("comment.line.number-sign.nginx");
    expect(last(scopeOf(code, "}"))).toBe("punctuation.section.block.end.nginx");
    // a `#` inside a token starts no comment
    expect(last(scopeOf(code, "nobody#x"))).toBe("meta.directive.nginx");
  });

  it("strings and variables", () => {
    const code = "log_format main '$remote_addr \"${http_user_agent}\" $my_var\\'';\nset $a $1;\n";
    expect(last(scopeOf(code, "remote_addr"))).toBe("variable.language.nginx");
    expect(scopeOf(code, "remote_addr")).toContain("string.quoted.single.nginx");
    expect(last(scopeOf(code, "http_user_agent"))).toBe("variable.language.nginx");
    expect(last(scopeOf(code, "my_var"))).toBe("variable.other.nginx");
    expect(last(scopeOf(code, "\\'"))).toBe("constant.character.escape.nginx");
    expect(last(scopeOf(code, "a"))).toBe("variable.other.nginx");
    expect(last(scopeOf(code, "1"))).toBe("variable.other.nginx");
  });

  it("sizes, times, name=value parameters", () => {
    const code =
      "client_max_body_size 10m;\nproxy_cache_path /c levels=1:2 keys_zone=one:10m inactive=1h30m;\nlisten 443 ssl;\n";
    expect(scopeOf(code, "10", 0, false)).toBe("meta.directive.nginx constant.numeric.nginx");
    // (the unit of 10m, after the "m" of client_max_body_size)
    expect(last(scopeOf(code, "m", 1, false))).toBe("keyword.other.unit.nginx");
    expect(last(scopeOf(code, "levels"))).toBe("variable.parameter.nginx");
    expect(last(scopeOf(code, "="))).toBe("keyword.operator.assignment.nginx");
    // (the 1 of 1h30m)
    expect(last(scopeOf(code, "1", 3, false))).toBe("constant.numeric.nginx");
    expect(last(scopeOf(code, "h30m", 0, false))).toBe("keyword.other.unit.nginx");
    expect(last(scopeOf(code, "443"))).toBe("constant.numeric.nginx");
  });

  it("locations: modifiers, regexes, paths, named locations", () => {
    const code =
      "location = /x { }\nlocation ^~ /images/ { }\nlocation ~* \\.(gif|jpg)$ { }\nlocation @fallback { }\nlocation /api { }\n";
    expect(last(scopeOf(code, "="))).toBe("keyword.operator.modifier.nginx");
    expect(last(scopeOf(code, "/x"))).toBe("string.unquoted.path.nginx");
    expect(last(scopeOf(code, "^~"))).toBe("keyword.operator.modifier.nginx");
    expect(last(scopeOf(code, "~*"))).toBe("keyword.operator.modifier.nginx");
    expect(last(scopeOf(code, "\\.(gif|jpg)$"))).toBe("string.regexp.nginx");
    expect(last(scopeOf(code, "@fallback"))).toBe("entity.name.function.location.nginx");
    expect(last(scopeOf(code, "/api"))).toBe("string.unquoted.path.nginx");
  });

  it("if, rewrite, return, include, upstream", () => {
    const code =
      "if ($http_user_agent ~* (MSIE|Trident)) { return 403; }\nif (!-f $request_filename) { break; }\n" +
      "rewrite ^/old/(.*)$ /new/$1 permanent;\ninclude /etc/nginx/mime.types;\nupstream backend { server a weight=5; }\n";
    expect(last(scopeOf(code, "if"))).toBe("keyword.control.conditional.nginx");
    expect(last(scopeOf(code, "~*"))).toBe("keyword.operator.regex.nginx");
    expect(last(scopeOf(code, "(MSIE|Trident)"))).toBe("string.regexp.nginx");
    expect(last(scopeOf(code, "!-f"))).toBe("keyword.operator.comparison.nginx");
    expect(last(scopeOf(code, "return"))).toBe("keyword.other.directive.nginx");
    expect(last(scopeOf(code, "^/old/(.*)$"))).toBe("string.regexp.nginx");
    expect(last(scopeOf(code, "permanent"))).toBe("constant.language.flag.nginx");
    expect(last(scopeOf(code, "include"))).toBe("keyword.control.import.nginx");
    expect(last(scopeOf(code, "/etc/nginx/mime.types"))).toBe("string.unquoted.path.nginx");
    expect(last(scopeOf(code, "backend"))).toBe("entity.name.type.upstream.nginx");
    expect(last(scopeOf(code, "weight"))).toBe("variable.parameter.nginx");
  });

  it("map, geo, types: entries are not directives", () => {
    const code =
      'map $http_upgrade $conn {\n    default upgrade;\n    ~*^web "keep-alive";\n}\ntypes {\n    text/html html;\n}\ngzip on;\n';
    expect(last(scopeOf(code, "map"))).toBe("keyword.other.directive.nginx");
    expect(last(scopeOf(code, "default"))).toBe("keyword.other.nginx");
    expect(last(scopeOf(code, "upgrade"))).toBe("meta.block.nginx");
    expect(last(scopeOf(code, "^web"))).toBe("string.regexp.nginx");
    expect(last(scopeOf(code, "text/html html"))).toBe("meta.block.nginx");
    // back to directives after the block
    expect(last(scopeOf(code, "gzip"))).toBe("keyword.other.directive.nginx");
  });

  it("*_by_lua_block embeds Lua, braces nested", () => {
    const code =
      'content_by_lua_block {\n    local t = { a = { b = "}" } }\n    -- } in a comment\n    ngx.say("hi")\n}\nset_by_lua_block $res { return 1 }\ngzip on;\n';
    expect(last(scopeOf(code, "content_by_lua_block"))).toBe("keyword.other.directive.nginx");
    expect(scopeOf(code, "local")).toContain("meta.embedded.block.lua");
    expect(last(scopeOf(code, "local"))).toMatch(/\.lua$/);
    expect(scopeOf(code, "say")).toContain("meta.embedded.block.lua");
    expect(scopeOf(code, "} in a comment")).toMatch(/comment.*lua/);
    expect(last(scopeOf(code, "res"))).toBe("variable.other.nginx");
    expect(last(scopeOf(code, "return"))).toMatch(/\.lua$/);
    expect(last(scopeOf(code, "gzip"))).toBe("keyword.other.directive.nginx");
  });

  it("the test text: every character covered, back at the top level at the end", () => {
    const file = path.join(import.meta.dirname, "fixtures/nginx/site.conf");
    const code = fs.readFileSync(file, "utf8");
    const tokens = run(code);
    expect(tokens.map((t) => t.content).join("")).toBe(code);
    expect(tokens.at(-2)!.scopes).toBe(
      "source.nginx meta.block.nginx punctuation.section.block.end.nginx",
    );
  });
});

const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

describe("nginx grammar: linear time", () => {
  const CASES: Record<string, string> = {
    "a long directive": "a $b 'c' 10m ",
    "nested blocks": "server { location / { ",
    "unclosed strings": 'add_header X "a $b ',
    "if conditions": "if ($a ~* (b|c) ",
    "location regexes": "location ~ ^/(a|b)$ ",
    "lua braces": "content_by_lua_block { local t = { ",
    "map entries, lines": "map $a $b {\n  ~x y;\n",
    "directives, lines": "    proxy_set_header Host $host; # c\n",
  };
  for (const [name, unit] of Object.entries(CASES))
    it(name, () => {
      const small = unit.repeat(Math.ceil(20_000 / unit.length));
      const large = unit.repeat(Math.ceil(80_000 / unit.length));
      run(small);
      let a = Infinity;
      let b = Infinity;
      for (let i = 0; i < 5; i++) {
        a = Math.min(
          a,
          cpu(() => run(small)),
        );
        b = Math.min(
          b,
          cpu(() => run(large)),
        );
      }
      expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
    });
});
