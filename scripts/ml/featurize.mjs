// Turn labelled messages (JSONL: {text, label}) into the scanner model's feature vectors,
// using the app's own js/scan-ai.js so training and the phone see exactly the same features.
//   node scripts/ml/featurize.mjs in1.jsonl [in2.jsonl ...] > vectors.json
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";
import { fileURLToPath } from "node:url";
// load the app's browser script as-is; it puts SF_SCAN_AI on the global object
runInThisContext(readFileSync(fileURLToPath(new URL("../../js/scan-ai.js", import.meta.url)), "utf8"));
const AI = globalThis.SF_SCAN_AI;
const rows = [];
for (const file of process.argv.slice(2))
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    rows.push({ y: r.label === "scam" ? 1 : 0, cat: r.cat || "", hard: !!r.hard, src: file.split("/").pop(),
      text: r.text, x: AI.vector(r.text).map(([k, h, v]) => [h, +v.toFixed(5), k]) });
  }
process.stdout.write(JSON.stringify(rows));
