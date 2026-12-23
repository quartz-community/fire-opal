// The smoke test on a server runtime (Node, Bun, Deno), against the build (dist/): prints its
// output as JSON. Usage: <runtime> scripts/runtimes/run.mjs
import * as core from "../../dist/core.js";
import { smoke } from "./smoke.mjs";

console.log(JSON.stringify(await smoke(core)));
