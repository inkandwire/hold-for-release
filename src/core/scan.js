// Ported from Ink & Wire's own Embargo Desk (commit 45ea9f9, MIT, sole author Ink & Wire).
// Pre-existing code, disclosed in the README. Changes made in this period: CommonJS -> ES module,
// Node crypto sha256 -> a small synchronous hash so it runs in the browser; figures() also returns each match length (len).
// MIT License, Copyright (c) 2026 Ink & Wire. See third_party/embargo-desk/LICENSE.
// Pure leak-scan core. No I/O, no network, no clock.
// Every digit run is bounded (\d{1,15}) and a match can only start at a run boundary
// (lookbehind), so a long digit string costs O(n), never O(n^2).

const SHINGLE = 8; // words per copied-phrase fingerprint
const MAX_SHINGLES = 5000;
const NEAR = 120; // chars between a name and a figure to count as a pair

const MULT = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, mln: 1e6, million: 1e6, b: 1e9, bn: 1e9, bln: 1e9, billion: 1e9 };
const FIG = /(?<![\w.,$€£])([$€£])?(\d{1,15})(?:\.(\d{1,6}))?(?:\s{0,2}(%|percent|k|thousand|mn|mln|m|million|bn|bln|b|billion))?(?![\w%])/gi;
const NAME = /\b[A-Z][A-Za-z&-]{1,20}(?: [A-Z][A-Za-z&-]{1,20}){0,3}\b/g;
const STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'our', 'new', 'next', 'prior', 'last', 'first', 'second', 'third', 'fourth', 'full',
  'inc', 'corp', 'corporation', 'ltd', 'llc', 'plc', 'group', 'company', 'co', 'holdings', 'demo',
  'eps', 'ebitda', 'ebit', 'gaap', 'ifrs', 'mnpi', 'sec', 'mar', 'reg', 'fd', 'roi', 'roe', 'arr', 'mrr', 'kpi',
  'q1', 'q2', 'q3', 'q4', 'h1', 'h2', 'fy', 'yoy', 'qoq', 'mom', 'ytd', 'mtd',
  'ceo', 'cfo', 'coo', 'cto', 'cio', 'ciso', 'vp', 'svp', 'evp', 'ir', 'pr', 'hr',
  'usd', 'eur', 'gbp', 'jpy', 'cad', 'aud', 'chf', 'cny', 'hkd', 'sgd',
  'nyse', 'nasdaq', 'lse', 'est', 'edt', 'cst', 'pst', 'utc', 'gmt', 'et', 'pt',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'notes', 'draft', 'release', 'report', 'update',
]);

function normalise(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// cyrb53: small synchronous 53-bit string hash (browser-safe; these hashes only compare shingles, they are not a secret).
function hash(s) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

// -> [{key, value, index, signed}]; key is "n<value>" or "p<value>" (percent), e.g. "n40000000"
function figures(text) {
  const out = [];
  for (const m of normalise(text).matchAll(FIG)) {
    const [, cur, int, dec, unit] = m;
    const u = unit && unit.toLowerCase();
    if (!cur && !u && !dec) continue; // bare numbers are noise
    if (!cur && !u && /^(19|20)\d{2}$/.test(int)) continue; // bare year
    const num = Number(dec ? `${int}.${dec}` : int);
    // signed = has a currency sign, a unit, a multiplier or a percent sign. Only signed figures may flag alone.
    const signed = Boolean(cur || u);
    if (u === '%' || u === 'percent') out.push({ key: `p${num}`, value: num, index: m.index, len: m[0].length, signed });
    else {
      // Keep decimals: round to 1e-6 only after the multiplier, so $1.87 stays 1.87 and $412.7m is 412700000.
      const value = Number((num * (MULT[u] ?? 1)).toFixed(6));
      out.push({ key: `n${value}`, value, index: m.index, len: m[0].length, signed });
    }
  }
  return out;
}

function phraseHashes(text) {
  const words = normalise(text).toLowerCase().replace(/[^\p{L}\p{N}$%.\s]/gu, ' ').split(/\s+/).map((w) => w.replace(/^\.+|\.+$/g, '')).filter(Boolean);
  const set = new Set();
  for (let i = 0; i + SHINGLE <= words.length && set.size < MAX_SHINGLES; i++) set.add(hash(words.slice(i, i + SHINGLE).join(' ')));
  return [...set];
}

function names(text) {
  const set = new Set();
  for (const m of normalise(text).matchAll(NAME)) {
    const words = m[0].split(' ').filter((w) => !STOP.has(w.toLowerCase()) && !/^[A-Z]{1,3}$/.test(w));
    if (words.length) set.add(words.join(' ').toLowerCase());
  }
  return [...set].slice(0, 50);
}

// Fingerprint of a source text: hashes, never raw text.
function fingerprint(text, extraNames = []) {
  return {
    phrases: phraseHashes(text),
    figures: [...new Set(figures(text).map((f) => f.key))],
    names: [...new Set([...names(text), ...extraNames.map((n) => normalise(n).toLowerCase()).filter(Boolean)])],
  };
}

// Compare a text with one fingerprint. -> {phrase: n, pairs: [{name, figure}], figures: [key], flagged}
function match(text, fp) {
  const own = new Set(phraseHashes(text));
  const phrase = fp.phrases.filter((h) => own.has(h)).length;
  const norm = normalise(text);
  const low = norm.toLowerCase();
  const figs = figures(text).filter((f) => fp.figures.includes(f.key));
  const standalone = [...new Set(figs.filter((f) => f.signed).map((f) => f.key))];
  const pairs = [];
  for (const n of fp.names) {
    let at = low.indexOf(n);
    while (at !== -1 && pairs.length < 10) {
      const hit = figs.find((f) => Math.abs(f.index - at) <= NEAR);
      if (hit) { pairs.push({ name: n, figure: hit.key }); break; }
      at = low.indexOf(n, at + n.length);
    }
  }
  return { phrase, pairs, figures: standalone, flagged: phrase > 0 || pairs.length > 0 || standalone.length > 0 };
}

export { normalise, figures, phraseHashes, names, fingerprint, match, hash, SHINGLE };
