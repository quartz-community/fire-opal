// Dev-only: a snippet's rich tokens, one per line. CODE='…' tsx scripts/textmate/rich.ts <lang>
import { tokenizerFor } from "../../src/index";
const rich = tokenizerFor(process.argv[2]!, { tokens: "rich" })!;
const walk = (items: any[], d: number) => {
  for (const t of items) {
    if (typeof t === "string") console.log(" ".repeat(d) + JSON.stringify(t));
    else if (typeof t.content === "string")
      console.log(
        " ".repeat(d) +
          `${t.type}${t.alias ? "." + [t.alias].flat().join(".") : ""} ${JSON.stringify(t.content)}`,
      );
    else {
      console.log(" ".repeat(d) + `${t.type}${t.alias ? "." + [t.alias].flat().join(".") : ""}:`);
      walk(t.content, d + 2);
    }
  }
};
walk(rich(process.env.CODE!.replace(/\\n/g, "\n")), 0);
