// The vendored TextMate grammars (src/textmate/grammars-vendor/, third-party grammars for languages
// Prism has and Shiki hasn't, compiled by scripts/textmate/gen-local.ts) through scopeTokenizerFor:
// a few scopes per language on its sample (test/textmate/fixtures/<id>/, written for Opal), each the
// scope stack vscode-textmate with Oniguruma gives that token (scripts/textmate/check-vendor.ts
// compares every character of the samples, Opal's corpus and fuzz input with it), and linear time.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hasScopes, scopeTokenizerFor } from "../../src/textmate";
import { VENDOR_LANGUAGES, VENDOR_NAMES } from "../../src/textmate/grammars/vendor";

const FIXTURES = path.join(import.meta.dirname, "fixtures");
const sample = (id: string) => {
  const dir = path.join(FIXTURES, id);
  return fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]!), "utf8");
};

/**
 * Per language: its begin delimiters (for nesting), and tokens of its sample with their scopes
 * (root left out) as vscode-textmate gives them: text, which occurrence (whole words), scopes.
 * (BQN's 1-modifier glyphs are left out: that regex uses `\K`, which scripts/textmate/onig-to-js.ts
 * doesn't translate, so they get no scope here.)
 */
const LANGUAGES: Record<string, { opener: string; expect: Array<[string, number, string]> }> = {
  antlr4: {
    opener: "tokens channels @ :alpha: :: fragment :upper: :alnum: _ -> :lower: /* ",
    expect: [
      ["// parser rules", 0, "comment.line.double-slash.antlr"],
      ["+", 0, "meta.rule.parser.antlr string.regexp.antlr"],
      ["grammar", 0, "keyword.other.antlr"],
      ["prog", 0, "meta.rule.parser.antlr entity.name.function.parser.antlr"],
    ],
  },
  aql: {
    opener: "?. :digit: ? ' \" ` /** / /* ",
    expect: [
      ["// active users", 0, "comment.line.double-slash.aql"],
      ["FOR", 0, "keyword.control.aql"],
      ["count", 0, "support.function.aql"],
      ["18", 0, "constant.numeric.aql"],
    ],
  },
  armasm: {
    opener: "$ A-Za-z_ . | bin get incbin include lnk ; ' \" ",
    expect: [
      ["; add two numbers", 0, "comment.line.semicolon.armasm"],
      ["AREA", 0, "keyword.control.directive.armasm"],
      ["add", 2, "entity.name.label.armasm"],
      ["0x1000", 0, "constant.numeric.hex.armasm"],
    ],
  },
  arturo: {
    opener: '; " «« « {!css: {!html: {!md: {!js: {!sql: {!sh: {/ {: ',
    expect: [
      ["; greet everybody", 0, "comment.line.art"],
      ['"Ann"', 0, "string.quoted.double.art"],
      ["<", 0, "keyword.operator.art"],
      ["loop", 0, "support.function.art"],
    ],
  },
  asm6502: {
    opener: '/* " . enum macro mac proc scope struct ',
    expect: [
      ["; clear the screen", 0, "comment.line.ca65"],
      [".org", 0, "keyword.control.controlcommand.ca65"],
      ["start:", 0, "entity.name.label.ca65"],
      ["$0801", 0, "constant.numeric.hex.ca65"],
    ],
  },
  autoit: {
    opener: "func \" ' #c omments-start s ",
    expect: [
      ["~ say hello", 0, "comment.line.semicolon.autoit"],
      ["MsgBoxConstants.au3", 0, "keyword.control.import.autoit string.parameter.import.autoit"],
      ["=", 0, "keyword.operator.assignment.autoit"],
      ["Global", 0, "storage.modifier.autoit"],
    ],
  },
  avisynth: {
    opener: '/* """ e " __END__ ',
    expect: [
      ["# deinterlace and resize", 0, "comment.line.number-sign.avisynth"],
      ["plugins/ffms2.dll", 0, "string.quoted.double.avisynth"],
      ["=", 0, "keyword.operator.avisynth"],
      ["clip", 0, "storage.type.avisynth"],
    ],
  },
  "avro-idl": {
    opener: 'protocol // /* @ - ( " enum record error = map ',
    expect: [
      ['"org.example"', 0, "meta.decorator meta.decorator.avro string.quoted.double.avro"],
      ["@namespace", 0, "meta.decorator meta.decorator.name.avro keyword.control.avro"],
      ["array", 0, "meta.record.avro meta.field meta.field.base.avro storage.type.collection.avro"],
      ["Mail", 0, "entity.name.type.avro"],
    ],
  },
  basic: {
    opener: '( [ { " ',
    expect: [
      ["REM count to ten", 0, "comment.line.basic"],
      ['"I = "', 0, "string.quoted.double.basic"],
      ["=", 0, "keyword.operator.basic"],
      ["10", 0, "entity.name.tag.basic"],
    ],
  },
  bbcode: {
    opener: "[url= ] [ [b] [i] [s] [u] ",
    expect: [
      ["https://example.com", 0, "string.quoted.double.bbcode"],
      ["[b]", 0, "entity.name.type.bbcode"],
      ["[*]", 0, "variable.other.static.bbcode"],
      ["Bold", 0, "markup.bold.bbcode"],
    ],
  },
  bbj: {
    opener: "\" ' rR eE mM /@@ ",
    expect: [
      ["REM", 0, "comment.line.bbj"],
      ['"Hello, "', 0, "string.quoted.double.bbj"],
      ["use", 0, "keyword.control.bbj"],
    ],
  },
  bison: {
    opener: "%? /* < % union code imports lex-param parse-param param printer define ",
    expect: [
      ["stdio.h", 0, "meta.preprocessor.include.cpp string.quoted.other.lt-gt.include.cpp"],
      ["include", 0, "meta.preprocessor.include.cpp keyword.control.directive.include.cpp"],
      [
        "int",
        0,
        "meta.function.definition.cpp meta.qualified-type.cpp storage.type.primitive.cpp storage.type.built-in.primitive.cpp",
      ],
      [
        "yylex",
        0,
        "meta.function.definition.cpp meta.head.function.definition.cpp entity.name.function.definition.cpp",
      ],
    ],
  },
  bnf: {
    opener: "; < ::= [ ( \" ' ",
    expect: [
      [",", 0, "meta.rule.bnf meta.rhs.bnf string.quoted.double.bnf"],
      ["::=", 0, "meta.rule.bnf meta.rhs.bnf keyword.operator.assignment.bnf"],
      ["postal-address", 0, "meta.rule.bnf meta.lhs.bnf entity.name.rule.identifier.bnf"],
      ["name-part", 0, "meta.rule.bnf meta.rhs.bnf meta.lhs.bnf constant.language.term.bnf"],
    ],
  },
  bqn: {
    opener: "' \" # ",
    expect: [
      ["text", 0, "string.quoted.double.bqn"],
      ["nums", 0, "support.class.bqn"],
      ["1", 0, "constant.numeric.bqn"],
    ],
  },
  brainfuck: {
    opener: '( [ { " ',
    expect: [
      ["Hello world program", 0, "comment.block.bf"],
      [">", 0, "keyword.operator.modify-pointer.bf"],
      [".", 0, "entity.name.function.io.bf"],
      ["++++++++", 0, "constant.character.modify-value.bf"],
    ],
  },
  brightscript: {
    opener: "++ -- = :,[ ! return ._ :alnum: case => && || ",
    expect: [
      ['"', 0, "string.quoted.double.brs"],
      ["sub", 0, "keyword.declaration.function.brs"],
      ["Main", 0, "entity.name.function.brs"],
      ["roSGScreen", 0, "string.quoted.double.brs support.class.brs"],
    ],
  },
  bro: {
    opener: '##! ##< ## # " / ',
    expect: [
      ["of", 0, "keyword.operator.zeek"],
      ["global", 0, "storage.modifier.zeek"],
      ["connection_established", 0, "entity.name.function.event.zeek"],
      ["0", 0, "constant.numeric.integer.decimal.zeek"],
    ],
  },
  cfscript: {
    opener:
      "function # optional access-control modifier and return-type private package public remote void ",
    expect: [
      [
        "true",
        0,
        "meta.operator.cfscript meta.class.component.cfscript string.quoted.double.cfscript",
      ],
      [
        "=",
        0,
        "meta.operator.cfscript meta.class.component.cfscript keyword.operator.assignment.cfscript",
      ],
      ["public", 0, "meta.function.cfscript storage.modifier.access-control.cfscript"],
      [
        "component",
        0,
        "meta.operator.cfscript meta.class.component.cfscript entity.name.tag.operator.component.cfscript",
      ],
    ],
  },
  cil: {
    opener: "\" ' bytearray ( ",
    expect: [
      ["// entry point", 0, "comment.line.double-slash.il"],
      ["Hello, world!", 0, "string.quoted.double.il"],
      [".assembly", 0, "keyword.control.directive.il"],
      ["static", 0, "storage.modifier.il"],
    ],
  },
  cooklang: {
    opener: "- 3 > -- [- @ internal ",
    expect: [
      [">>", 0, "keyword.cooklang.punctuation.section.mapping.begin.cooklang"],
      [
        "servings",
        0,
        "meta.embedded.block.frontmatter string.unquoted.plain.out.yaml entity.name.tag.yaml",
      ],
      ["2", 0, "meta.embedded.block.frontmatter constant.numeric.integer.yaml"],
      ["3", 0, "meta.number.integer.decimal.cooklang constant.numeric.value.cooklang"],
    ],
  },
  dataweave: {
    opener: "/* %dw 0-9 . $ [ \" ' ` $( ",
    expect: [
      ["%dw", 0, "meta.directive.version.dw keyword.directive.version.dw"],
      ["output", 0, "storage.type.dw"],
      ["application", 0, "entity.name.variable.dw"],
      ["2.0", 0, "meta.directive.version.dw constant.numeric.version.dw"],
    ],
  },
  "dns-zone-file": {
    opener: "A-Za-z0-9_ - 0-9A-Za-z I i N n A-Za-z0-9 ( ",
    expect: [
      ["; zone for example.com", 0, "comment.line.semicolon.zone_file"],
      [
        "ns1.example.com.",
        1,
        "string.quoted.single.address.zone_file string.quoted.single.resource.address.zone_file",
      ],
      ["@", 0, "keyword.directive.zone_file"],
      ["example.com.", 0, "keyword.directive.zone_file variable.other.directive.zone_file"],
    ],
  },
  dot: {
    opener: '" // # /* ',
    expect: [
      ["#336699", 0, "string.quoted.double.dot"],
      ["->", 0, "keyword.operator.dot"],
      ["digraph", 0, "storage.type.dot"],
      ["rankdir", 0, "support.constant.attribute.graph.dot"],
    ],
  },
  ebnf: {
    opener: "(* /* *) # Exclude leading whitespace Check for at least one ",
    expect: [
      ["=", 2, "meta.rhs.ebnf string.quoted.double.ebnf"],
      ["=", 0, "meta.rhs.ebnf keyword.operator.assignment.ebnf"],
      ["program", 0, "meta.lhs.non-standard.ebnf entity.name.rule.identifier.non-standard.ebnf"],
      ["statement", 0, "meta.rhs.ebnf variable.parameter.argument.identifier.reference.ebnf"],
    ],
  },
  eiffel: {
    opener: '-- feature do once rescue " deferred expanded # modifier class identifier ',
    expect: [
      ["class", 0, "keyword.control.eiffel"],
      ["0", 0, "constant.numeric.eiffel"],
      ["ACCOUNT", 0, "variable.other.eiffel"],
      ["--", 0, "comment.line.double-dash.eiffel punctuation.definition.comment.eiffel"],
    ],
  },
  ejs: {
    opener: "<%= ",
    expect: [
      [
        "users",
        0,
        "meta.tag.structure.ul.start.html meta.attribute.class.html string.quoted.double.html",
      ],
      [
        "%",
        1,
        "source.js.embedded.html meta.function.expression.js meta.block.js keyword.operator.arithmetic.js",
      ],
      [
        "function",
        0,
        "source.js.embedded.html meta.function.expression.js storage.type.function.js",
      ],
      ["ul", 0, "meta.tag.structure.ul.start.html entity.name.tag.html"],
    ],
  },
  etlua: {
    opener: "% # %> <% -= ",
    expect: [
      [
        "item",
        1,
        "meta.tag.structure.p.start.html meta.attribute.class.html string.quoted.double.html",
      ],
      ["for", 0, "meta.embedded.line.etlua source.lua keyword.control.lua"],
      ["h1", 0, "meta.tag.structure.h1.start.html entity.name.tag.html"],
      [
        "class",
        0,
        "meta.tag.structure.p.start.html meta.attribute.class.html entity.other.attribute-name.html",
      ],
    ],
  },
  "excel-formula": {
    opener: '" ',
    expect: [
      ["High", 0, "string.quoted.double.excel"],
      ["=", 0, "keyword.operator.excel"],
      ["IF", 0, "support.function.excel"],
      ["100", 0, "constant.numeric.excel"],
    ],
  },
  factor: {
    opener: 'USING: " <" STRING: ( ',
    expect: [
      ["! a word that squares", 0, "comment.line.factor"],
      ['"hello"', 0, "string.quoted.double.factor"],
      [";", 0, "keyword.control.using.factor"],
      ["square", 0, "definition.word.factor entity.name.function.factor"],
    ],
  },
  "firestore-security-rules": {
    opener: "service cloud firebase . firestore storage match / { function ( ) ",
    expect: [
      ["rules_version = '2';", 0, "comment.block.documentation.fs"],
      ["service", 0, "meta.root.fs keyword.control.fs"],
      ["firestore", 0, "meta.root.fs storage.type.class.fs"],
      [
        "read",
        1,
        "meta.root.fs meta.matcher.fs meta.matcher.fs meta.allow.fs meta.allow.head.fs meta.allow.scope.fs support.type.builtin.fs support.type.builtin.fs",
      ],
    ],
  },
  gap: {
    opener: "# function A-Za-z_ A-Za-z0-9_ := procedure ( ) \" ' ",
    expect: [
      [":=", 0, "keyword.operator"],
      ["[", 0, "meta.function.gap storage.type"],
      ["f", 0, "meta.function.gap entity.name.function.gap"],
      ["SymmetricGroup", 0, "support.function"],
    ],
  },
  gcode: {
    opener: "; < ",
    expect: [
      ["; part: bracket", 0, "comment.gcode"],
      ["X0", 0, "string.gcode"],
      ["M3", 0, "keyword.operator.quantifier.regexp.gcode"],
      ["S12000", 0, "constant.language.gcode"],
    ],
  },
  gedcom: {
    opener: '( [ { " ',
    expect: [
      ["MyApp", 0, "meta.line.gedcom string.unquoted.payload.gedcom"],
      ["HEAD", 0, "meta.line.gedcom keyword.control.envelope.gedcom"],
      ["SOUR", 0, "meta.line.gedcom entity.name.type.record.gedcom"],
      ["BIRT", 0, "meta.line.gedcom support.function.event.gedcom"],
    ],
  },
  gml: {
    opener: '/* @ " #macro /// * self context returns type { } ',
    expect: [
      ["=", 0, "keyword.operator.assignment.gml"],
      ["@description", 0, "comment.block.documentation.gml storage.type.class.gml"],
      ["keyboard_check", 0, "meta.function-call.gml support.function.gml"],
      ["4", 0, "constant.numeric.integer.decimal.gml"],
    ],
  },
  "go-module": {
    opener: '( // " ` [ ',
    expect: [
      ["example.com/hello", 0, "string.unquoted.go.mod"],
      ["module", 0, "keyword.go.mod"],
      ["v1.6.0", 0, "constant.language.go.mod"],
      ["//", 0, "comment.line.double-slash.go.mod punctuation.definition.comment.go.mod"],
    ],
  },
  hoon: {
    opener: ":: \"\"\" ''' \" ' + - a-z a-z0-9- a-z0-9 ;script type ",
    expect: [
      [":: add one", 0, "comment.line.hoon"],
      ["|=", 0, "keyword.control.hoon"],
      ["@ud", 0, "storage.type.hoon"],
      ["n", 0, "constant.character.hoon"],
    ],
  },
  icon: {
    opener: "\" ' ",
    expect: [
      ["# word count", 0, "comment.line.unicon"],
      ['"line "', 0, "string.quoted.double.icn"],
      ["procedure", 0, "keyword.control.icn"],
      ["main", 0, "entity.name.function.icon"],
    ],
  },
  "icu-message-format": {
    opener: "' # { 0-9 A-Za-z_ A-Za-z0-9_ , plural selectordinal = select ",
    expect: [
      [
        "plural",
        0,
        "meta.placeholder.icu meta.argument.plural.icu keyword.other.argument-type.icu",
      ],
      [
        "=0",
        0,
        "meta.placeholder.icu meta.argument.plural.icu constant.other.language.selector.icu",
      ],
      ["count", 0, "meta.placeholder.icu variable.other.argument.icu"],
      ["{", 0, "meta.placeholder.icu punctuation.definition.placeholder.begin.icu"],
    ],
  },
  idris: {
    opener: "\" ' class instance data : ( ) => { auto default ",
    expect: [
      ["hello", 0, "string.quoted.double.idris"],
      ["module", 0, "meta.declaration.module.idris keyword.other.idris"],
      ["Vect", 0, "meta.declaration.data.idris entity.name.type.idris"],
      ["Nat", 0, "meta.declaration.data.idris support.type.prelude.idris"],
    ],
  },
  iecst: {
    opener: "a-zA-Z_0-9 ( VAR _ INPUT OUTPUT IN_OUT TEMP GLOBAL ACCESS EXTERNAL INST ",
    expect: [
      ["(* motor control *)", 0, "comment.block.st"],
      [":=", 0, "keyword.operator.assignment.st"],
      ["TON", 0, "storage.type.class.st"],
      ["FB_Motor", 0, "storage.type.class.st entity.name.function.st"],
    ],
  },
  ignore: {
    opener: "# : ( ) , attr [ ",
    expect: [
      ["*", 0, "meta.pattern.gitignore keyword.operator.glob.wildcard.gitignore"],
      ["dist", 0, "meta.pattern.gitignore entity.other.file.name.gitignore"],
      ["#", 0, "comment.line.number-sign.gitignore punctuation.definition.comment.gitignore"],
    ],
  },
  inform7: {
    opener: "\" [ ' (- ---- documentation ",
    expect: [
      ["A comment about the foyer.", 0, "comment.block.inform7"],
      ["Cloak of Darkness", 0, "string.quoted.double.inform7"],
      ['"', 0, "string.quoted.double.inform7 punctuation.definition.string.begin.inform7"],
    ],
  },
  io: {
    opener: '/* // # """ " ',
    expect: [
      [":=", 0, "keyword.operator.io"],
      ["Account", 0, "support.class.io"],
      ["0", 0, "constant.numeric.io"],
      ["self", 0, "variable.language.io"],
    ],
  },
  j: {
    opener: "{{ ) mdvac :) )n 34 13 verb monad dyad : 0 ",
    expect: [
      ["hello", 0, "string.quoted.single.j"],
      ["+", 0, "keyword.operator.verb.j"],
      ["1", 0, "constant.numeric.j"],
      ["NB.", 0, "comment.line.j punctuation.definition.comment.begin.j"],
    ],
  },
  jolie: {
    opener: '/* // " ',
    expect: [
      ["// greet", 0, "comment.line.double-slash.jolie"],
      ['"console.iol"', 0, "string.quoted.double.jolie"],
      ["include", 0, "keyword.other.jolie"],
      ["string", 0, "storage.type.jolie"],
    ],
  },
  lilypond: {
    opener: '% " << < hordmode :alpha: igure mode s aper \\= # ',
    expect: [
      ["2.24.0", 0, "string.lilypond"],
      ["\\version", 0, "keyword.other.lilypond"],
      ["\\relative", 0, "support.function.lilypond"],
      ["4", 0, "meta.expression-block.lilypond constant.numeric.integer.lilypond"],
    ],
  },
  "linker-script": {
    opener: '( [ { " ',
    expect: [
      ["=", 0, "meta.block.c keyword.operator.assignment.c"],
      ["ENTRY", 0, "meta.function.c meta.function.definition.parameters.c entity.name.function.c"],
      ["MEMORY", 0, "support.function.ld"],
      ["/*", 0, "comment.block.c punctuation.definition.comment.begin.c"],
    ],
  },
  livescript: {
    opener: "\" ' # /* ",
    expect: [
      ["# square the evens", 0, "comment.line.livescript"],
      ['"result: #{result}"', 0, "string.quoted.double.livescript"],
      ["1", 0, "constant.numeric.livescript"],
      ["square", 1, "variable.livescript"],
    ],
  },
  lolcode: {
    opener: "OBTW ",
    expect: [
      ["BTW count to three", 0, "comment.line.lolcode"],
      ['"count: "', 0, "string.quoted.double.lolcode"],
      ["HAI", 0, "keyword.control.lolcode"],
      ["VISIBLE", 0, "support.function.lolcode"],
    ],
  },
  magma: {
    opener: "/* // \" ' recformat < declare attributes A-Za-z_ A-Za-z0-9_ : import ",
    expect: [
      [":=", 0, "keyword.operator.magma"],
      ["f", 0, "meta.function.magma entity.name.function.definition.magma"],
      ["SymmetricGroup", 0, "support.function.magma"],
      ["5", 0, "constant.numeric.magma"],
    ],
  },
  maxscript: {
    opener: "-- /* mapped f unctio n # ( { ' @ \" ",
    expect: [
      ["Box_", 0, "string.quoted.double.maxscript"],
      ["for", 0, "keyword.control.maxscript"],
      ["fn", 0, "meta.function.maxscript storage.function.type.maxscript"],
      ["double", 0, "meta.function.maxscript entity.name.function.maxscript"],
    ],
  },
  metafont: {
    opener: '( [ { " ',
    expect: [
      ["A", 0, "string.quoted.double.metapost"],
      ["#", 0, "keyword.operator.sharp.metapost"],
      ["mode_setup", 0, "support.function.command.metafont"],
      ["0", 0, "constant.numeric.metapost"],
    ],
  },
  mizar: {
    opener: '( [ { " ',
    expect: [
      [":: a simple theorem", 0, "comment.line.Mizar"],
      ["environ", 0, "keyword.other.Mizar"],
      ["proof", 0, "entity.name.type.Mizar"],
      ["vocabularies", 0, "support.function.Mizar"],
    ],
  },
  monkey: {
    opener: 'import " class a-zA-Z_ extends final abstract while if then else for ',
    expect: [
      ["' a simple app", 0, "comment.line.apostrophe.monkey"],
      ["Strict", 0, "keyword.other.commands.monkey"],
      ["Class", 0, "type.monkey storage.type.class.monkey"],
      ["MyApp", 0, "type.monkey entity.name.type.monkey"],
    ],
  },
  moonscript: {
    opener: "' \" [ = ",
    expect: [
      ["hello #{@name}", 0, "string.quoted.double.lua"],
      [":", 0, "keyword.operator.lua"],
      ["class", 1, "storage.type.class"],
      ["new", 0, "entity.name.function"],
    ],
  },
  n1ql: {
    opener: "-- # /* / %r{ ' ` \" %{ ",
    expect: [
      ["travel-sample", 0, "string.quoted.other.backtick.n1ql"],
      ["SELECT", 0, "keyword.n1ql"],
      ["ARRAY_LENGTH", 0, "support.function.n1ql"],
      ["5", 0, "constant.numeric.n1ql"],
    ],
  },
  "nand2tetris-hdl": {
    opener: "/* ",
    expect: [
      ["// Xor gate", 0, "comment.line.double-slash"],
      ["=", 0, "keyword.operator"],
      ["CHIP", 0, "storage.type"],
      ["Xor", 1, "support.class"],
    ],
  },
  neon: {
    opener: "[ ( # #\"',:=@[] !` #,:=] : ,] ''' \"\"\" ' \" ",
    expect: [
      ["My App", 0, "string.quoted.double.neon"],
      [":", 0, "keyword.operator.assignment.key-value.neon"],
      ["parameters", 0, "entity.name.tag.neon"],
      ["8080", 0, "constant.numeric.integer.int.decimal.dec.neon"],
    ],
  },
  nevod: {
    opener: "/* ' \" ",
    expect: [
      ["// patterns", 0, "comment.line.double-slash.nevod"],
      ['"http"', 0, "string.quoted.double.nevod"],
      ["@namespace", 0, "keyword.control.nevod"],
      ["1", 0, "constant.numeric.nevod"],
    ],
  },
  openqasm: {
    opener: '/* " ',
    expect: [
      ["// Bell state", 0, "comment.line.double-slash"],
      ['"stdgates.inc"', 0, "string.quoted.double.openqasm"],
      ["OPENQASM", 0, "keyword.other.openqasm"],
      ["3.0", 0, "constant.numeric.openqasm"],
    ],
  },
  oz: {
    opener: "/* ' ",
    expect: [
      ["% factorial", 0, "comment.line.percentage.oz"],
      ["if", 0, "keyword.control.oz"],
      ["0", 0, "constant.numeric.oz"],
      ["[", 0, "punctuation.section.array.oz"],
    ],
  },
  pascaligo: {
    opener: '" (* ',
    expect: [
      ["// a counter", 0, "comment.block.ligo"],
      ["is", 0, "keyword.control.ligo"],
      ["type", 0, "entity.name.type.ligo"],
      ["Increment", 0, "variable.other.enummember.ligo"],
    ],
  },
  peoplecode: {
    opener: '/* <* " ',
    expect: [
      ["/* check the balance */", 0, "comment.block.psft.peoplecode"],
      ['"high"', 0, "string.quoted.double.psft.peoplecode"],
      ["=", 0, "keyword.operator.psft.peoplecode"],
      ["Local", 0, "storage.modifier.psft.peoplecode"],
    ],
  },
  "plant-uml": {
    opener: "@start a-z : \" ' /' skinparam << >> { title note ",
    expect: [
      ["' a comment", 0, "diagram.source.wsd comment.line.comment.source.wsd"],
      ['"Web Server"', 0, "diagram.source.wsd string.quoted.double.source.wsd"],
      ["@startuml", 0, "diagram.source.wsd keyword.control.diagram.source.wsd"],
      ["User", 0, "diagram.source.wsd support.variable.source.wsd"],
    ],
  },
  processing: {
    opener: "@ ( new [ assert class interface enum extends implements /* * ",
    expect: [
      ["=", 0, "keyword.operator.assignment.processing"],
      ["float", 0, "storage.type.primitive.processing"],
      [
        "setup",
        0,
        "meta.method.processing meta.method.identifier.processing entity.name.function.processing",
      ],
      ["size", 0, "meta.method.processing meta.method.body.processing support.function.processing"],
    ],
  },
  promql: {
    opener: "` ",
    expect: [
      ["# error ratio", 0, "comment.line.number-sign.promql"],
      ['"5.."', 0, "string.quoted.double.promql"],
      ["sum", 0, "keyword.operator.aggregator.promql'"],
      ["rate", 0, "support.function.promql"],
    ],
  },
  psl: {
    opener: 'export function a-zA-z_ a-zA-Z0-9_ ( local " <<< A-Za-z_ A-Za-z0-9_ ',
    expect: [
      ["# collect disk usage", 0, "comment.line.number-sign.psl"],
      ["OS", 0, "string.quoted.double.psl"],
      ["requires", 0, "keyword.control.psl"],
      ["lines", 0, "support.class.psl"],
    ],
  },
  purebasic: {
    opener: "; \" ' ",
    expect: [
      ["; window demo", 0, "comment.line.semicolon.purebasic"],
      ["Hello", 0, "string.quoted.double.purebasic"],
      ["Procedure", 0, "keyword.control.purebasic"],
      ["i", 1, "variable.other.purebasic storage.type.purebasic"],
    ],
  },
  q: {
    opener: 'x feature / \\ " ',
    expect: [
      ["/ trades table", 0, "comment.line.q"],
      ['"a string"', 0, "string.quoted.q"],
      ["select", 0, "keyword.other.q"],
      ["`IBM`MSFT`IBM", 0, "support.type.symbol.q"],
    ],
  },
  qore: {
    opener: "# /* =~ / !~ x/ s/ tr/ \" ' ",
    expect: [
      ["#!/usr/bin/env qore", 0, "comment.line.number-sign.qore"],
      ['!"', 0, "string.quoted.double.qore"],
      ["%new-style", 0, "meta.parseoption.qore keyword.control.parseoption.qore"],
      ["class", 1, "storage.type.class.qore"],
    ],
  },
  qsharp: {
    opener: "// / /// CCNOT CNOT CX CY CZ SWAP SX H S ",
    expect: [
      ["namespace", 0, "keyword.other.namespace.qsharp"],
      ["Result", 0, "storage.type.qsharp"],
      ["Demo", 0, "entity.name.type.namespace.qsharp"],
      ["H", 0, "support.function.quantum.qsharp"],
    ],
  },
  reason: {
    opener: "[ @ 1,3 :space: :alpha: : ? inherit method // /* /** ",
    expect: [
      ["/* a module */", 0, "comment.block"],
      ["string", 0, "support.type string.regexp"],
      ["=", 0, "keyword.control.less"],
      ["let", 0, "storage.type"],
    ],
  },
  rego: {
    opener: '$ " ` \\ { ',
    expect: [
      ["admin", 0, "string.quoted.double.rego"],
      ["package", 0, "keyword.other.rego"],
      ["count", 0, "meta.function-call.rego support.function.any-method.rego"],
      ["0", 0, "constant.numeric.rego"],
    ],
  },
  renpy: {
    opener: "# class a-zA-Z_ a-zA-Z_0-9 : ( A-Za-z_ A-Za-z0-9_ , def lambda @ ",
    expect: [
      [
        "Eileen",
        0,
        "meta.function-call.python.renpy meta.function-call.arguments.python.renpy string.quoted.double.single-line.python.renpy",
      ],
      ["define", 0, "keyword.python.renpy"],
      ["start", 0, "entity.name.section.python.renpy.label.renpy"],
      ["1", 0, "constant.numeric.integer.decimal.python.renpy"],
    ],
  },
  robotframework: {
    opener: "2 [ @& { * variables proměnné variabelen varijable muuttujat variablen variáveis ",
    expect: [
      [
        "SeleniumLibrary",
        0,
        "meta.section.settings.robotframework meta.setting.other.robotframework string.unquoted.argument.robotframework",
      ],
      [
        "*** Settings ***",
        0,
        "meta.section.settings.robotframework keyword.other.header.settings.robotframework",
      ],
      [
        "Valid Login",
        0,
        "meta.section.testcases.robotframework entity.name.function.testcase.name.robotframework",
      ],
      [
        "URL",
        0,
        "meta.section.variables.robotframework meta.variables.setting.robotframework meta.variable.assign.robotframework variable.name.readwrite.robotframework",
      ],
    ],
  },
  smali: {
    opener:
      ".method bridge varargs declared-synchronized public protected private abstract static final synchronized transient ",
    expect: [
      ["# entry point", 0, "comment.line.number-sign.smali"],
      ["out", 0, "string.interpolated.smali"],
      [";", 0, "entity.name.tag.smali"],
      ["sget-object", 0, "support.function.smali"],
    ],
  },
  smarty: {
    opener: "{ literal } {% * ' \" ",
    expect: [
      ["* the user list *}", 0, "comment.block.smarty"],
      [
        "on",
        0,
        "meta.tag.structure.li.start.html meta.attribute.class.html string.quoted.double.html",
      ],
      ["foreach", 0, "meta.embedded.line.tag.smarty source.smarty keyword.control.smarty"],
      ["h1", 0, "meta.tag.structure.h1.start.html entity.name.tag.html"],
    ],
  },
  sml: {
    opener: 'let sig fun and " functor structure signature funsig # identifier type ',
    expect: [
      ["demo", 0, "string.quoted.double.ml"],
      ["fun", 0, "meta.definition.fun.ml keyword.control.fun.ml"],
      ["length", 1, "meta.definition.fun.ml entity.name.function.ml"],
      ["0", 0, "meta.definition.fun.ml constant.numeric.ml"],
    ],
  },
  "solution-file": {
    opener: 'Microsoft Visual Studio Solution File # Project GlobalSection Global ( " ',
    expect: [
      ["17.0.31903.59", 0, "string.unquoted.version.solution"],
      ["Project", 0, "meta.block.solution keyword.block.start.solution"],
      [
        "Microsoft Visual Studio Solution File, Format Version 12.00",
        0,
        "entity.other.header.format.solution",
      ],
      [
        "SolutionConfigurationPlatforms",
        0,
        "meta.block.solution meta.block.solution meta.parens.solution variable.other.solution",
      ],
    ],
  },
  sqf: {
    opener: "# define A-Za-z_ ( ) /* \" ' [ { ",
    expect: [
      ["patrol_start", 0, "string.quoted.double.sqf"],
      ["private", 0, "keyword.declaration.sqf"],
      ["createGroup", 0, "support.function.sqf.unary"],
      ["1", 0, "constant.numeric.sqf"],
    ],
  },
  squirrel: {
    opener: "</ { class _A-Za-z _A-Za-z0-9 extends function :: <- /* // # ",
    expect: [
      ["=", 0, "meta.class-block.squirrel meta.block.squirrel keyword.operator.squirrel"],
      ["class", 1, "meta.class-block.squirrel storage.type.squirrel"],
      ["Counter", 0, "meta.class-block.squirrel entity.name.type.squirrel"],
      ["Counter", 1, "support.function.any-method.squirrel"],
    ],
  },
  stan: {
    opener: '# include "< /** / /* // " ',
    expect: [
      ["<", 0, "keyword.operator.comparison.stan"],
      ["int", 0, "storage.type.stan"],
      ["data", 0, "entity.name.type.stan"],
      ["normal", 0, "support.function.distribution.stan"],
    ],
  },
  supercollider: {
    opener: "\" ' /* ",
    expect: [
      ["// a sine tone", 0, "comment.single.supercollider"],
      ["var", 0, "keyword.control.supercollider"],
      ["SynthDef", 0, "entity.name.class.supercollider"],
      ["2", 0, "constant.numeric.supercollider"],
    ],
  },
  "t4-cs": {
    opener: "<#= <#@ <#+ <# ",
    expect: [
      ["C#", 0, "constant.t4 string.quoted.double.cs"],
      ["=", 0, "constant.t4 keyword.operator.assignment.cs"],
      ["template", 0, "constant.t4 entity.name.type.cs"],
      ["0", 0, "constant.t4 constant.numeric.decimal.cs"],
    ],
  },
  tap: {
    opener: "--- ",
    expect: [
      ["parses input", 0, "string.unquoted"],
      ["1..3", 0, "storage.modifier"],
      ["message", 0, "string.unquoted.plain.out.yaml entity.name.tag.yaml"],
      [":", 0, "punctuation.separator.key-value.mapping.yaml"],
    ],
  },
  textile: {
    opener: "h 1-6 <>= ( ) . bq fn 0-9 table ",
    expect: [
      [
        "A link",
        0,
        "markup.heading.textile meta.link.inline.textile string.other.link.title.textile",
      ],
      ["h1.", 0, "markup.heading.textile entity.name.tag.heading.textile"],
      ["*strong*", 0, "markup.heading.textile markup.bold.textile"],
      ['"', 0, "markup.heading.textile meta.link.inline.textile"],
    ],
  },
  tremor: {
    opener: '# " #{ ',
    expect: [
      ["# route events", 0, "comment.line.hash.tremor"],
      ["msg", 0, "string.quoted.double.tremor"],
      ["flow", 0, "keyword.control.builtin-type.tremor-deploy"],
      ["define", 0, "storage.statement.tremor-query"],
    ],
  },
  tt2: {
    opener: "[% - =~ # ' \" ",
    expect: [
      ["[%# list of users %]", 0, "comment.block.tt"],
      ["FOREACH", 0, "source.tt.tag source.tt.tag.content keyword.control.tt.loop"],
      ["10", 0, "source.tt.tag source.tt.tag.content constant.numeric.tt"],
    ],
  },
  typoscript: {
    opener: "= /* // # \" ' @ import <INCLUDE_TYPOSCRIPT: ",
    expect: [
      ["0", 0, "string.interpolated.typoscript"],
      ["PAGE", 0, "string.interpolated.typoscript support.class.cobject.typoscript"],
      ["[globalVar = GP:L = 1]", 0, "variable.other.typoscript"],
      ["#", 0, "comment.line.number-sign.typoscript punctuation.definition.comment.typoscript"],
    ],
  },
  unrealscript: {
    opener: "// /** / /* # include error call exec linenumber ' \" ",
    expect: [
      ["// a weapon", 0, "comment.line.double-slash.uc"],
      ["Game", 0, "meta.class.uc string.unquoted.uc"],
      ["function", 0, "meta.function.uc keyword.other.method.uc keyword.other.function.uc"],
      ["class", 0, "meta.class.uc storage.type.class.uc"],
    ],
  },
  velocity: {
    opener: "( #** # #* \" ' $ ! { ",
    expect: [
      ['"Users"', 0, "string.quoted.double.velocity"],
      ["#set", 0, "keyword.control.velocity"],
      ["name", 0, "entity.other.attribute-name.velocity"],
      ["$title", 0, "variable.other.velocity"],
    ],
  },
  warpscript: {
    opener: "/* // # \" ' <' ",
    expect: [
      ["'my.token'", 0, "string.quoted.double"],
      ["STORE", 0, "keyword"],
      ["bucketizer.mean", 0, "support.function"],
      ["1", 0, "constant.numeric"],
    ],
  },
  "web-idl": {
    opener: "cpp_quote ( SAFEARRAY \" ' # define d> a-zA-Z_ a-zA-Z0-9_ macro name ",
    expect: [
      ["Exposed", 0, "meta.modblock.webidl storage.modifier.modblock.key.webidl"],
      ["Greeter", 0, "meta.class-struct-block.webidl entity.name.type.webidl"],
      [
        "1",
        0,
        "meta.class-struct-block.webidl meta.function.webidl meta.parens.webidl constant.numeric.webidl",
      ],
      ["false", 0, "meta.block.webidl constant.language.webidl"],
    ],
  },
  wren: {
    opener: '/* | " construct static = + - * / % <= ',
    expect: [
      ["// a counter", 0, "comment.line.wren"],
      ['"', 1, "string.quoted.double.wren"],
      [
        "=",
        0,
        "meta.class meta.class.body.wren meta.method.wren meta.method.body.wren keyword.operator.assignment.wren",
      ],
      ["class", 0, "meta.class storage.modifier.wren"],
    ],
  },
  xquery: {
    opener: "jsoniq version (# (:~ <? (: \" ' < -_a-zA-Z0-9 -._a-zA-Z0-9 : ",
    expect: [
      ["(: books under 30 :)", 0, "comment.xquery"],
      ['"3.1"', 0, "string.xquery"],
      ["xquery", 0, "keyword.xquery"],
      ["year", 0, "punctuation.definition.tag.xquery entity.other.attribute-name.xquery"],
    ],
  },
  yang: {
    opener: "/* \" ' ",
    expect: [
      ["// a container", 0, "comment.line.source.yang"],
      ['"urn:example"', 0, "string.quoted.source.yang"],
      ["module", 0, "keyword.source.yang"],
      ["string", 0, "storage.type.source.yang"],
    ],
  },
};

/** The scopes (root left out) of the `nth` occurrence of `text` in `code`, which must be one token. */
function scopeOf(id: string, code: string, text: string, nth: number): string {
  const word = (i: number) => i >= 0 && i < code.length && /\w/.test(code[i]!);
  let at = -1;
  for (let k = 0; k <= nth; k++) {
    do at = code.indexOf(text, at + 1);
    while (
      at >= 0 &&
      ((/^\w/.test(text) && word(at - 1)) || (/\w$/.test(text) && word(at + text.length)))
    );
    if (at < 0) throw new Error(`no ${text}`);
  }
  let pos = 0;
  for (const t of scopeTokenizerFor(id)!(code)) {
    if (pos <= at && at < pos + t.content.length) {
      expect(t.content.trim(), `token at ${JSON.stringify(text)}`).toBe(text);
      return t.scopes.split(" ").slice(1).join(" ");
    }
    pos += t.content.length;
  }
  throw new Error("not covered");
}

describe("vendored grammars: languages and names", () => {
  it("every vendored language has a sample and expectations", () => {
    expect(Object.keys(LANGUAGES).sort()).toEqual(Object.keys(VENDOR_LANGUAGES).sort());
  });
  it("every fence name gives a tokenizer", () => {
    for (const name of Object.keys(VENDOR_NAMES)) {
      expect(hasScopes(name), name).toBe(true);
      expect(scopeTokenizerFor(name.toUpperCase()), name).toBeDefined();
    }
  });
});

describe("vendored grammars: scopes (vscode-textmate's)", () => {
  for (const [id, { expect: tokens }] of Object.entries(LANGUAGES))
    it(id, () => {
      const code = sample(id);
      const [root] = VENDOR_LANGUAGES[id]!;
      const toks = scopeTokenizerFor(id)!(code);
      expect(toks.map((t) => t.content).join("")).toBe(code);
      for (const t of toks) expect(t.scopes.split(" ")[0]).toBe(root);
      for (const [text, nth, scopes] of tokens)
        expect(scopeOf(id, code, text, nth), `${id}: ${JSON.stringify(text)}`).toBe(scopes);
    });
});

const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

/**
 * Languages whose begin delimiters nested on one line aren't linear: those embedding Shiki's HTML
 * grammar, which is superlinear on long lines of tags on the engine itself (`a < b ` repeated).
 */
const ONE_LINE_NESTING_SLOW = new Set(["etlua", "smarty"]);

// 4× the text should take ~4× the time; quadratic is 16×, the limit 12 (GC makes runs of tens of
// thousands of tokens noisy). Times under 1 ms are taken as 1 ms: noise at that size, not growth.
describe("vendored grammars: linear time", () => {
  for (const [id, { opener }] of Object.entries(LANGUAGES))
    it(id, () => {
      const run = scopeTokenizerFor(id)!;
      const flat = sample(id).replace(/\s+/g, " ").trim() + " ";
      const texts = (n: number): Record<string, string> => {
        const fill = (unit: string) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
        return {
          "a long line": fill(flat),
          ...(ONE_LINE_NESTING_SLOW.has(id) ? {} : { "nested on one line": fill(opener) }),
          "nested over lines": fill(opener + "\n"),
          unclosed: (opener + fill(flat + "\n")).slice(0, n),
        };
      };
      const small = texts(20_000);
      const large = texts(80_000);
      for (const kind of Object.keys(small)) {
        run(small[kind]!);
        let a = Infinity;
        let b = Infinity;
        for (let i = 0; i < 5; i++) {
          a = Math.min(
            a,
            cpu(() => run(small[kind]!)),
          );
          b = Math.min(
            b,
            cpu(() => run(large[kind]!)),
          );
        }
        expect(
          b / Math.max(a, 1),
          `${kind}: ${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`,
        ).toBeLessThan(12);
      }
    });
});
