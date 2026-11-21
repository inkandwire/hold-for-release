// Ported from Embargo Desk 45ea9f9 (MIT, Ink & Wire); converted to ESM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { figures, fingerprint } from '../src/core/scan.js';
import { makeRecord, check, isActive } from '../src/core/register.js';

const SRC = 'Acme Robotics will report third quarter revenue of $40 million, up 12.5% on the prior year, and plans to hire 300 engineers across three sites.';
const rec = (o = {}) => makeRecord({ id: 'E1', sourcePageId: '10', liftAt: '2026-12-01T00:00:00Z', text: SRC, ...o });
const NOW = new Date('2026-11-12T00:00:00Z');

test('exact copied phrase is flagged', () => {
  const t = 'Notes: plans to hire 300 engineers across three sites, per the draft.';
  assert.equal(check(t, [rec()], NOW)[0].id, 'E1');
});

test('$40 million and $40M are the same figure', () => {
  const k = (s) => figures(s).map((f) => f.key);
  assert.deepEqual(k('$40 million'), ['n40000000']);
  assert.deepEqual(k('$40M'), ['n40000000']);
  assert.deepEqual(k('$40,000,000'), ['n40000000']);
  assert.deepEqual(k('0.04bn'), ['n40000000']);
  assert.deepEqual(k('12.5 percent'), ['p12.5']);
  assert.deepEqual(k('250k'), ['n250000']);
  assert.deepEqual(k('in 2026 we grew'), []); // bare year
});

test('company name + figure (different wording) is flagged', () => {
  const hits = check('Heard that Acme Robotics booked about $40M last quarter.', [rec()], NOW);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].pairs[0].figure, 'n40000000');
});

test('clean text, name-only and figure-only text are not flagged', () => {
  assert.deepEqual(check('Lunch is at noon and the roadmap review moves to Friday.', [rec()], NOW), []);
  assert.deepEqual(check('Acme Robotics sponsors the meetup.', [rec()], NOW), []);
  // E3: a figure WITH a sign/unit is now flagged alone (see the E3 tests below); a bare integer is still noise.
  assert.deepEqual(check('We raised 40 for the school.', [rec()], NOW), []);
});

test('lifted, cancelled and expired embargoes do not match', () => {
  const t = 'Acme Robotics $40M';
  assert.equal(check(t, [rec()], NOW).length, 1); // control: same text matches while active
  assert.equal(check(t, [{ ...rec(), status: 'lifted' }], NOW).length, 0);
  assert.equal(check(t, [{ ...rec(), status: 'cancelled' }], NOW).length, 0);
  assert.equal(check(t, [rec()], new Date('2026-12-01T00:00:00Z')).length, 0); // lifts itself at liftAt
  assert.equal(isActive(rec(), NOW), true);
});

test('records keep hashes, not raw text', () => {
  assert.ok(!JSON.stringify(rec()).includes('engineers across three'));
});

test('20 KB digit run ending in a letter is fast and yields no figure', () => {
  const bad = '1'.repeat(20000) + 'x';
  const t0 = process.hrtime.bigint();
  const f = figures(bad);
  fingerprint(bad);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.deepEqual(f, []);
  assert.ok(ms < 100, `took ${ms} ms`);
});
