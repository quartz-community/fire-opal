// Expands a word regex's source (`\b(?:…)\b` made of letters, digits, `_`, `(?:…|…)` groups,
// `[a-b]` ranges and `?`) into every word it matches, in the regex's order. For checking word
// lists against Prism's grammar.
export function expandWords(source: string): string[] {
  let i = 0;
  const alternation = (): string[] => {
    const out: string[] = [];
    for (;;) {
      out.push(...sequence());
      if (source[i] !== "|") return out;
      i++;
    }
  };
  const sequence = (): string[] => {
    let words = [""];
    while (i < source.length && source[i] !== "|" && source[i] !== ")") {
      let item: string[];
      if (source.startsWith("\\b", i)) {
        i += 2;
        continue;
      } else if (source.startsWith("(?:", i)) {
        i += 3;
        item = alternation();
        if (source[i++] !== ")") throw new Error(`unclosed group in ${source}`);
      } else if (source[i] === "[") {
        const close = source.indexOf("]", i);
        const body = source.slice(i + 1, close);
        if (!/^.-.$/.test(body)) throw new Error(`unsupported class [${body}]`);
        item = [];
        for (let c = body.charCodeAt(0); c <= body.charCodeAt(2); c++)
          item.push(String.fromCharCode(c));
        i = close + 1;
      } else if (/\w/.test(source[i]!)) {
        item = [source[i++]!];
      } else throw new Error(`unsupported ${source[i]} in ${source}`);
      if (source[i] === "?") {
        i++;
        item = [...item, ""];
      }
      words = words.flatMap((w) => item.map((x) => w + x));
    }
    return words;
  };
  const words = alternation();
  if (i !== source.length) throw new Error(`unexpected ${source[i]} in ${source}`);
  return words;
}
