// One-off parity check on files outside the repo: tsx scripts/check-files.ts <language> <files...>
import fs from "node:fs";
import { tokenizerFor } from "../src/languages";
import { canonical } from "../test/parity/fuzz";
import { oracleTokens } from "../test/parity/oracle";

const [language, ...files] = process.argv.slice(2);
const run = tokenizerFor(language!)!;
let same = 0;
const differing: string[] = [];
for (const f of files) {
  const text = fs.readFileSync(f, "utf8");
  const ours = JSON.stringify(canonical(run(text)));
  const theirs = JSON.stringify(oracleTokens(text, language!));
  if (ours === theirs) same++;
  else differing.push(f);
}
console.log(
  JSON.stringify({ language, files: files.length, same, differing: differing.slice(0, 10) }),
);
