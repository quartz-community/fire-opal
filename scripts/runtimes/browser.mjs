// The smoke test in a browser (bundled by scripts/runtimes/check.mjs): posts its output, or its
// error, to the page's server.
import * as core from "../../dist/core.js";
import { smoke } from "./smoke.mjs";

let body;
try {
  body = JSON.stringify({ ok: await smoke(core), ua: navigator.userAgent });
} catch (e) {
  body = JSON.stringify({ error: String(e && e.stack ? e.stack : e) });
}
await fetch("/result", { method: "POST", body });
