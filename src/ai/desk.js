// Orchestration: scan -> route -> tokenize -> call -> detokenize -> log.
// Every model call goes through run(), and every run is logged with the exact text that was sent.
import { findSpans } from '../core/spans.js';
import { route } from '../core/route.js';
import { tokenize, detokenize } from '../core/tokenize.js';
import { buildPrompt, parseLeaks } from '../core/paraphrase.js';

const TAGS = 'Keep every placeholder such as [FIG_1], [CO_1], [TXT_1] or [PARA_1] exactly as written, character for character. Do not add, remove, reword or explain them.';

// TAGS only when placeholders are present; a full-text body (after the lift) carries no placeholder talk.
export function cloudPrompt(task, text, tokenized = true) {
  const tags = tokenized ? ` ${TAGS}` : '';
  if (task === 'headlines') return `Write three headline variants for this announcement, one per line, no numbering.${tags}\n\n${text}`;
  return `Polish this draft for clarity and a calm, factual tone. Keep the meaning and the length close to the original.${tags} Return only the polished text.\n\n${text}`;
}
export const suggestPrompt = (sentence) => `Suggest one clearer way to word this sentence. Return only the sentence.\n\n${sentence}`;

export function createDesk({ hybrid, now = () => Date.now(), online = () => true, log = () => {} }) {
  let seq = 0;
  const entry = (e) => { const row = { id: `${now()}-${++seq}`, t: now(), ...e }; log(row); return row; };

  // Deterministic layer: runs offline, never calls a model.
  const scan = (draft, emb) => findSpans(draft, emb);

  async function checkMeaning({ emb, draft, nano }) {
    const r = route({ task: 'paraphrase', now: now(), liftAt: emb.liftAt, nano, online: online() });
    if (r.blocked) return { verdict: 'unavailable', leaks: [], blocked: r.blocked, route: r };
    const exact = scan(draft, emb);
    const prompt = buildPrompt(emb.statements, draft);
    // Nano is not deterministic even at temperature 0 (it caught all three demo leaks in 4 of 6 single runs),
    // so ask twice and keep the union. On-device calls cost nothing, and both passes stay on the device.
    const PASSES = 2;
    const raws = []; let ms = 0; let source = 'ON_DEVICE';
    for (let i = 0; i < PASSES; i++) {
      const res = await hybrid.run('device-json', prompt);
      if (res.source !== 'ON_DEVICE') throw new Error(`Embargoed facts must stay on this device, but the SDK reported ${res.source}.`);
      raws.push(res.text); ms += res.ms; source = res.source;
    }
    entry({ task: 'meaning check', where: 'device', mode: r.mode, source, phase: phase(emb, now()), body: null, bytesOut: 0, ms, note: `Facts and draft stayed on this device (${PASSES} passes).` });
    const lists = raws.map((t) => { try { return JSON.parse(t).leaks; } catch { return null; } });
    const merged = lists.some(Array.isArray) ? JSON.stringify({ leaks: lists.filter(Array.isArray).flat() }) : raws[0];
    const parsed = parseLeaks(merged, draft, emb.statements, exact);
    return { verdict: parsed.error ? 'error' : 'checked', leaks: parsed.leaks, dropped: parsed.dropped, error: parsed.error, source, ms, route: r };
  }

  // Build what WOULD be sent. Nothing leaves until send() is called with the result.
  function prepareCloud({ emb, draft, leaks = [], task, nano, deviceVerdict }) {
    const spans = scan(draft, emb);
    const r = route({ task, hits: [...spans, ...leaks], deviceVerdict, now: now(), liftAt: emb.liftAt, online: online(), nano });
    if (r.blocked) return { blocked: r.blocked, route: r };
    let text = draft;
    let map = {};
    if (r.payload === 'tokenized') {
      const t = tokenize(draft, [...spans, ...leaks.map((l) => ({ start: l.start, end: l.end, kind: 'paraphrase' }))]);
      text = t.text; map = t.map;
      // Defence in depth: the deterministic scan must find nothing in what is about to leave.
      if (findSpans(text, emb).length) return { blocked: 'The placeholder text still contains an embargoed fact. Nothing was sent.', route: r };
    }
    return { route: r, task, text, map, prompt: cloudPrompt(task, text, r.payload === 'tokenized'), liftAtAtPrep: emb.liftAt };
  }

  async function sendCloud(prep, emb) {
    // Re-check the clock: if the lift time moved later since the preview, a full-text body is no longer allowed.
    const again = route({ task: prep.task, now: now(), liftAt: emb.liftAt, online: online(), nano: true, deviceVerdict: 'checked' });
    if (again.blocked) return { ok: false, error: again.blocked };
    if (prep.route.payload === 'full' && again.payload !== 'full') return { ok: false, error: 'The lift time changed after the preview. Nothing was sent. Prepare it again.' };
    const kind = prep.route.mode === 'ONLY_IN_CLOUD' ? 'cloud-only' : 'cloud-pref';
    let res;
    try { res = await hybrid.run(kind, prep.prompt); } catch (e) {
      entry({ task: prep.task, where: 'cloud', mode: prep.route.mode, source: 'ERROR', phase: phase(emb, now()), body: prep.prompt, bytesOut: byteLen(prep.prompt), tokenized: prep.route.payload === 'tokenized', note: String(e.message || e) });
      return { ok: false, error: String(e.message || e), code: e.code };
    }
    // PREFER_IN_CLOUD tries the cloud first, so even an ON_DEVICE answer may follow a request that already left. Count it.
    const triedCloud = prep.route.mode !== 'ONLY_ON_DEVICE';
    const row = entry({ task: prep.task, where: res.source === 'ON_DEVICE' ? 'device' : 'cloud', mode: prep.route.mode, source: res.source, phase: phase(emb, now()), body: prep.prompt, bytesOut: triedCloud ? byteLen(prep.prompt) : 0, tokenized: prep.route.payload === 'tokenized', ms: res.ms, note: res.source === 'ON_DEVICE' ? 'The cloud was tried first and did not answer; Nano answered. The request body is counted as sent.' : prep.route.payload === 'tokenized' ? 'Placeholders only.' : 'Full text (embargo lifted).' });
    if (!Object.keys(prep.map).length) return { ok: true, text: res.text, source: res.source, ms: res.ms, row };
    const d = detokenize(res.text, prep.map);
    if (!d.ok) return { ok: false, source: res.source, error: 'The cloud changed or dropped a placeholder, so the reply was rejected.', diff: d, raw: res.text, row };
    return { ok: true, text: d.text, source: res.source, ms: res.ms, row };
  }

  async function suggest({ emb, sentence, nano }) {
    const r = route({ task: 'suggest', now: now(), liftAt: emb.liftAt, nano, online: online() });
    if (r.blocked) return { ok: false, error: r.blocked };
    const prompt = suggestPrompt(sentence);
    const res = await hybrid.run(r.mode === 'ONLY_ON_DEVICE' ? 'device-only' : 'device-pref', prompt);
    const left = res.source !== 'ON_DEVICE';
    entry({ task: 'suggestion', where: left ? 'cloud' : 'device', mode: r.mode, source: res.source, phase: phase(emb, now()), body: left ? prompt : null, bytesOut: left ? byteLen(prompt) : 0, ms: res.ms, note: left ? 'Nano was missing; full text after the lift.' : 'Stayed on this device.' });
    return { ok: true, text: res.text, source: res.source, ms: res.ms };
  }

  return { scan, checkMeaning, prepareCloud, sendCloud, suggest };
}

const phase = (emb, t) => (t >= Date.parse(emb.liftAt) ? 'after lift' : 'before lift');
const byteLen = (s) => new TextEncoder().encode(s).length;
