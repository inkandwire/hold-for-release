import test from 'node:test';
import assert from 'node:assert/strict';
import { etToUtcIso, offsetMin, fmtEt, fmtLocal, countdown, isLifted, hhmmEt } from '../src/core/clock.js';

test('16:00 ET in November is 21:00Z (EST), and in July 20:00Z (EDT)', () => {
  assert.equal(etToUtcIso('2026-11-20', '16:00'), '2026-11-20T21:00:00.000Z');
  assert.equal(etToUtcIso('2026-07-01', '16:00'), '2026-07-01T20:00:00.000Z');
});

test('clock maths across both US DST changes (2026-03-08 and 2026-11-01)', () => {
  assert.equal(offsetMin(Date.parse('2026-03-08T06:59:00Z')), -300); // 01:59 EST
  assert.equal(offsetMin(Date.parse('2026-03-08T07:00:00Z')), -240); // 03:00 EDT
  assert.equal(offsetMin(Date.parse('2026-11-01T05:59:00Z')), -240); // 01:59 EDT
  assert.equal(offsetMin(Date.parse('2026-11-01T07:00:00Z')), -300); // 02:00 EST... one hour later
  assert.equal(etToUtcIso('2026-03-07', '16:00'), '2026-03-07T21:00:00.000Z');
  assert.equal(etToUtcIso('2026-03-09', '16:00'), '2026-03-09T20:00:00.000Z');
  assert.equal(etToUtcIso('2026-10-31', '16:00'), '2026-10-31T20:00:00.000Z');
  assert.equal(etToUtcIso('2026-11-02', '16:00'), '2026-11-02T21:00:00.000Z');
});

const NOW = Date.parse('2026-11-17T12:00:00Z');
test('ET and Malaysia time display for the same instant', () => {
  const iso = '2026-11-20T21:00:00.000Z';
  assert.equal(fmtEt(iso, NOW), 'Fri 20 Nov 16:00 EST');
  assert.match(fmtLocal(iso, 'Asia/Kuala_Lumpur', NOW), /^Sat 21 Nov 05:00 /);
  assert.equal(hhmmEt(iso), '16:00');
});

test('countdown and lift flag, bad input is rejected', () => {
  assert.equal(countdown(LIFT_ISO, Date.parse('2026-11-20T20:00:48Z')), '00:59:12');
  assert.equal(countdown(LIFT_ISO, Date.parse('2026-11-18T18:00:00Z')), '2d 03:00:00');
  assert.equal(countdown(LIFT_ISO, Date.parse('2026-11-21T00:00:00Z')), '00:00:00');
  assert.equal(isLifted(LIFT_ISO, Date.parse('2026-11-20T20:59:59Z')), false);
  assert.equal(isLifted(LIFT_ISO, Date.parse('2026-11-20T21:00:00Z')), true);
  assert.throws(() => etToUtcIso('2026-13-40', '16:00'));
  assert.throws(() => etToUtcIso('soon', '16:00'));
});
const LIFT_ISO = '2026-11-20T21:00:00.000Z';

test('lift labels say today / tomorrow when near, a date only 2+ days out, each zone on its own calendar day', () => {
  const now = Date.parse('2026-11-18T14:00:00Z'); // 09:00 ET Wed 18 Nov, 22:00 Wed 18 Nov in Kuala Lumpur
  assert.equal(fmtEt('2026-11-18T21:00:00Z', now), 'today 16:00 EST');
  assert.equal(fmtEt('2026-11-19T21:00:00Z', now), 'tomorrow 16:00 EST');
  assert.equal(fmtEt('2026-11-20T21:00:00Z', now), 'Fri 20 Nov 16:00 EST');
  assert.equal(fmtEt('2026-11-17T21:00:00Z', now), 'Tue 17 Nov 16:00 EST'); // yesterday keeps the date
  assert.equal(fmtLocal('2026-11-18T21:00:00Z', 'UTC', now), 'today 21:00 UTC');
  // same instant, different calendar days: 21:00Z Wed is 05:00 Thu in KL ("tomorrow" there) but 16:00 Wed in ET ("today")
  assert.equal(fmtLocal('2026-11-18T21:00:00Z', 'Asia/Kuala_Lumpur', now), 'tomorrow 05:00 GMT+8');
  assert.equal(fmtLocal('2026-11-19T21:00:00Z', 'Asia/Kuala_Lumpur', now), 'Fri 20 Nov 05:00 GMT+8');
});
