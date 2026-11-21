// An embargo as the writer sees it: the ported fingerprint record (hashes, used by the scanner)
// PLUS the plain-text facts. The facts stay in this browser's IndexedDB; the on-device model needs them
// in the clear to spot paraphrases, and the router guarantees they never go to the cloud.
import { makeRecord } from './register.js';
import { figures } from './scan.js';
import { normaliseMap } from './spans.js';

const MAX_STATEMENTS = 8;
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function buildEmbargo({ id, title, liftAt, source, names = [], phrases = [] }) {
  const cleanNames = names.map((n) => String(n).trim()).filter(Boolean);
  const cleanPhrases = phrases.map((n) => String(n).trim()).filter(Boolean);
  const rec = makeRecord({ id, sourcePageId: id, liftAt, text: source, names: cleanNames });
  const { norm, starts, ends } = normaliseMap(source);

  const facts = [];
  const seen = new Set();
  const add = (kind, text, extra = {}) => facts.push({ id: `F${facts.length + 1}`, kind, text, ...extra });
  for (const f of figures(norm)) {
    if (!f.signed || seen.has(f.key)) continue;
    seen.add(f.key);
    add('figure', source.slice(starts[f.index], ends[f.index + f.len - 1]), { key: f.key });
  }
  for (const n of cleanNames) add('name', n);
  for (const p of cleanPhrases) add('phrase', p);

  // Plain-language statements for the on-device meaning check: every sentence that carries a signed figure,
  // plus each phrase the writer typed in.
  const sentences = String(source).split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const statements = [];
  for (const s of sentences) if (figures(s).some((f) => f.signed)) statements.push(clip(s, 240));
  for (const p of cleanPhrases) statements.push(clip(p, 240));
  const withIds = statements.slice(0, MAX_STATEMENTS).map((text, i) => ({ id: `S${i + 1}`, text }));

  return { ...rec, title: String(title || 'Untitled embargo').trim(), source: String(source), facts, statements: withIds };
}

export const liftOf = (emb) => emb.liftAt;
