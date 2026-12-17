// MongoDB as Obsidian has it: prism-mongodb.js extends JavaScript as it is when it loads, after
// js-extras, jsdoc and js-templates have changed JavaScript (doc comments, methods, imports,
// tagged templates, … are all there). It adds `property` (greedy, a quoted string or a name
// before `:`, with MongoDB's operators as `keyword` inside) before `string`, gives `string` an
// inside of its own (`url` and `entity`: an IPv4 address) and adds `builtin` (aliased `keyword`)
// before `constant`. No hook applies: js-templates' after-tokenize hook checks the language name
// (javascript, js, typescript, ts, jsx, tsx), so tagged templates keep their `embedded-code`
// token as it is.
//
// Every pattern JavaScript has is JavaScript's matcher. The patterns whose grammar refers to the
// language itself (doc comments' code, template interpolations, parameters, imports, exports)
// get grammar objects of their own, with MongoDB inside (Prism's `extend` clones JavaScript, so
// its copies point to MongoDB); the others are JavaScript's own pattern objects (Prism's copies
// are alike: the suite checks it).
import { at, isBoundary, isDigit, isIdPart, isIdStart, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { quotedEnd } from "./clike";
import type { LanguageDefinition } from "./definition";
import { javascript, jsMatchers as js, parts } from "./javascript";
import { createJsdoc } from "./jsdoc";

const DQUOTE = 0x22;
const SQUOTE = 0x27;
const COLON = 0x3a;

// ------------------------------------------------------------------------------------ operators

/** prism-mongodb.js's `operators`, as written (duplicates and all: they change nothing). */
const OPERATORS = [
  // query and projection
  "$eq",
  "$gt",
  "$gte",
  "$in",
  "$lt",
  "$lte",
  "$ne",
  "$nin",
  "$and",
  "$not",
  "$nor",
  "$or",
  "$exists",
  "$type",
  "$expr",
  "$jsonSchema",
  "$mod",
  "$regex",
  "$text",
  "$where",
  "$geoIntersects",
  "$geoWithin",
  "$near",
  "$nearSphere",
  "$all",
  "$elemMatch",
  "$size",
  "$bitsAllClear",
  "$bitsAllSet",
  "$bitsAnyClear",
  "$bitsAnySet",
  "$comment",
  "$elemMatch",
  "$meta",
  "$slice",
  // update
  "$currentDate",
  "$inc",
  "$min",
  "$max",
  "$mul",
  "$rename",
  "$set",
  "$setOnInsert",
  "$unset",
  "$addToSet",
  "$pop",
  "$pull",
  "$push",
  "$pullAll",
  "$each",
  "$position",
  "$slice",
  "$sort",
  "$bit",
  // aggregation pipeline stages
  "$addFields",
  "$bucket",
  "$bucketAuto",
  "$collStats",
  "$count",
  "$currentOp",
  "$facet",
  "$geoNear",
  "$graphLookup",
  "$group",
  "$indexStats",
  "$limit",
  "$listLocalSessions",
  "$listSessions",
  "$lookup",
  "$match",
  "$merge",
  "$out",
  "$planCacheStats",
  "$project",
  "$redact",
  "$replaceRoot",
  "$replaceWith",
  "$sample",
  "$set",
  "$skip",
  "$sort",
  "$sortByCount",
  "$unionWith",
  "$unset",
  "$unwind",
  "$setWindowFields",
  // aggregation pipeline operators
  "$abs",
  "$accumulator",
  "$acos",
  "$acosh",
  "$add",
  "$addToSet",
  "$allElementsTrue",
  "$and",
  "$anyElementTrue",
  "$arrayElemAt",
  "$arrayToObject",
  "$asin",
  "$asinh",
  "$atan",
  "$atan2",
  "$atanh",
  "$avg",
  "$binarySize",
  "$bsonSize",
  "$ceil",
  "$cmp",
  "$concat",
  "$concatArrays",
  "$cond",
  "$convert",
  "$cos",
  "$dateFromParts",
  "$dateToParts",
  "$dateFromString",
  "$dateToString",
  "$dayOfMonth",
  "$dayOfWeek",
  "$dayOfYear",
  "$degreesToRadians",
  "$divide",
  "$eq",
  "$exp",
  "$filter",
  "$first",
  "$floor",
  "$function",
  "$gt",
  "$gte",
  "$hour",
  "$ifNull",
  "$in",
  "$indexOfArray",
  "$indexOfBytes",
  "$indexOfCP",
  "$isArray",
  "$isNumber",
  "$isoDayOfWeek",
  "$isoWeek",
  "$isoWeekYear",
  "$last",
  "$last",
  "$let",
  "$literal",
  "$ln",
  "$log",
  "$log10",
  "$lt",
  "$lte",
  "$ltrim",
  "$map",
  "$max",
  "$mergeObjects",
  "$meta",
  "$min",
  "$millisecond",
  "$minute",
  "$mod",
  "$month",
  "$multiply",
  "$ne",
  "$not",
  "$objectToArray",
  "$or",
  "$pow",
  "$push",
  "$radiansToDegrees",
  "$range",
  "$reduce",
  "$regexFind",
  "$regexFindAll",
  "$regexMatch",
  "$replaceOne",
  "$replaceAll",
  "$reverseArray",
  "$round",
  "$rtrim",
  "$second",
  "$setDifference",
  "$setEquals",
  "$setIntersection",
  "$setIsSubset",
  "$setUnion",
  "$size",
  "$sin",
  "$slice",
  "$split",
  "$sqrt",
  "$stdDevPop",
  "$stdDevSamp",
  "$strcasecmp",
  "$strLenBytes",
  "$strLenCP",
  "$substr",
  "$substrBytes",
  "$substrCP",
  "$subtract",
  "$sum",
  "$switch",
  "$tan",
  "$toBool",
  "$toDate",
  "$toDecimal",
  "$toDouble",
  "$toInt",
  "$toLong",
  "$toObjectId",
  "$toString",
  "$toLower",
  "$toUpper",
  "$trim",
  "$trunc",
  "$type",
  "$week",
  "$year",
  "$zip",
  "$count",
  "$dateAdd",
  "$dateDiff",
  "$dateSubtract",
  "$dateTrunc",
  "$getField",
  "$rand",
  "$sampleRate",
  "$setField",
  "$unsetField",
  // aggregation pipeline query modifiers
  "$comment",
  "$explain",
  "$hint",
  "$max",
  "$maxTimeMS",
  "$min",
  "$orderby",
  "$query",
  "$returnKey",
  "$showDiskLoc",
  "$natural",
];

const OPERATOR_SET = new Set(OPERATORS);

/**
 * `^(['"])?(?:\$eq|\$gt|…)\b(?:\1)?$`: the whole text, if it is an operator, alone or after a
 * quote, with the same quote after it or not. `^` and `$` (no `m` flag) are the text's ends, so
 * the alternatives' order (`$gt` before `$gte`) doesn't matter: only one of them can reach the
 * end. Every operator ends with a word character and the text ends or a quote follows it, so `\b`
 * always holds. Without the quote, the text starts with `$` (no quote to give back).
 */
const operatorKeyword: Matcher = (text, from) => {
  if (from !== 0) return null;
  const n = text.length;
  const whole = { index: 0, length: n };
  if (OPERATOR_SET.has(text)) return whole;
  const q = at(text, 0);
  if (q !== DQUOTE && q !== SQUOTE) return null;
  if (OPERATOR_SET.has(text.slice(1))) return whole;
  if (n > 2 && text.charCodeAt(n - 1) === q && OPERATOR_SET.has(text.slice(1, n - 1))) return whole;
  return null;
};

// ------------------------------------------------------------------------------------- property

/** `(?=\s*:)` at `e`. */
function colonAfter(text: string, e: number): boolean {
  return at(text, skipSpace(text, e)) === COLON;
}

/** The end of `(?:(?!\s)[$\w\xA0-￿])*` from `i`. */
function idPartsEnd(text: string, i: number): number {
  while (i < text.length && isIdPart(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `(?:(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1|(?!\s)[_$a-zA-Z\xA0-￿](?:(?!\s)[$\w\xA0-￿])*)(?=\s*:)`,
 * greedy, no lookbehind: a quoted string or a name, then `:` after spaces. At a quote only the
 * string can start (it has one end: the first unescaped quote; a line break or the text's end
 * leaves it unclosed); at a name start only the name, whose end is the end of its run (a shorter
 * name has a name character next, neither space nor `:`). Every name start in a run has the same
 * end, so a run that fails is skipped whole; a name may start anywhere in a word (no `\b`).
 *
 * Where the first match from a position is doesn't depend on where the search started (positions
 * are visited unit by unit: a quote, a run, another character), so the search is memoized on the
 * text: rematches search again from many places.
 */
const property: Matcher = (text, from) => {
  if (nextOccurrence(text, ":", from) < 0) return null;
  const n = text.length;
  const s = memoized(memo(text, "mongodb-property"), from, (k) => {
    if (k >= n) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === DQUOTE || c === SQUOTE) {
      const e = quotedEnd(text, k);
      return e >= 0 && colonAfter(text, e) ? { done: k } : k + 1;
    }
    if (isIdStart(c)) {
      const e = idPartsEnd(text, k + 1);
      return colonAfter(text, e) ? { done: k } : e;
    }
    return k + 1;
  });
  if (s < 0) return null;
  const c = text.charCodeAt(s);
  const e = c === DQUOTE || c === SQUOTE ? quotedEnd(text, s) : idPartsEnd(text, s + 1);
  return { index: s, length: e - s };
};

// ------------------------------------------------------------------------------- string inside

/** `[-\w@:%.+~#=]` */
function isHostChar(c: number): boolean {
  return (
    isWord(c) ||
    c === 0x2d ||
    c === 0x40 ||
    c === 0x3a ||
    c === 0x25 ||
    c === 0x2e ||
    c === 0x2b ||
    c === 0x7e ||
    c === 0x23 ||
    c === 0x3d
  );
}

/** `[a-z0-9()]` with `i` (no `u`: ASCII letters only) */
function isTldChar(c: number): boolean {
  return (
    (c >= 0x61 && c <= 0x7a) ||
    (c >= 0x41 && c <= 0x5a) ||
    (c >= 0x30 && c <= 0x39) ||
    c === 0x28 ||
    c === 0x29
  );
}

/** `[-\w()@:%+.~#?&/=]` */
function isPathChar(c: number): boolean {
  return isHostChar(c) || c === 0x28 || c === 0x29 || c === 0x3f || c === 0x26 || c === 0x2f;
}

/** ASCII letter `c` (lower case) at `i`, either case. */
function letterAt(text: string, i: number, c: number): boolean {
  return (at(text, i) | 0x20) === c;
}

/**
 * `https?:\/\/[-\w@:%.+~#=]{1,256}\.[a-z0-9()]{1,6}\b[-\w()@:%+.~#?&/=]*` (flag `i`) at `s`: the
 * end, or -1. The host takes up to 256 characters (it takes `.` too) and gives them back until a
 * `.` follows; the top-level part takes up to 6 and gives them back until `\b` holds after it;
 * the path can't fail. The first split that works, longest host first, is the match.
 */
function urlAt(text: string, s: number): number {
  if (!(
    letterAt(text, s, 0x68) &&
    letterAt(text, s + 1, 0x74) &&
    letterAt(text, s + 2, 0x74) &&
    letterAt(text, s + 3, 0x70)
  ))
    return -1;
  let k = s + 4;
  if (letterAt(text, k, 0x73)) k++;
  if (!(at(text, k) === 0x3a && at(text, k + 1) === 0x2f && at(text, k + 2) === 0x2f)) return -1;
  const a = k + 3;
  const n = text.length;
  let r = a;
  while (r < n && r - a < 256 && isHostChar(text.charCodeAt(r))) r++;
  for (let d = r; d > a; d--) {
    if (text.charCodeAt(d) !== 0x2e) continue;
    const t = d + 1;
    let m = t;
    while (m < n && m - t < 6 && isTldChar(text.charCodeAt(m))) m++;
    for (let e = m; e > t; e--) {
      if (!isBoundary(text, e)) continue;
      while (e < n && isPathChar(text.charCodeAt(e))) e++;
      return e;
    }
  }
  return -1;
}

/** The url pattern: the first `h` or `H` that starts one. */
const url: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if ((text.charCodeAt(i) | 0x20) !== 0x68) continue;
    const e = urlAt(text, i);
    if (e >= 0) return { index: i, length: e - i };
  }
  return null;
};

/**
 * `[01]?\d\d?|2[0-4]\d|25[0-5]` as the whole of `text[i, e)` (the digits of one octet): 1 or 2
 * digits, or 3 that start with 0 or 1, or 200-255. An octet is followed by `.` or (the last) by
 * `\b`, and a digit is neither: so the octet is always a whole run of digits.
 */
function isOctet(text: string, i: number, e: number): boolean {
  const len = e - i;
  if (len === 1 || len === 2) return true;
  if (len !== 3) return false;
  const a = text.charCodeAt(i);
  if (a === 0x30 || a === 0x31) return true;
  if (a !== 0x32) return false;
  const b = text.charCodeAt(i + 1);
  if (b < 0x35) return true;
  return b === 0x35 && text.charCodeAt(i + 2) <= 0x35;
}

/** The end of the digits from `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b(?:(?:[01]?\d\d?|2[0-4]\d|25[0-5])\.){3}(?:[01]?\d\d?|2[0-4]\d|25[0-5])\b` at `s`: the end, or
 * -1. Each octet is a whole run of digits (see {@link isOctet}), the last one followed by a
 * character that isn't a word character.
 */
function ipv4At(text: string, s: number): number {
  let k = s;
  for (let part = 0; part < 4; part++) {
    const e = digitsEnd(text, k);
    if (e === k || !isOctet(text, k, e)) return -1;
    if (part < 3) {
      if (at(text, e) !== 0x2e) return -1;
      k = e + 1;
    } else {
      const c = at(text, e);
      return c >= 0 && isWord(c) ? -1 : e;
    }
  }
  return -1;
}

/** The entity pattern: the first digit after a non-word character that starts an address. */
const entity: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const e = ipv4At(text, i);
      if (e >= 0) return { index: i, length: e - i };
    }
    // past the word: no `\b` before a word character inside it
    while (i + 1 < text.length && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

export const mongodb: Grammar = {};

/** JavaScript's pattern (or patterns) of a type. */
const jsPattern = (type: string) => javascript[type] as Pattern & Pattern[];

const jsTemplates = jsPattern("template-string");

const builtin: Pattern = {
  match: words([
    "ObjectId",
    "Code",
    "BinData",
    "DBRef",
    "Timestamp",
    "NumberLong",
    "NumberDecimal",
    "MaxKey",
    "MinKey",
    "RegExp",
    "ISODate",
    "UUID",
  ]),
  alias: "keyword",
};

Object.assign(mongodb, {
  "doc-comment": {
    match: js.docComment,
    alias: "comment",
    inside: { rest: createJsdoc(mongodb, parts) },
  },
  comment: jsPattern("comment"),
  hashbang: jsPattern("hashbang"),
  "template-string": [
    ...jsTemplates.slice(0, 5),
    {
      match: js.template,
      greedy: true,
      inside: {
        "template-punctuation": { match: js.templatePunctuation, alias: "string" },
        interpolation: {
          match: js.interpolation,
          inside: {
            "interpolation-punctuation": {
              match: js.interpolationPunctuation,
              alias: "punctuation",
            },
            rest: mongodb,
          },
        },
        string: { match: js.everything },
      },
    },
  ],
  "string-property": jsPattern("string-property"),
  property: { match: property, greedy: true, inside: { keyword: { match: operatorKeyword } } },
  string: {
    match: js.string,
    greedy: true,
    inside: {
      url: { match: url, greedy: true },
      entity: { match: entity, greedy: true },
    },
  },
  "class-name": jsPattern("class-name"),
  regex: jsPattern("regex"),
  "method-variable": jsPattern("method-variable"),
  "function-variable": jsPattern("function-variable"),
  parameter: [
    { match: js.parameterOfFunction, inside: mongodb },
    { match: js.parameterBeforeArrow, inside: mongodb },
    { match: js.parameterOfArrow, inside: mongodb },
    { match: js.parameterOfMethod, inside: mongodb },
  ],
  "known-class-name": jsPattern("known-class-name"),
  builtin,
  constant: jsPattern("constant"),
  imports: { match: jsPattern("imports").match, inside: mongodb },
  exports: { match: jsPattern("exports").match, inside: mongodb },
  keyword: jsPattern("keyword"),
  boolean: jsPattern("boolean"),
  method: jsPattern("method"),
  function: jsPattern("function"),
  number: jsPattern("number"),
  "literal-property": jsPattern("literal-property"),
  spread: jsPattern("spread"),
  arrow: jsPattern("arrow"),
  operator: jsPattern("operator"),
  "property-access": jsPattern("property-access"),
  "maybe-class-name": jsPattern("maybe-class-name"),
  dom: jsPattern("dom"),
  console: jsPattern("console"),
  punctuation: jsPattern("punctuation"),
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "mongodb", grammar: mongodb };
