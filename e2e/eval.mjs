// usage: node e2e/eval.mjs <debugPort> [baseUrl] [out.json]
// Chrome must already be running with the on-device model and `npm run serve` serving dist/.
import { writeFileSync } from 'node:fs';
import { connect } from './cdp.mjs';
const [, , port = '9461', base = 'http://localhost:5273', outFile] = process.argv;
const c = await connect(port);
await c.goto(`${base}/eval.html`);
const r = await c.evalJs('window.runEval()', { timeout: 600000 });
c.close();
if (outFile) writeFileSync(outFile, JSON.stringify(r, null, 1));
if (!r.rows) { console.log(r); process.exit(1); }
console.log(`caught ${r.caught}/${r.leaks} | false flags ${r.falseFlags}/${r.clean} | p50 ${r.p50_ms} ms | p95 ${r.p95_ms} ms | all ON_DEVICE ${r.allOnDevice}`);
for (const x of r.rows) console.log(`${x.label.padEnd(5)} flags=${x.flagged} dropped=${x.dropped} ${String(x.ms).padStart(5)}ms ${x.draft.slice(0, 58)} -> ${JSON.stringify(x.quotes)}`);
process.exit(0);
