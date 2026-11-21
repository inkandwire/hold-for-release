import test from 'node:test';
import assert from 'node:assert/strict';
import { route } from '../src/core/route.js';
import { LIFT, BEFORE, AFTER } from './helpers.js';

const base = { liftAt: LIFT, now: BEFORE, online: true, nano: true, deviceVerdict: 'checked', hits: [] };
const TASKS = ['paraphrase', 'suggest', 'polish', 'headlines'];

// The invariant the whole product stands on. Applied below to the real router AND to deliberately broken ones.
function violations(fn) {
  const bad = [];
  for (const task of TASKS) for (const nano of [true, false]) for (const online of [true, false]) for (const deviceVerdict of ['checked', 'unavailable', 'unknown']) {
    const r = fn({ ...base, task, nano, online, deviceVerdict, now: BEFORE });
    const tag = [task, nano, online, deviceVerdict];
    if (task === 'paraphrase' && r.where !== 'none' && (r.where !== 'device' || r.mode !== 'ONLY_ON_DEVICE')) bad.push(['meaning check left the device', ...tag]);
    if (r.where === 'cloud' && (r.payload !== 'tokenized' || !r.needsPreview || r.mode !== 'ONLY_IN_CLOUD')) bad.push(['pre-lift cloud route is not placeholder + preview + no fallback', ...tag]);
    if (r.where === 'device' && r.mode !== 'ONLY_ON_DEVICE') bad.push(['pre-lift device route may fall back to the cloud', ...tag]);
  }
  return bad;
}

test('invariant holds for every pre-lift combination of the real router', () => assert.deepEqual(violations(route), []));

test('the invariant checker catches a router that sends full text to the cloud before the lift (known-bad)', () => {
  const broken = (a) => (a.task === 'polish' ? { where: 'cloud', mode: 'ONLY_IN_CLOUD', payload: 'full', needsPreview: true } : route(a));
  assert.ok(violations(broken).length > 0);
  const noPreview = (a) => { const r = route(a); return r.where === 'cloud' ? { ...r, needsPreview: false } : r; };
  assert.ok(violations(noPreview).length > 0);
  const preferBefore = (a) => (a.task === 'suggest' ? { where: 'device', mode: 'PREFER_ON_DEVICE', payload: 'full' } : route(a));
  assert.ok(violations(preferBefore).length > 0);
});

test('row 1+2: meaning check is ON_DEVICE only, with or without a lift, blocked (not cloud) when Nano is missing', () => {
  for (const now of [BEFORE, AFTER]) {
    const r = route({ ...base, task: 'paraphrase', now });
    assert.deepEqual([r.where, r.mode, r.payload], ['device', 'ONLY_ON_DEVICE', 'facts']);
    const n = route({ ...base, task: 'paraphrase', now, nano: false });
    assert.equal(n.where, 'none');
    assert.match(n.blocked, /Nothing was sent/);
  }
});

test('row 3: polish before the lift = ONLY_IN_CLOUD, placeholders, preview required', () => {
  const r = route({ ...base, task: 'polish' });
  assert.deepEqual([r.where, r.mode, r.payload, r.needsPreview, r.needsAck], ['cloud', 'ONLY_IN_CLOUD', 'tokenized', true, false]);
  assert.equal(route({ ...base, task: 'headlines' }).payload, 'tokenized');
});

test('no Nano before the lift: polish still tokenizes but needs an explicit acknowledgement', () => {
  const r = route({ ...base, task: 'polish', nano: false, deviceVerdict: 'unavailable' });
  assert.equal(r.payload, 'tokenized');
  assert.equal(r.needsAck, true);
});

test('row 4: after the lift polish and headlines are PREFER_IN_CLOUD with full text, no preview', () => {
  for (const task of ['polish', 'headlines']) {
    const r = route({ ...base, task, now: AFTER });
    assert.deepEqual([r.where, r.mode, r.payload, r.needsPreview], ['cloud', 'PREFER_IN_CLOUD', 'full', false]);
  }
  assert.equal(route({ ...base, task: 'polish', now: Date.parse(LIFT) }).payload, 'full'); // exact lift instant
  assert.equal(route({ ...base, task: 'polish', now: Date.parse(LIFT) - 1 }).payload, 'tokenized');
});

test('row 5: suggestions are ON_DEVICE only before the lift, PREFER_ON_DEVICE after', () => {
  assert.equal(route({ ...base, task: 'suggest' }).mode, 'ONLY_ON_DEVICE');
  assert.equal(route({ ...base, task: 'suggest', now: AFTER }).mode, 'PREFER_ON_DEVICE');
  assert.equal(route({ ...base, task: 'suggest', nano: false }).where, 'none');
});

test('offline: cloud tasks are blocked with a plain message, device tasks still run', () => {
  assert.match(route({ ...base, task: 'polish', online: false }).blocked, /Offline/);
  assert.equal(route({ ...base, task: 'paraphrase', online: false }).where, 'device');
});
