// Where in the ORIGINAL draft does an embargoed fact show up? Pure, no model.
// scan.js works on normalised text (commas stripped, whitespace collapsed, NFKC), so its indexes do not line
// up with what the writer sees. normaliseMap() keeps a map from normalised index back to original index.
import { figures, normalise, hash, SHINGLE } from './scan.js';

export function normaliseMap(text) {
  const s = String(text ?? '');
  let norm = '';
  const starts = [];
  const ends = [];
  let i = 0;
  let lastSpace = true; // drops leading whitespace
  while (i < s.length) {
    const cp = s.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const at = i;
    i += ch.length;
    if (/[\u200b-\u200d\u2060\ufeff]/.test(ch)) continue;
    if (ch === ',' && /\d/.test(s[at - 1] || '') && /^\d{3}(?!\d)/.test(s.slice(i))) continue;
    for (const c of ch.normalize('NFKC')) {
      if (/\s/.test(c)) {
        if (lastSpace) continue;
        norm += ' '; starts.push(at); ends.push(i); lastSpace = true;
      } else {
        norm += c; starts.push(at); ends.push(i); lastSpace = false;
      }
    }
  }
  return { norm, starts, ends };
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const asLooseRegex = (fact) => new RegExp(String(fact).trim().split(/\s+/).map(esc).join('\\s+'), 'giu');

// -> [{start, end, kind, text, factId?}] sorted by start; kind: 'figure' | 'phrase' | 'copied' | 'name'
export function findSpans(draft, emb) {
  const text = String(draft ?? '');
  const out = [];
  const { norm, starts, ends } = normaliseMap(text);

  // 1. figures: same normalised key as an embargoed figure, and carrying a sign or unit (scan.js rule)
  const keys = new Set(emb.figures || []);
  for (const f of figures(norm)) {
    if (!f.signed || !keys.has(f.key)) continue;
    // figures(norm) re-normalises norm, which is already normalised, so f.index/f.len are indexes into norm
    out.push({ start: starts[f.index], end: ends[f.index + f.len - 1], kind: 'figure', key: f.key });
  }

  // 2. exact phrases and protected names the writer registered
  for (const fact of emb.facts || []) {
    if (fact.kind !== 'phrase' && fact.kind !== 'name') continue;
    if (!fact.text || fact.text.trim().length < 2) continue;
    for (const m of text.matchAll(asLooseRegex(fact.text))) out.push({ start: m.index, end: m.index + m[0].length, kind: fact.kind, factId: fact.id });
  }

  // 3. copied runs: 8 consecutive words that appear in the embargoed source (scan.js shingles)
  const own = new Set(emb.phrases || []);
  if (own.size) {
    const words = [];
    for (const m of text.matchAll(/\S+/g)) {
      const w = normalise(m[0]).toLowerCase().replace(/[^\p{L}\p{N}$%.\s]/gu, ' ').split(/\s+/).map((x) => x.replace(/^\.+|\.+$/g, '')).filter(Boolean);
      for (const x of w) words.push({ w: x, start: m.index, end: m.index + m[0].length });
    }
    for (let i = 0; i + SHINGLE <= words.length; i++) {
      if (own.has(hash(words.slice(i, i + SHINGLE).map((x) => x.w).join(' ')))) out.push({ start: words[i].start, end: words[i + SHINGLE - 1].end, kind: 'copied' });
    }
  }
  for (const s of out) s.text = text.slice(s.start, s.end);
  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}

// Merge overlapping spans for display/tokenizing. Priority when kinds collide: figure > copied > phrase > paraphrase > name.
const RANK = { figure: 5, copied: 4, phrase: 3, paraphrase: 2, name: 1 };
export function mergeSpans(spans) {
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.start < last.end) {
      if (s.end > last.end) last.end = s.end;
      if ((RANK[s.kind] || 0) > (RANK[last.kind] || 0)) last.kind = s.kind;
      last.members = [...(last.members || [last.kind]), s.kind];
    } else out.push({ ...s });
  }
  return out;
}
