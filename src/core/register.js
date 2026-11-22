// Ported from Ink & Wire's own Embargo Desk (commit 45ea9f9, MIT, sole author Ink & Wire).
// Pre-existing code, disclosed in the README. Changes made in this period: CommonJS -> ES module,
// Node crypto sha256 -> a small synchronous hash so it runs in the browser.
// MIT License, Copyright (c) 2026 Ink & Wire. See third_party/embargo-desk/LICENSE.
// Embargo records. Pure; the caller persists them.
import { fingerprint, match } from './scan.js';

// status: 'active' | 'cancelled' | 'lifted'
function makeRecord({ id, sourcePageId, liftAt, text, names = [] }) {
  const at = Date.parse(liftAt);
  if (!id || !sourcePageId) throw new Error('id and sourcePageId are required');
  if (Number.isNaN(at)) throw new Error('liftAt must be an ISO date-time, e.g. 2026-11-20T09:00:00Z');
  const fp = fingerprint(text, names);
  if (!fp.phrases.length && !fp.figures.length) throw new Error('source text has no long phrase or figure to protect');
  return { id: String(id), sourcePageId: String(sourcePageId), liftAt: new Date(at).toISOString(), phrases: fp.phrases, figures: fp.figures, names: fp.names, status: 'active' };
}

// Cancelled/lifted records never match; an active record lifts itself when liftAt has passed.
function isActive(rec, now = new Date()) {
  return rec.status === 'active' && new Date(now).getTime() < Date.parse(rec.liftAt);
}

// -> [{id, sourcePageId, phrase, pairs, figures}] for every active embargo the text touches
function check(text, records, now = new Date()) {
  const out = [];
  for (const r of records) {
    if (!isActive(r, now)) continue;
    const m = match(text, r);
    if (m.flagged) out.push({ id: r.id, sourcePageId: r.sourcePageId, phrase: m.phrase, pairs: m.pairs, figures: m.figures });
  }
  return out;
}

function setStatus(records, id, status) {
  if (!records.some((r) => r.id === id)) throw new Error(`no embargo ${id}`);
  return records.map((r) => (r.id === id ? { ...r, status } : r));
}

export { makeRecord, isActive, check, setStatus };
