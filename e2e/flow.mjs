// End-to-end run of the film path in a real Chrome with Nano, with screenshots.
// usage: node e2e/flow.mjs <debugPort> <outDir> [--stub-cloud]
// Needs: `node serve.mjs 5273` serving dist/, Chrome started with --remote-debugging-port=<port> and the model.
// --stub-cloud replaces ONLY the cloud call with a local echo (use while the Firebase key refuses localhost).
// Without it the cloud calls are real; the run FAILS if the cloud answer is not IN_CLOUD.
import { mkdirSync } from 'node:fs';
import { connect } from './cdp.mjs';

const [, , port, out, flag] = process.argv;
const STUB = flag === '--stub-cloud';
const BASE = 'http://localhost:5273/';
mkdirSync(out, { recursive: true });

const base = `http://127.0.0.1:${port}`;
const old = (await (await fetch(`${base}/json`)).json()).filter((t) => t.type === 'page');
await fetch(`${base}/json/new?about:blank`, { method: 'PUT' });
for (const t of old) await fetch(`${base}/json/close/${t.id}`);
const c = await connect(port);
await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
const q = (js) => c.evalJs(js);
const waitFor = async (js, ms = 60000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await q(js)) return true; await c.sleep(300); } return false; };
const load = async (url = BASE) => {
  await c.send('Page.navigate', { url }); await c.sleep(1200);
  await waitFor('document.documentElement.dataset.ready === "1"', 20000);
};
const shot = async (n) => { await c.sleep(500); await c.shot(`${out}/${n}.png`); };
const click = (sel) => q(`(document.querySelector(${JSON.stringify(sel)}).click(), true)`);
const text = (sel) => q(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);

// 0. clean slate: wipe this origin's IndexedDB so the run is repeatable
await load();
await q('new Promise((r) => { const d = indexedDB.deleteDatabase("hold-for-release"); d.onsuccess = d.onerror = d.onblocked = () => r(true); })');
await load();
if (STUB) {
  await q(`(() => { window.__realRun = __hfr.hybrid.run; __hfr.hybrid.run = async (kind, prompt) => {
    if (!kind.startsWith('cloud')) return window.__realRun(kind, prompt);
    const body = prompt.split('\\n\\n').slice(1).join('\\n\\n');
    const text = prompt.startsWith('Write three headline') ? body.split('. ').slice(0, 3).map((s, i) => 'Headline ' + (i + 1) + ': ' + s.replace(/\\.$/, '')).join('\\n') : body.replace(/^(\\[?\\w)/, (m) => m.toUpperCase());
    await new Promise((r) => setTimeout(r, 700));
    return { text, source: 'IN_CLOUD', ms: 700 };
  }; return true; })()`);
}

// 1. empty register
check('S1 empty register shows the demo call to action', (await text('main')).includes('Nothing is embargoed yet'));
await shot('01-register-empty');

// 2. register an embargo by filling the real form
await q(`(() => {
  const f = document.querySelector('#regform');
  const set = (n, v) => { f[n].value = v; f[n].dispatchEvent(new Event('input', { bubbles: true })); };
  set('title', 'Corvane Robotics, Q3 2026 results');
  set('time', '16:00');
  set('source', 'Corvane Robotics Reports Third Quarter 2026 Results. Revenue for the third quarter was $412.7 million, up 18% from the prior year. Adjusted operating margin reached 21.4%. Corvane will acquire Halden Optics for $96 million in cash, expected to close in the first quarter of 2027. The company is raising full-year revenue guidance to a range of $1.58 billion to $1.62 billion.');
  set('names', 'Corvane Robotics, Halden Optics');
  set('phrases', 'raising full-year revenue guidance');
  return true; })()`);
await shot('02-register-filled');
await q('(document.querySelector("#regform").requestSubmit(), true)');
await waitFor('__hfr.S.embs.length === 1');
check('M1 register: embargo saved, desk opens', (await q('__hfr.S.view')) === 'desk' && (await q('__hfr.S.embs[0].facts.length')) >= 6, `facts=${await q('__hfr.S.embs[0].facts.length')}`);
check('M1 lift stored in UTC and shown in ET + local', /ET/.test(await text('#band')) && /GMT|UTC|[A-Z]{3,5}/.test(await text('#band')), (await text('#band')).replace(/\n+/g, ' | '));

// 3. paste the draft (the demo draft)
await click('[data-act=demo-draft]');
await c.sleep(400);
const marks = await q('[...document.querySelectorAll("#bd mark")].map((m) => m.className + ":" + m.textContent)');
check('M2 exact figure and name marks before any model call', marks.some((m) => m.startsWith('m-figure:$412.7')) && marks.some((m) => m.startsWith('m-name:Corvane')), marks.join(' | '));
check('M2 no model has run yet (log empty)', (await q('__hfr.S.log.length')) === 0);
await shot('03-desk-exact');

// 4. on-device meaning check
await click('[data-act=meaning]');
await waitFor('__hfr.S.meaning.status === "done" || __hfr.S.meaning.status === "error"', 120000);
const m = await q('JSON.stringify({ s: __hfr.S.meaning.status, n: __hfr.S.meaning.leaks.length, src: __hfr.S.meaning.source, ms: __hfr.S.meaning.ms })');
const mm = JSON.parse(m);
check('M3 meaning check ran ON_DEVICE and found the three hidden facts', mm.s === 'done' && mm.src === 'ON_DEVICE' && mm.n === 3, m);
check('M3 meaning marks drawn in the draft', (await q('document.querySelectorAll("#bd mark.m-paraphrase").length')) === 3);
await shot('04-desk-meaning');

// 5. Polish with AI before the lift -> outbound preview with placeholders
await click('[data-act=polish]');
await waitFor('__hfr.S.view === "outbound"');
const wire = await text('#wire');
check('M5 preview shows placeholders and none of the facts', /\[FIG_1\]/.test(wire) && !/412\.7|nearly a fifth|optics maker|Corvane|annual outlook/i.test(wire), wire.split('\n').pop().slice(0, 140));
check('M5 pre-lift route is ONLY_IN_CLOUD with tokenized payload', (await q('__hfr.S.prep.route.mode + "/" + __hfr.S.prep.route.payload')) === 'ONLY_IN_CLOUD/tokenized');
await shot('05-outbound-preview');
await click('[data-act=send]');
await waitFor('__hfr.S.result', 60000);
const r1 = JSON.parse(await q('JSON.stringify({ ok: __hfr.S.result.ok, src: __hfr.S.result.source, err: (__hfr.S.result.error || "").slice(0, 160), t: (__hfr.S.result.text || "").slice(0, 200) })'));
if (STUB) check('M5 (cloud STUBBED) reply restored with the real figures on the device', r1.ok && /412\.7/.test(r1.t) && r1.src === 'IN_CLOUD', JSON.stringify(r1));
else check('M5 LIVE cloud reply IN_CLOUD, real figures restored', r1.ok && r1.src === 'IN_CLOUD' && /412\.7/.test(r1.t), JSON.stringify(r1));
await shot('06-outbound-reply');

// 6. the log
const log = JSON.parse(await q('JSON.stringify(__hfr.S.log.map((l) => ({ t: l.task, src: l.source, b: l.bytesOut, ph: l.phase })))'));
check('M7 log has the on-device check (0 bytes) and the placeholder cloud call', log.some((l) => l.t === 'meaning check' && l.src === 'ON_DEVICE' && l.b === 0) && log.some((l) => l.t === 'polish' && l.ph === 'before lift'), JSON.stringify(log));
await shot('07-outbound-log');

// 7. lift flip without a reload
await click('[data-view=desk]');
await click('[data-act=lift60]');
await c.sleep(500);
check('M6 demo button re-arms the lift at now + 60 s (HOLD)', /HOLD/.test(await text('#band')));
await shot('08-hold-countdown');
await waitFor('document.querySelector("#band").classList.contains("cleared")', 90000);
check('M6 badge flips to CLEARED with no reload', /CLEARED/.test(await text('#band')));
await shot('09-cleared');
await click('[data-act=headlines]');
await waitFor('__hfr.S.view === "outbound"');
const wire2 = await text('#wire');
check('B4 after the lift the same draft goes to the cloud as FULL text (no placeholders)', /412\.7/.test(wire2) && !/\[FIG_1\]/.test(wire2) && (await q('__hfr.S.prep.route.mode')) === 'PREFER_IN_CLOUD', (await q('__hfr.S.prep.route.mode + "/" + __hfr.S.prep.route.payload')));
await shot('10-outbound-full-text');
await click('[data-act=send]');
await waitFor('__hfr.S.result', 60000);
const r2 = JSON.parse(await q('JSON.stringify({ ok: __hfr.S.result.ok, src: __hfr.S.result.source, err: (__hfr.S.result.error || "").slice(0, 160) })'));
check(STUB ? 'B4 (cloud STUBBED) headline variants returned' : 'B4 LIVE cloud headline variants IN_CLOUD', r2.ok && r2.src === 'IN_CLOUD', JSON.stringify(r2));
await shot('11-headlines-reply');
const log2 = JSON.parse(await q('JSON.stringify(__hfr.S.log.filter((l) => l.where === "cloud").map((l) => ({ ph: l.phase, tok: !!l.tokenized, bytes: l.bytesOut })))'));
check('B4 log shows both bodies: placeholders before, full text after', log2.some((l) => l.ph === 'before lift' && l.tok) && log2.some((l) => l.ph === 'after lift' && !l.tok), JSON.stringify(log2));

// 8. offline: checks on the device still work, cloud buttons off
await c.send('Network.enable');
await c.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
await q('(window.dispatchEvent(new Event("offline")), true)');
await click('[data-view=desk]');
await c.sleep(500);
check('Offline: banner shown, cloud actions disabled, device actions still enabled', /offline/i.test(await text('#inspector')) && (await q('document.querySelector("[data-act=polish]").disabled')) === true && (await q('document.querySelector("[data-act=meaning]").disabled')) === false);
await shot('12-offline');
await c.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
await q('(window.dispatchEvent(new Event("online")), true)');

// 9. no-Nano profile (the ?nonano=1 switch makes the Prompt API look absent)
await load(`${BASE}?nonano=1`);
await click('[data-view=desk]');
await c.sleep(500);
const logBefore = await q('__hfr.S.log.length');
check('B5/M8 no-Nano: banner says the meaning check needs on-device AI, deterministic marks still drawn', /not available in this browser/.test(await text('#inspector')) && (await q('document.querySelectorAll("#bd mark.m-figure").length')) >= 1);
check('B5 no-Nano: meaning button disabled and nothing was sent', (await q('document.querySelector("[data-act=meaning]").disabled')) === true && (await q('__hfr.S.log.length')) === logBefore);
await shot('13-no-nano');

// 10. narrow widths
await load();
await click('[data-view=desk]');
for (const w of [768, 390]) {
  await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 500 });
  await c.sleep(600);
  const overflow = await q('document.documentElement.scrollWidth > document.documentElement.clientWidth + 1');
  check(`Responsive ${w}px: no horizontal scroll`, overflow === false);
  await shot(`14-desk-${w}`);
}

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed${STUB ? ' (cloud STUBBED)' : ''}`);
if (c.errors.length) console.log('PAGE ERRORS:', [...new Set(c.errors)].slice(0, 5).join(' || ').slice(0, 600));
process.exit(results.every((r) => r.ok) ? 0 : 1);
