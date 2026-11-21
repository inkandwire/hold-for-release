// B2 + B4 with a stubbed SDK: the real orchestration code runs, the network is replaced by a recorder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDesk } from '../src/ai/desk.js';
import { createHybrid } from '../src/ai/hybrid.js';
import { findSpans } from '../src/core/spans.js';
import { emb, stubSdk, BEFORE, AFTER, DEMO_DRAFT } from './helpers.js';

const E = emb();
const CONFIG = { apiKey: 'test-key', projectId: 'p', appId: '1:1:web:1' }; // not a secret: a stub value
const leaksJson = JSON.stringify({ leaks: [
  { factId: 'S1', quote: 'grew by nearly a fifth', kind: 'paraphrase' },
  { factId: 'S3', quote: 'adding an optics maker', kind: 'implied' },
  { factId: 'S4', quote: 'lifting the annual outlook', kind: 'implied' },
] });

function setup(clock = { t: BEFORE }, online = { v: true }) {
  const { sdk, calls } = stubSdk((prompt, params) => (params.onDeviceParams ? leaksJson : prompt.includes('Write three headline') ? 'H1\nH2\nH3' : 'Polished: ' + prompt.split('\n\n').slice(1).join('\n\n')));
  const hybrid = createHybrid({ sdk, config: CONFIG, probe: async () => 'available', host: 'example.test', env: {} });
  const log = [];
  const desk = createDesk({ hybrid, now: () => clock.t, online: () => online.v, log: (r) => log.push(r) });
  return { desk, calls, log, clock, online };
}

test('B2: before the lift NO cloud request body contains an embargoed fact (checked with the scanner itself)', async () => {
  const { desk, calls, log } = setup();
  const m = await desk.checkMeaning({ emb: E, draft: DEMO_DRAFT, nano: true });
  assert.equal(m.verdict, 'checked');
  assert.equal(m.leaks.length, 3);
  const prep = desk.prepareCloud({ emb: E, draft: DEMO_DRAFT, leaks: m.leaks, task: 'polish', nano: true, deviceVerdict: m.verdict });
  assert.equal(prep.route.payload, 'tokenized');
  const res = await desk.sendCloud(prep, E);
  assert.equal(res.ok, true);
  assert.equal(res.source, 'IN_CLOUD');
  const cloud = calls.filter((c) => c.mode === 'ONLY_IN_CLOUD');
  assert.equal(cloud.length, 1);
  for (const c of cloud) {
    assert.deepEqual(findSpans(c.prompt, E), [], 'scanner finds nothing in the body');
    for (const f of [...E.facts.map((x) => x.text), '412.7', 'nearly a fifth', 'optics maker', 'annual outlook', 'Halden', 'Corvane']) assert.ok(!c.prompt.toLowerCase().includes(f.toLowerCase()), `body leaks "${f}"`);
    assert.match(c.prompt, /\[FIG_1\]/);
  }
  assert.ok(res.text.includes('$412.7 million') && res.text.includes('nearly a fifth'), 'real text restored on the device');
  assert.equal(log.filter((r) => r.where === 'cloud').length, 1);
});

test('B2: the meaning check is built ONLY_ON_DEVICE with a JSON responseConstraint, and facts never reach a cloud model', async () => {
  const { desk, calls } = setup();
  await desk.checkMeaning({ emb: E, draft: DEMO_DRAFT, nano: true });
  assert.equal(calls.length, 2, 'two passes, the union is kept');
  assert.ok(calls.every((c) => c.mode === 'ONLY_ON_DEVICE'));
  assert.ok(calls[0].params.onDeviceParams.promptOptions.responseConstraint.properties.leaks);
  assert.ok(calls[0].prompt.includes('$412.7 million'), 'facts are in the on-device prompt');
});

test('B2 (known-bad): if the SDK ever answers the meaning check from the cloud, it is refused', async () => {
  const { sdk } = stubSdk(() => leaksJson, () => 'in_cloud');
  const hybrid = createHybrid({ sdk, config: CONFIG, probe: async () => 'available', host: 'example.test', env: {} });
  const desk = createDesk({ hybrid, now: () => BEFORE });
  await assert.rejects(desk.checkMeaning({ emb: E, draft: DEMO_DRAFT, nano: true }), /must stay on this device/);
});

test('B4: the same draft goes placeholder-cloud before the lift and full-cloud after it, no reload, both bodies logged', async () => {
  const { desk, log, clock, calls } = setup();
  const before = desk.prepareCloud({ emb: E, draft: DEMO_DRAFT, leaks: [], task: 'polish', nano: true, deviceVerdict: 'checked' });
  assert.equal(before.route.mode, 'ONLY_IN_CLOUD');
  await desk.sendCloud(before, E);
  clock.t = AFTER;
  const after = desk.prepareCloud({ emb: E, draft: DEMO_DRAFT, leaks: [], task: 'polish', nano: true, deviceVerdict: 'checked' });
  assert.equal(after.route.mode, 'PREFER_IN_CLOUD');
  assert.equal(after.route.payload, 'full');
  await desk.sendCloud(after, E);
  const bodies = log.filter((r) => r.where === 'cloud');
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies.map((r) => r.phase), ['before lift', 'after lift']);
  assert.ok(!bodies[0].body.includes('412.7') && bodies[1].body.includes('$412.7 million'));
  assert.deepEqual(calls.map((c) => c.mode), ['ONLY_IN_CLOUD', 'PREFER_IN_CLOUD']);
});

test('lift time moved later after a full-text preview: send is refused', async () => {
  const { desk, clock } = setup({ t: AFTER });
  const prep = desk.prepareCloud({ emb: E, draft: DEMO_DRAFT, task: 'polish', nano: true, deviceVerdict: 'checked' });
  assert.equal(prep.route.payload, 'full');
  const moved = { ...E, liftAt: new Date(clock.t + 3600e3).toISOString() };
  const r = await desk.sendCloud(prep, moved);
  assert.equal(r.ok, false);
  assert.match(r.error, /lift time changed/);
});

test('M5: a cloud reply that drops or rewrites a placeholder is rejected, nothing restored', async () => {
  const { sdk } = stubSdk(() => 'Polished text with only [FIG_1] and a new [FIG_7].');
  const hybrid = createHybrid({ sdk, config: CONFIG, probe: async () => 'available', host: 'example.test', env: {} });
  const desk = createDesk({ hybrid, now: () => BEFORE });
  const prep = desk.prepareCloud({ emb: E, draft: DEMO_DRAFT, task: 'polish', nano: true, deviceVerdict: 'checked' });
  const r = await desk.sendCloud(prep, E);
  assert.equal(r.ok, false);
  assert.match(r.error, /placeholder/);
  assert.ok(r.diff.missing.length && r.diff.unknown.includes('[FIG_7]'));
});

test('B5 / M8: with no Nano the deterministic scan still works, the meaning check sends nothing, polish needs an acknowledgement', async () => {
  const { desk, calls } = setup();
  assert.ok(desk.scan(DEMO_DRAFT, E).some((s) => s.kind === 'figure'));
  const m = await desk.checkMeaning({ emb: E, draft: DEMO_DRAFT, nano: false });
  assert.equal(m.verdict, 'unavailable');
  assert.match(m.blocked, /Nothing was sent/);
  assert.equal(calls.length, 0);
  const prep = desk.prepareCloud({ emb: E, draft: DEMO_DRAFT, task: 'polish', nano: false, deviceVerdict: m.verdict });
  assert.equal(prep.route.needsAck, true);
  assert.deepEqual(findSpans(prep.text, E), []);
});

test('offline: cloud polish is blocked before anything is built or sent', () => {
  const { desk, calls } = setup({ t: BEFORE }, { v: false });
  const prep = desk.prepareCloud({ emb: E, draft: DEMO_DRAFT, task: 'polish', nano: true, deviceVerdict: 'checked' });
  assert.match(prep.blocked, /Offline/);
  assert.equal(calls.length, 0);
});

test('hybrid: no firebase config means cloud calls fail with a clear error and App Check is off; real config wires reCAPTCHA Enterprise and the localhost debug provider', async () => {
  const { sdk } = stubSdk();
  const none = createHybrid({ sdk, config: null, probe: async () => 'available', host: 'localhost', env: {} });
  assert.equal(none.cloudReady, false);
  await assert.rejects(none.run('cloud-only', 'x'), /not configured/);
  const env = {};
  const live = createHybrid({ sdk, config: { ...CONFIG, recaptchaSiteKey: 'site-key', appCheckDebugToken: 'dbg-tok' }, probe: async () => 'available', host: 'localhost', env });
  await live.run('cloud-only', 'x');
  assert.equal(live.appCheck, 'debug token (localhost)');
  assert.equal(env.FIREBASE_APPCHECK_DEBUG_TOKEN, 'dbg-tok');
  const env2 = {};
  const prod = createHybrid({ sdk, config: { ...CONFIG, recaptchaSiteKey: 'site-key', appCheckDebugToken: 'dbg-tok' }, probe: async () => 'available', host: 'inkandwire.github.io', env: env2 });
  await prod.run('cloud-only', 'x');
  assert.equal(prod.appCheck, 'reCAPTCHA Enterprise');
  assert.equal(env2.FIREBASE_APPCHECK_DEBUG_TOKEN, undefined, 'no debug provider on the hosted site, even if a token were present');
  const env3 = {};
  const nodbg = createHybrid({ sdk, config: { ...CONFIG, recaptchaSiteKey: 'site-key' }, probe: async () => 'available', host: 'localhost', env: env3 });
  await nodbg.run('cloud-only', 'x');
  assert.equal(env3.FIREBASE_APPCHECK_DEBUG_TOKEN, undefined, 'never auto-generates a debug token');
});

test('suggest: before the lift it is ON_DEVICE only; after the lift PREFER_ON_DEVICE', async () => {
  const { desk, calls, clock } = setup();
  await desk.suggest({ emb: E, sentence: 'Hello there.', nano: true });
  clock.t = AFTER;
  await desk.suggest({ emb: E, sentence: 'Hello there.', nano: true });
  assert.deepEqual(calls.map((c) => c.mode), ['ONLY_ON_DEVICE', 'PREFER_ON_DEVICE']);
});

test('a cloud call that never answers is cut off with a clear error, and the log records it', async () => {
  const sdk = { initializeApp: () => ({}), getAI: () => ({}), GoogleAIBackend: class {}, InferenceMode: { ONLY_ON_DEVICE: 'ONLY_ON_DEVICE', PREFER_ON_DEVICE: 'PREFER_ON_DEVICE', ONLY_IN_CLOUD: 'ONLY_IN_CLOUD', PREFER_IN_CLOUD: 'PREFER_IN_CLOUD' },
    getGenerativeModel: () => ({ generateContent: () => new Promise(() => {}) }) };
  const hybrid = createHybrid({ sdk, config: CONFIG, probe: async () => 'available', host: 'example.test', env: {}, cloudTimeoutMs: 20 });
  await assert.rejects(hybrid.run('cloud-only', 'x'), (e) => e.code === 'cloud-timeout' && /did not answer/.test(e.message));
});
