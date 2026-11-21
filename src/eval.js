// Paraphrase eval, run in the browser against the real on-device model (served as eval.html; driven by e2e/eval.mjs, see README).
import { sdk } from './ai/sdk.js';
import { createHybrid, probePromptApi } from './ai/hybrid.js';
import { createDesk } from './ai/desk.js';
import { buildEmbargo } from './core/embargo.js';
import { DEMO_EMBARGO } from './demo.js';

const out = document.getElementById('out');
const emb = buildEmbargo({ id: 'eval', liftAt: new Date(Date.now() + 36e5).toISOString(), ...DEMO_EMBARGO });
const hybrid = createHybrid({ sdk, config: null, probe: probePromptApi });
const desk = createDesk({ hybrid });

window.runEval = async () => {
  const cases = await (await fetch('paraphrase.json')).json();
  const status = await hybrid.nanoStatus();
  if (status !== 'available') { out.textContent = `On-device model status: ${status}. Download it first (see README).`; return { status }; }
  const rows = [];
  for (const [label, list] of [['leak', cases.leaks], ['clean', cases.clean]]) {
    for (const draft of list) {
      const r = await desk.checkMeaning({ emb, draft, nano: true });
      rows.push({ label, draft, flagged: r.leaks.length, quotes: r.leaks.map((l) => `${l.factId}:${l.quote}`), dropped: r.dropped, error: r.error, source: r.source, ms: r.ms });
    }
  }
  const caught = rows.filter((r) => r.label === 'leak' && r.flagged > 0).length;
  const falseFlags = rows.filter((r) => r.label === 'clean' && r.flagged > 0).length;
  const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
  const pct = (p) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
  const result = { status, caught, leaks: cases.leaks.length, falseFlags, clean: cases.clean.length, p50_ms: pct(0.5), p95_ms: pct(0.95), allOnDevice: rows.every((r) => r.source === 'ON_DEVICE'), rows };
  out.textContent = `caught ${caught}/${cases.leaks.length} · false flags ${falseFlags}/${cases.clean.length} · p50 ${result.p50_ms} ms · p95 ${result.p95_ms} ms · all ON_DEVICE: ${result.allOnDevice}\n\n` +
    rows.map((r) => `${r.label.padEnd(5)} ${r.flagged ? 'FLAG' : '  - '} ${String(r.ms).padStart(6)} ms  ${r.draft}\n        ${r.quotes.map((q) => `«${q}»`).join(' ')}${r.error ? ' ERROR ' + r.error : ''}`).join('\n');
  window.EVAL_RESULT = result;
  return result;
};
document.getElementById('run').addEventListener('click', () => window.runEval());
