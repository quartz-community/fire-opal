// Character classes exactly as JavaScript regexes (without the `u` flag) define them, by UTF-16
// code unit: what `\w`, `\d`, `\s` and `.` match, and where `\b` is.

/** `\w`: [A-Za-z0-9_] */
export function isWord(c: number): boolean {
  return (
    (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) || c === 0x5f
  );
}

/** `\d`: [0-9] */
export function isDigit(c: number): boolean {
  return c >= 0x30 && c <= 0x39;
}

/** `\s`: WhiteSpace and LineTerminator as ECMAScript defines them. */
export function isSpace(c: number): boolean {
  if (c <= 0x20) return c === 0x20 || (c >= 0x09 && c <= 0x0d);
  if (c < 0xa0) return false;
  return (
    c === 0xa0 ||
    c === 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 ||
    c === 0x2029 ||
    c === 0x202f ||
    c === 0x205f ||
    c === 0x3000 ||
    c === 0xfeff
  );
}

/** A line terminator: what `.` doesn't match. */
export function isLineTerminator(c: number): boolean {
  return c === 0x0a || c === 0x0d || c === 0x2028 || c === 0x2029;
}

/** The code unit at `i`, or -1 outside the text (where `\b` and `\w` see a non-word). */
export function at(text: string, i: number): number {
  return i >= 0 && i < text.length ? text.charCodeAt(i) : -1;
}

/** Whether there is a `\b` at `i`. */
export function isBoundary(text: string, i: number): boolean {
  const before = at(text, i - 1);
  const after = at(text, i);
  return (before >= 0 && isWord(before)) !== (after >= 0 && isWord(after));
}

/** Whether `text` has `word` at `i` with `\b` on both sides. */
export function wordAt(text: string, i: number, word: string): boolean {
  return text.startsWith(word, i) && isBoundary(text, i) && isBoundary(text, i + word.length);
}

/** The end of the `.*` that starts at `i`: the next line terminator, or the end of the text. */
export function lineEnd(text: string, i: number): number {
  while (i < text.length && !isLineTerminator(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\s*` that starts at `i`. */
export function skipSpace(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

/** `[$\w\xA0-\uFFFF]`: a character of a JavaScript identifier as Prism's grammars have it. */
export function isIdPartLoose(c: number): boolean {
  return c === 0x24 || c >= 0xa0 || isWord(c);
}

/** `(?!\s)[$\w\xA0-\uFFFF]` */
export function isIdPart(c: number): boolean {
  return isIdPartLoose(c) && !isSpace(c);
}

/** `(?!\s)[_$a-zA-Z\xA0-\uFFFF]`: the first character of an identifier. */
export function isIdStart(c: number): boolean {
  if (c < 0xa0)
    return c === 0x24 || c === 0x5f || (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
  return !isSpace(c);
}

/** Whether `^` with the `m` flag holds at `i`: the start of the text or of a line. */
export function isLineStart(text: string, i: number): boolean {
  return i === 0 || (i <= text.length && isLineTerminator(text.charCodeAt(i - 1)));
}
