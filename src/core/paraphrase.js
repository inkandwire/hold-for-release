// The on-device meaning check: prompt, JSON schema and a strict validator for what Nano answers.
// The model can only ADD flags. Anything it says that is not a verbatim quote of the draft is dropped.
export const LEAK_SCHEMA = {
  type: 'object',
  properties: {
    leaks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          factId: { type: 'string' },
          quote: { type: 'string' },
          kind: { type: 'string', enum: ['paraphrase', 'implied'] },
        },
        required: ['factId', 'quote', 'kind'],
      },
    },
  },
  required: ['leaks'],
};

export function buildPrompt(statements, draft) {
  const facts = statements.map((s) => `${s.id}: ${s.text}`).join('\n');
  return [
    'You are a disclosure checker for an investor-relations desk.',
    'EMBARGOED FACTS (not public yet):',
    facts,
    '',
    'DRAFT TO CHECK:',
    '"""',
    draft,
    '"""',
    '',
    'Find every phrase in the DRAFT that states or clearly implies an embargoed fact without copying its exact number or words.',
    'Examples: a rounded or fractional figure ("nearly a fifth"), a described deal ("adding an optics maker"), a hinted outlook ("lifting the annual outlook").',
    'For each one give the fact id, the exact words from the DRAFT (copy them character for character), and kind "paraphrase" or "implied".',
    'A phrase is a leak only if it reveals an amount, a growth rate, a deal, or an outlook that appears in the facts.',
    'Event times, webcasts, thanks, greetings, product work and legal wording are NOT leaks. Do not flag them.',
    'If the DRAFT reveals nothing, return {"leaks":[]}.',
  ].join('\n');
}

// Locate `quote` in `draft` (case-insensitive, whitespace-loose). -> {start,end} or null
export function locate(draft, quote) {
  const q = quote.trim().replace(/^["'“”]+|["'“”.,;]+$/g, '');
  if (q.length < 3) return null;
  const esc = q.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  const m = new RegExp(esc, 'i').exec(draft);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

// A flag must touch the facts: it carries a number cue ("a fifth", "four hundred", "half") or shares a content word
// (first 4 letters) with a registered statement. This is what keeps "webcast on Friday" from being called a leak.
const CUE = /\d|hundred|thousand|million|billion|half|fifth|percent|double|triple|dozen|outlook|forecast|expectation|guidance|annual|full.year|acquir|acquisition|\bbuy|bought|\bdeal\b|merger|takeover|margin|revenue|sales|earnings|profit/i;
const GENERIC = new Set(['that', 'with', 'from', 'this', 'will', 'were', 'have', 'been', 'which', 'their', 'there', 'about', 'into', 'than', 'then', 'year', 'quarter', 'company', 'third', 'period', 'said', 'also', 'more', 'over', 'when', 'what', 'your', 'ours', 'they', 'them', 'does', 'while']);
const stems = (t) => new Set((t.toLowerCase().match(/[a-z]{4,}/g) || []).filter((w) => !GENERIC.has(w)).map((w) => w.slice(0, 4)));
export function touchesFacts(quote, statements) {
  if (CUE.test(quote)) return true;
  const vocab = new Set(statements.flatMap((s) => [...stems(s.text)]));
  return [...stems(quote)].some((w) => vocab.has(w));
}

// The model's factId is a hint and is often wrong. Pick the registered statement that shares the most content words
// (or number cues) with the quote; fall back to the model's id only when nothing overlaps.
export function bestFact(quote, statements, hinted = null) {
  const q = stems(quote);
  let best = null; let top = 0;
  for (const st of statements) {
    const n = [...stems(st.text)].filter((w) => q.has(w)).length;
    if (n > top) { top = n; best = st; }
  }
  return best || statements.find((x) => x.id === hinted) || null;
}

// raw: the model's text. -> { leaks: [{factId, quote, kind, start, end}], dropped: n, error? }
// exactSpans: spans the deterministic scan already found; a quote fully inside one is not a new finding.
export function parseLeaks(raw, draft, statements, exactSpans = []) {
  let data;
  try { data = JSON.parse(raw); } catch { return { leaks: [], dropped: 0, error: 'The on-device model did not return valid JSON.' }; }
  const list = Array.isArray(data?.leaks) ? data.leaks : [];
  const ids = new Set(statements.map((s) => s.id));
  const leaks = [];
  let dropped = 0;
  for (const l of list) {
    const quote = typeof l?.quote === 'string' ? l.quote : '';
    const at = quote.length <= 200 ? locate(draft, quote) : null;
    if (!at) { dropped++; continue; }
    if (!touchesFacts(quote, statements)) { dropped++; continue; }
    if (exactSpans.some((s) => s.start <= at.start && s.end >= at.end)) { dropped++; continue; }
    if (leaks.some((x) => x.start === at.start && x.end === at.end)) { dropped++; continue; }
    leaks.push({ factId: ids.has(l.factId) ? l.factId : null, quote: draft.slice(at.start, at.end), kind: l.kind === 'implied' ? 'implied' : 'paraphrase', ...at });
  }
  // Overlapping quotes are one finding: keep the union, the first fact id and kind.
  leaks.sort((x, y) => x.start - y.start || y.end - x.end);
  const merged = [];
  for (const l of leaks) {
    const last = merged[merged.length - 1];
    if (last && l.start < last.end) {
      if (l.end > last.end) { last.end = l.end; last.quote = draft.slice(last.start, last.end); }
      dropped++;
    } else merged.push({ ...l });
  }
  // A finding must say something the exact scan did not already mark: cut the exact spans out of it.
  const out = [];
  for (const l of merged) {
    let pieces = [[l.start, l.end]];
    for (const x of exactSpans) pieces = pieces.flatMap(([a, b]) => (x.end <= a || x.start >= b ? [[a, b]] : [[a, Math.min(b, x.start)], [Math.max(a, x.end), b]]).filter(([c, d]) => d > c));
    pieces.sort((p, q) => q[1] - q[0] - (p[1] - p[0]));
    const [a, b] = pieces[0] || [0, 0];
    const quote = draft.slice(a, b).replace(/^[\s,;:.]+/, '').replace(/[\s,;:]+(?:to|at|of|by|and|in|on|for)?[\s,;:]*$/i, '');
    const start = draft.indexOf(quote, a);
    if (quote.length < 3 || start < 0) { dropped++; continue; }
    out.push({ ...l, quote, start, end: start + quote.length });
  }
  return { leaks: out, dropped };
}

