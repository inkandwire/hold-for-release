import test from 'node:test';
import assert from 'node:assert/strict';
import { findSpans, mergeSpans, normaliseMap } from '../src/core/spans.js';
import { tokenize, detokenize } from '../src/core/tokenize.js';
import { parseLeaks, locate, buildPrompt, touchesFacts, bestFact } from '../src/core/paraphrase.js';
import { check } from '../src/core/register.js';
import { emb, DEMO_DRAFT } from './helpers.js';

const E = emb();

test('register: figures, names and statements are extracted from the embargoed text', () => {
  const kinds = E.facts.map((f) => `${f.kind}:${f.text}`);
  for (const k of ['figure:$412.7 million', 'figure:18%', 'figure:$96 million', 'figure:$1.58 billion', 'name:Corvane Robotics', 'name:Halden Optics', 'phrase:raising full-year revenue guidance']) assert.ok(kinds.includes(k), k);
  assert.ok(E.statements.length >= 3 && E.statements.every((s) => /\$|%/.test(s.text) || /guidance/.test(s.text)));
  assert.ok(!E.facts.some((f) => f.text === '2027'), 'a bare year is not a figure');
});

test('spans: the exact figure is found at its position in the ORIGINAL text, whatever the spelling', () => {
  const t = 'Revenue was $412,700,000 and, said $412.7m twice: $412.7 million.';
  const s = findSpans(t, E).filter((x) => x.kind === 'figure');
  assert.deepEqual(s.map((x) => x.text), ['$412,700,000', '$412.7m', '$412.7 million']);
  for (const x of s) assert.equal(t.slice(x.start, x.end), x.text);
  // a different figure is not a leak
  assert.deepEqual(findSpans('Revenue was $412.8 million.', E), []);
  // a bare integer is noise
  assert.deepEqual(findSpans('We hired 412 people.', E), []);
});

test('spans: indexes survive double spaces, line breaks and zero-width characters', () => {
  const t = 'Line one.\n\n   Revenue\u200b   hit   $412.7   million   today.';
  const s = findSpans(t, E).filter((x) => x.kind === 'figure');
  assert.equal(s.length, 1);
  assert.equal(t.slice(s[0].start, s[0].end).replace(/\s+/g, ' '), '$412.7 million');
  assert.equal(normaliseMap('a,\u200b1,234').norm, 'a,1234');
});

test('spans: protected names and the exact registered phrase are found, case-insensitively and across line breaks', () => {
  const t = 'corvane   robotics is\nRAISING full-year revenue guidance soon';
  const k = findSpans(t, E).map((x) => `${x.kind}:${x.text.replace(/\s+/g, ' ')}`);
  assert.deepEqual(k.sort(), ['name:corvane robotics', 'phrase:RAISING full-year revenue guidance'].sort());
});

test('spans: a copied 8-word run from the source is flagged (ported shingle rule)', () => {
  const t = 'Notes: adjusted operating margin reached 21.4%. will acquire halden optics for cash, ok.';
  assert.ok(findSpans('Revenue for the third quarter was big, up 18% from the prior year', E).some((s) => s.kind === 'copied' || s.kind === 'figure'));
  const copied = findSpans('see: Corvane will acquire Halden Optics for $96 million in cash, expected to close', E);
  assert.ok(copied.some((s) => s.kind === 'copied'));
  void t;
});

test('ported scanner agrees with the span finder: whatever check() flags, findSpans finds', () => {
  assert.equal(check(DEMO_DRAFT, [E], new Date('2026-11-20T20:00:00Z')).length, 1);
  assert.ok(findSpans(DEMO_DRAFT, E).some((s) => s.kind === 'figure'));
  assert.deepEqual(findSpans('Lunch is at noon.', E), []);
});

test('tokenize: facts become placeholders, same text reuses one placeholder, round trip restores it', () => {
  const t = 'Corvane Robotics made $412.7 million. Yes, $412.7 MILLION. Then $96 million.';
  const spans = findSpans(t, E);
  const tok = tokenize(t, spans);
  assert.equal(tok.text, '[CO_1] made [FIG_1]. Yes, [FIG_1]. Then [FIG_2].');
  assert.deepEqual(Object.keys(tok.map).sort(), ['[CO_1]', '[FIG_1]', '[FIG_2]']);
  const back = detokenize('Polished: [CO_1] earned [FIG_1], then [FIG_2].', tok.map);
  assert.equal(back.ok, true);
  assert.equal(back.text, 'Polished: Corvane Robotics earned $412.7 million, then $96 million.');
  assert.deepEqual(findSpans(tok.text, E), [], 'tokenized text must scan clean');
});

test('tokenize: paraphrase quotes become [PARA_n] and are restored', () => {
  const t = 'Revenue grew by nearly a fifth this quarter.';
  const q = locate(t, 'grew by nearly a fifth');
  const tok = tokenize(t, [{ ...q, kind: 'paraphrase' }]);
  assert.equal(tok.text, 'Revenue [PARA_1] this quarter.');
  assert.equal(detokenize('Revenue [PARA_1], quarter.', tok.map).text, 'Revenue grew by nearly a fifth, quarter.');
});

test('detokenize rejects a missing, reworded or invented placeholder (known-bad inputs)', () => {
  const map = { '[FIG_1]': '$1', '[CO_1]': 'X' };
  assert.equal(detokenize('[FIG_1] and [CO_1]', map).ok, true);
  const missing = detokenize('only [FIG_1]', map);
  assert.deepEqual([missing.ok, missing.missing], [false, ['[CO_1]']]);
  assert.equal(detokenize('[FIG_ 1] and [CO_1] and [FIG_1]', map).ok, true, 'a broken look-alike is not a token, the real ones are present');
  assert.equal(detokenize('[FIG_1] [CO_1] [FIG_9]', map).ok, false);
  assert.deepEqual(detokenize('[FIG_1] [CO_1] [FIG_9]', map).unknown, ['[FIG_9]']);
  assert.equal(detokenize('[fig_1] [co_1]', map).ok, false);
});

test('mergeSpans: overlapping spans merge and the stronger kind wins', () => {
  const m = mergeSpans([{ start: 0, end: 10, kind: 'name' }, { start: 5, end: 15, kind: 'figure' }, { start: 20, end: 25, kind: 'phrase' }]);
  assert.deepEqual(m.map((s) => [s.start, s.end, s.kind]), [[0, 15, 'figure'], [20, 25, 'phrase']]);
});

test('paraphrase parser: only verbatim quotes survive; made-up quotes, duplicates and exact hits are dropped', () => {
  const draft = 'Revenue grew by nearly a fifth, to $412.7 million, and we are adding an optics maker.';
  const exact = findSpans(draft, E);
  const raw = JSON.stringify({ leaks: [
    { factId: 'S1', quote: 'grew by nearly a fifth', kind: 'paraphrase' },
    { factId: 'S3', quote: 'adding an OPTICS maker', kind: 'implied' },
    { factId: 'S1', quote: 'revenue doubled', kind: 'paraphrase' }, // not in draft: hallucination
    { factId: 'S1', quote: '$412.7 million', kind: 'paraphrase' }, // already an exact hit
    { factId: 'S1', quote: 'grew by nearly a fifth', kind: 'paraphrase' }, // duplicate
    { factId: 'S99', quote: 'we', kind: 'paraphrase' }, // too short
  ] });
  const r = parseLeaks(raw, draft, E.statements, exact);
  assert.deepEqual(r.leaks.map((l) => l.quote), ['grew by nearly a fifth', 'adding an optics maker']);
  assert.equal(r.dropped, 4);
  assert.equal(parseLeaks('not json', draft, E.statements).error.includes('valid JSON'), true);
  assert.deepEqual(parseLeaks('{"leaks":[]}', draft, E.statements).leaks, []);
});

test('paraphrase prompt lists every statement and the draft', () => {
  const p = buildPrompt(E.statements, 'DRAFT-BODY');
  for (const s of E.statements) assert.ok(p.includes(`${s.id}: ${s.text}`));
  assert.ok(p.includes('DRAFT-BODY'));
});

test('paraphrase parser: a flag that touches no fact (webcast, thanks) is dropped; overlapping quotes merge into one', () => {
  const draft = 'Join the webcast on Friday. Sales rose by nearly a fifth, a hair under four hundred and thirteen million.';
  const raw = JSON.stringify({ leaks: [
    { factId: 'S1', quote: 'webcast on Friday', kind: 'paraphrase' },
    { factId: 'S1', quote: 'rose by nearly a fifth', kind: 'paraphrase' },
    { factId: 'S1', quote: 'a fifth, a hair under four hundred and thirteen million', kind: 'paraphrase' },
  ] });
  const r = parseLeaks(raw, draft, E.statements);
  assert.deepEqual(r.leaks.map((l) => l.quote), ['rose by nearly a fifth, a hair under four hundred and thirteen million']);
  assert.equal(touchesFacts('webcast on Friday', E.statements), false);
  assert.equal(touchesFacts('adding an optics maker', E.statements), true);
});

test('paraphrase parser: the exact figure is cut out of a meaning finding', () => {
  const draft = 'Revenue grew by nearly a fifth, to $412.7 million, and that is all.';
  const at = draft.indexOf('$412.7 million');
  const raw = JSON.stringify({ leaks: [{ factId: 'S1', quote: 'Revenue grew by nearly a fifth, to $412.7 million', kind: 'paraphrase' }] });
  const r = parseLeaks(raw, draft, E.statements, [{ start: at, end: at + '$412.7 million'.length }]);
  assert.deepEqual(r.leaks.map((l) => l.quote), ['Revenue grew by nearly a fifth']);
  assert.equal(draft.slice(r.leaks[0].start, r.leaks[0].end), 'Revenue grew by nearly a fifth');
});

test('bestFact: a wrong factId from the model is overridden by word overlap', () => {
  const st = E.statements;
  const acquisition = st.find((x) => /acquire|Halden/i.test(x.text));
  assert.ok(acquisition, 'demo embargo has an acquisition statement');
  assert.equal(bestFact('adding an optics maker to the group', st, st[0].id).id, acquisition.id);
  assert.equal(bestFact('zzz qqq', st, st[1].id).id, st[1].id, 'falls back to the hint');
});
