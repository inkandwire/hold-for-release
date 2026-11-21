// Ported from Embargo Desk 45ea9f9 (MIT, Ink & Wire); converted to ESM.
// E3 scanner fixes. Every test below fails on HEAD 207b3f3 (red run in E3_REPORT.md) and passes after the fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { figures, names, fingerprint } from '../src/core/scan.js';
import { makeRecord, check } from '../src/core/register.js';

const NOW = new Date('2026-11-12T00:00:00Z');
const rec = (text, o = {}) => makeRecord({ id: 'E3', sourcePageId: '10', liftAt: '2026-12-01T00:00:00Z', text, ...o });
const keys = (s) => figures(s).map((f) => f.key);

test('E3.1 unit-less decimals keep their decimals; multiplier values stay canonical', () => {
  assert.notEqual(keys('$1.87')[0], keys('$2')[0]); // HEAD: both n2
  assert.deepEqual(keys('$1.87'), ['n1.87']);
  assert.deepEqual(keys('$1.50'), ['n1.5']);
  assert.notEqual(keys('$1.5')[0], keys('$2.4')[0]);
  assert.deepEqual(keys('$2.0'), keys('$2')); // same value, same key
  // guards that must keep working
  assert.deepEqual(keys('$412.7 million'), ['n412700000']);
  assert.deepEqual(keys('$412.7m'), ['n412700000']);
  assert.deepEqual(keys('$412,700,000'), ['n412700000']);
  assert.deepEqual(keys('$40M'), ['n40000000']);
});

test('E3.2 names(): generic finance and short all-caps words are not names', () => {
  const text = 'The diluted EPS beat in Q3 and FY, YoY, GAAP; the CFO of Acme Robotics Inc said so.';
  assert.deepEqual(names(text), ['acme robotics']); // HEAD: the, eps, fy, yoy, gaap, cfo, acme robotics inc
  // a label the user typed always stays, even when it is 3 capitals
  const fp = fingerprint('Diluted results. EPS rose.', ['IBM']);
  assert.ok(fp.names.includes('ibm'));
  assert.ok(!fp.names.includes('eps'));
});

test('E3.2 clean page "diluted EPS of $1.87" is not flagged by EPS or by a collapsed $2', () => {
  const r = rec('Northwind Demo Corp reports third quarter revenue of $412.7 million and EPS of $2 per share.');
  assert.deepEqual(check('diluted EPS of $1.87', [r], NOW), []); // HEAD: flagged (n2 match + name eps)
});

test('E3.2 an embargoed EPS figure is flagged by the figure, not by an EPS name pair', () => {
  const r = rec('Northwind Demo Corp reports diluted EPS of $1.87 for the third quarter.');
  const hits = check('diluted EPS of $1.87', [r], NOW);
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0].pairs, []); // HEAD: pairs = [{name:'eps'...}]
  assert.deepEqual(hits[0].figures, ['n1.87']);
});

test('E3.3 an exact embargoed figure with a sign or unit is flagged without a name, while bare numbers are not', () => {
  const r = rec('Northwind Demo Corp reports third quarter revenue of $412.7 million and a margin of 18.4% on EPS of $1.87.');
  for (const t of [
    'the quarter came in at $412.7 million in revenue',
    'heard 412.7m for the quarter',
    'margin was 18.4% last quarter',
  ]) {
    const hits = check(t, [r], NOW);
    assert.equal(hits.length, 1, t); // HEAD: none (no name nearby)
    assert.deepEqual(hits[0].pairs, []);
  }
  assert.deepEqual(check('we hired 413 people and 1.87 apples', [r], NOW), []);
  assert.deepEqual(check('see section 412.7 of the manual', [r], NOW), []);
  assert.deepEqual(check('revenue was $412.8 million', [r], NOW), []);
  assert.deepEqual(check('came in at $412.7 million', [{ ...r, status: 'lifted' }], NOW), []);
});
