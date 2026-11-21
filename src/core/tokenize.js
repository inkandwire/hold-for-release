// Placeholder round-trip. Before the lift, text that goes to the cloud has every fact swapped for a token;
// the reply is only accepted if every token came back untouched, then the real text is restored locally.
import { mergeSpans } from './spans.js';

const PREFIX = { figure: 'FIG', name: 'CO', phrase: 'TXT', copied: 'TXT', paraphrase: 'PARA' };
const TOKEN = /\[[A-Z]{2,5}_\d+\]/g;

// -> { text, map } ; map: { "[FIG_1]": "$412.7 million", ... }
export function tokenize(text, spans) {
  const map = {};
  const seen = new Map();
  const counters = {};
  let out = '';
  let at = 0;
  for (const s of mergeSpans(spans)) {
    const kind = PREFIX[s.kind] || 'TXT';
    const original = text.slice(s.start, s.end);
    const key = `${kind}|${original.toLowerCase()}`;
    let ph = seen.get(key);
    if (!ph) {
      counters[kind] = (counters[kind] || 0) + 1;
      ph = `[${kind}_${counters[kind]}]`;
      seen.set(key, ph);
      map[ph] = original;
    }
    out += text.slice(at, s.start) + ph;
    at = s.end;
  }
  return { text: out + text.slice(at), map };
}

// -> { ok, text, missing:[...], unknown:[...] }. ok=false means: do not use the reply.
export function detokenize(reply, map) {
  const found = [...new Set(String(reply).match(TOKEN) || [])];
  const unknown = found.filter((p) => !(p in map));
  const missing = Object.keys(map).filter((p) => !String(reply).includes(p));
  if (unknown.length || missing.length) return { ok: false, text: String(reply), missing, unknown };
  return { ok: true, text: String(reply).replace(TOKEN, (p) => map[p]), missing: [], unknown: [] };
}
