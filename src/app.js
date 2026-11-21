// Hold for Release: the browser app. Vanilla DOM, no framework. State lives in S; views are template strings.
// innerHTML note: every dynamic string below goes through esc() (text) or is a number/enum from our own code,
// so user text, model replies and embargoed facts are never parsed as HTML.
import { sdk } from './ai/sdk.js';
import { createHybrid, probePromptApi, CLOUD_MODEL } from './ai/hybrid.js';
import { createDesk } from './ai/desk.js';
import { buildEmbargo } from './core/embargo.js';
import { mergeSpans } from './core/spans.js';
import { locate, bestFact } from './core/paraphrase.js';
import { etToUtcIso, etDateInput, hhmmEt, fmtEt, fmtLocal, countdown, isLifted } from './core/clock.js';
import { openStore } from './store.js';
import { DEMO_EMBARGO, DEMO_DRAFT } from './demo.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

const S = {
  view: 'desk', embs: [], currentId: null, drafts: {}, log: [], logOpen: new Set(),
  nano: 'unknown', dl: null, online: navigator.onLine, now: Date.now(), cloud: 'unknown',
  meaning: { status: 'idle', leaks: [] }, suggest: null, prep: null, ack: false, sending: false, result: null,
  editing: null, formError: '', busy: '',
};
let store; let hybrid; let desk; let wasLifted = null;

const cur = () => S.embs.find((e) => e.id === S.currentId) || null;
const draftOf = () => (S.currentId ? S.drafts[S.currentId] ?? '' : '');
const lifted = (e = cur()) => !!e && isLifted(e.liftAt, S.now);
const nanoReady = () => S.nano === 'available';
const clockTime = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

// ── boot ────────────────────────────────────────────────────────────────
async function boot() {
  store = await openStore();
  S.embs = (await store.all('embargoes')).sort((a, b) => Date.parse(a.liftAt) - Date.parse(b.liftAt));
  for (const d of await store.all('drafts')) S.drafts[d.id] = d.text;
  S.log = (await store.all('log')).sort((a, b) => b.t - a.t);
  S.currentId = S.embs[0]?.id ?? null;
  S.view = S.embs.length ? 'desk' : 'register';

  let config = null;
  try { const r = await fetch('firebase.config.json', { cache: 'no-store' }); if (r.ok) config = await r.json(); } catch { /* none */ }
  if (config && ['localhost', '127.0.0.1'].includes(location.hostname)) {
    try { const r = await fetch('appcheck-debug.json', { cache: 'no-store' }); if (r.ok) config.appCheckDebugToken = (await r.json()).token; } catch { /* none */ }
  }
  hybrid = createHybrid({ sdk: window.__hfrSdk || sdk, config, probe: probePromptApi });
  S.cloud = hybrid.cloudReady ? 'ready' : 'none';
  if (hybrid.cloudReady) { try { hybrid.init(); } catch (err) { S.cloud = 'error'; toast(`Cloud setup failed: ${err.message}`); } }
  desk = createDesk({
    hybrid, now: () => Date.now(), online: () => S.online,
    log: (row) => { S.log.unshift(row); store.put('log', row); if (S.view === 'outbound') renderView(); renderChrome(); },
  });
  await refreshNano();
  wasLifted = lifted();
  render();
  setInterval(tick, 1000);
  addEventListener('online', () => { S.online = true; renderChrome(); if (S.view === 'desk') updateInspector(); });
  addEventListener('offline', () => { S.online = false; renderChrome(); if (S.view === 'desk') updateInspector(); });
  window.__hfr = { S, get desk() { return desk; }, hybrid, refreshNano };
  document.documentElement.dataset.ready = '1';
}

async function refreshNano() {
  S.nano = await hybrid.nanoStatus();
  renderChrome();
  if (S.view === 'desk') updateInspector();
  if (S.nano === 'downloading') setTimeout(refreshNano, 3000);
}

function tick() {
  S.now = Date.now();
  const l = lifted();
  if (wasLifted === false && l) {
    wasLifted = l;
    toast('Lifted. Cloud help now runs on the full text.');
    renderBand(true);
    if (S.view === 'desk') updateInspector();
    if (S.view === 'register') renderView();
  } else wasLifted = l;
  renderBand(false);
  const c = $('#clk'); if (c) c.textContent = clockText();
}

$('#toast').addEventListener('click', (ev) => { ev.currentTarget.hidden = true; });
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 5000);
}

// ── chrome: tabs, status pills, the HOLD / CLEARED band ──────────────────
const etLabel = (iso) => fmtEt(iso, S.now).replace(/\b(E[SD]T)$/, 'ET ($1)'); // "16:00 ET (EST)": the zone family first, the DST state after
const lastWords = (s, n) => s.split(' ').slice(-n).join(' ');
function clockText() {
  const iso = new Date(S.now).toISOString();
  return `${hhmmEt(iso)} ET · ${lastWords(fmtLocal(iso, undefined, S.now), 2)}`;
}
function renderChrome() {
  $('#tabs').innerHTML = [['register', 'Register'], ['desk', 'Desk'], ['outbound', 'Outbound']].map(([k, l]) =>
    `<button data-view="${k}" ${S.view === k ? 'aria-current="page"' : ''}>${l}${k === 'outbound' && S.log.length ? `<span class="n">${S.log.length}</span>` : ''}</button>`).join('');
  const pills = [];
  const n = S.nano;
  if (n === 'available') pills.push('<span class="pill ok"><i></i>On-device AI ready</span>');
  else if (n === 'downloadable') pills.push('<span class="pill warn"><i></i>On-device model not downloaded <button data-act="download">Download</button></span>');
  else if (n === 'downloading') pills.push(`<span class="pill warn"><i></i>Downloading model${S.dl != null ? ` ${Math.round(S.dl * 100)}%` : '…'}</span>`);
  else if (n === 'unknown') pills.push('<span class="pill"><i></i>Checking on-device AI…</span>');
  else pills.push('<span class="pill bad"><i></i>On-device AI unavailable</span>');
  pills.push(S.cloud === 'error' ? '<span class="pill bad"><i></i>Cloud setup failed</span>' : S.cloud === 'ready' ? `<span class="pill ok"><i></i>Cloud ready</span><span class="pill ac" title="App Check: ${esc(hybrid.appCheck)}"><i></i>App Check on</span>` : '<span class="pill warn"><i></i>Cloud not configured</span>');
  if (!S.online) pills.push('<span class="pill bad"><i></i>Offline</span>');
  pills.push(`<span class="clock" id="clk" title="Device clock in ET and local time">${clockText()}</span>`);
  $('#status').innerHTML = pills.join('');
  renderBand(false);
}

function renderBand(flip) {
  const b = $('#band'); const e = cur();
  if (!e) { b.className = 'band idle'; b.innerHTML = '<span class="state">No embargo</span><span class="when">Add one in Register to start a desk.</span>'; return; }
  const when = `${etLabel(e.liftAt)} · ${fmtLocal(e.liftAt, undefined, S.now)}`;
  if (!lifted(e)) {
    b.className = 'band hold';
    b.innerHTML = `<span class="state">HOLD</span><span class="when">Lifts ${esc(when)}</span><button class="demo" data-act="lift60">Demo: lift in 60 s</button><span class="count"><small>lifts in</small>${countdown(e.liftAt, S.now)}</span>`;
  } else {
    b.className = 'band cleared' + (flip ? ' flip' : '');
    b.innerHTML = `<span class="state">CLEARED</span><span class="when">Lifted ${esc(when)}. The facts are public; full text may go to the cloud.</span><button class="demo" data-act="lift60">Demo: hold for 60 s again</button><span class="count"><small>lifted</small>${esc(hhmmEt(e.liftAt))} ET</span>`;
  }
}

// ── views ──────────────────────────────────────────────────────────────
function render() { renderChrome(); renderView(); }
function renderView() {
  const m = $('#main');
  m.innerHTML = { register: viewRegister, desk: viewDesk, outbound: viewOutbound }[S.view]();
  if (S.view === 'desk' && cur()) mountDesk();
  if (S.view === 'register') previewLift($('#regform'));
}

// Register ---------------------------------------------------------------
function viewRegister() {
  const list = S.embs.length
    ? S.embs.map((e) => `<button class="emb" data-act="pick" data-id="${esc(e.id)}" aria-current="${e.id === S.currentId}">
        <h3>${esc(e.title)}</h3>
        <div class="meta">${esc(etLabel(e.liftAt))} · ${esc(fmtLocal(e.liftAt, undefined, S.now))}</div>
        <div class="stat" style="margin-top:8px"><span class="chip ${lifted(e) ? 'rules' : 'hold'}">${lifted(e) ? 'CLEARED' : 'HOLD'}</span><span class="sub">${e.facts.filter((f) => f.kind === 'figure').length} figures · ${e.facts.filter((f) => f.kind === 'name').length} names · ${e.facts.filter((f) => f.kind === 'phrase').length} phrases</span></div>
      </button>`).join('')
    : `<div class="empty"><h2>Nothing is embargoed yet</h2><p>Paste the release you are holding. The desk lists its figures, names and key phrases, and keeps them on this device. Nothing here is synced.</p><button class="btn primary" data-act="demo">Load the demo embargo</button></div>`;
  const e = S.editing ? S.embs.find((x) => x.id === S.editing) : null;
  const d = e
    ? { title: e.title, date: etDateInput(e.liftAt), time: hhmmEt(e.liftAt), source: e.source, names: e.facts.filter((f) => f.kind === 'name').map((f) => f.text).join(', '), phrases: e.facts.filter((f) => f.kind === 'phrase').map((f) => f.text).join('\n') }
    : { title: '', date: etDateInput(new Date(S.now + 864e5).toISOString()), time: '16:00', source: '', names: '', phrases: '' };
  const sel = cur();
  return `<div class="reg">
    <section class="stack"><div><h2>Register</h2><p class="sub">Embargoes you hold. Stored in this browser only.</p></div><div class="emb-list">${list}</div>
      ${S.embs.length ? '<button class="btn ghost small" data-act="demo">Load the demo embargo</button>' : ''}</section>
    <section class="stack">
      <form class="panel stack" id="regform" novalidate>
        <h2>${e ? 'Edit embargo' : 'New embargo'}</h2>
        <label class="f"><span>Title</span><input class="in" name="title" value="${esc(d.title)}" required placeholder="Acme Corp, Q3 results"></label>
        <div class="row"><label class="f"><span>Lift date (US Eastern)</span><input class="in" type="date" name="date" value="${esc(d.date)}" required></label>
          <label class="f"><span>Lift time (ET)</span><input class="in" type="time" name="time" value="${esc(d.time)}" required></label></div>
        <p class="hint" id="liftpreview"></p>
        <label class="f"><span>Embargoed text</span><textarea class="in" name="source" rows="7" required placeholder="Paste the release you are holding. Figures with a currency sign, unit or percent become watched facts.">${esc(d.source)}</textarea></label>
        <label class="f"><span>Names to protect</span><input class="in" name="names" value="${esc(d.names)}" placeholder="Company, deal partner (comma separated)"><div class="hint">Masked as placeholders before any cloud call, and flagged next to a figure.</div></label>
        <label class="f"><span>Key phrases (one per line)</span><textarea class="in" name="phrases" rows="2" placeholder="raising full-year guidance">${esc(d.phrases)}</textarea></label>
        <p class="banner bad" id="formerr" role="alert" ${S.formError ? '' : 'hidden'}>${esc(S.formError)}</p>
        <div class="row" style="justify-content:flex-start"><button class="btn primary" type="submit" style="flex:0 0 auto">${e ? 'Save changes' : 'Add to register'}</button>${e ? '<button class="btn ghost" type="button" data-act="cancel-edit" style="flex:0 0 auto">Cancel</button>' : ''}</div>
      </form>
      ${sel ? `<div class="panel stack"><div class="stat" style="justify-content:space-between"><h2>${esc(sel.title)}</h2><span><button class="btn small" data-act="edit" data-id="${esc(sel.id)}">Edit</button> <button class="btn small danger" data-act="delete" data-id="${esc(sel.id)}">Delete</button></span></div>
        <div><h3>What this device is watching for</h3><div class="facts" style="margin-top:8px">${sel.facts.map((f) => `<span class="fact" title="${esc(f.kind)}">${esc(f.kind)} · ${esc(f.text)}</span>`).join('')}</div></div>
        <div><h3>Sentences the on-device model compares against</h3><ul class="plain" style="margin-top:8px">${sel.statements.map((s) => `<li class="sub">${esc(s.text)}</li>`).join('') || '<li class="sub">None. Add a key phrase or a figure.</li>'}</ul></div></div>` : ''}
    </section></div>`;
}

// Desk -------------------------------------------------------------------
function viewDesk() {
  const e = cur();
  if (!e) return `<div class="empty"><h2>Pick or add an embargo first</h2><p>The desk checks a draft against the facts you registered. Add the embargoed text in Register, or load the demo.</p><button class="btn primary" data-act="demo">Load the demo embargo</button></div>`;
  return `<div class="deskgrid">
    <section>
      <div class="sheet">
        <div class="sheet-head"><span>Draft for <b>${esc(e.title)}</b></span><span class="stat"><span id="wc"></span><button class="btn small ghost" data-act="demo-draft">Reset to demo draft</button></span></div>
        <div class="sheet-body"><div class="backdrop" id="bd" aria-hidden="true"></div>
          <textarea id="draft" aria-label="Draft text" spellcheck="true" placeholder="Write or paste what you plan to say. Anything that touches the embargo lights up."></textarea></div>
        <div class="legend" aria-label="Legend">
          <span><mark class="m-figure">$412.7 million</mark> exact figure</span>
          <span><mark class="m-phrase">key phrase</mark> exact or copied text</span>
          <span><mark class="m-paraphrase">nearly a fifth</mark> meaning, found on this device</span>
          <span><mark class="m-name">Name</mark> masked on send</span>
        </div>
      </div>
    </section>
    <aside class="stack" id="inspector"></aside></div>`;
}

function mountDesk() {
  const ta = $('#draft'); ta.value = draftOf();
  ta.addEventListener('input', () => {
    S.drafts[S.currentId] = ta.value;
    clearTimeout(mountDesk.t);
    const id = S.currentId; const text = ta.value;
    mountDesk.t = setTimeout(() => store.put('drafts', { id, text }), 300);
    S.suggest = null;
    updateMarks(); updateInspector();
  });
  updateMarks(); updateInspector();
}

function leakSpans() {
  const text = draftOf(); const out = [];
  for (const l of S.meaning.leaks || []) { const at = locate(text, l.quote); if (at) out.push({ ...at, kind: 'paraphrase', quote: l.quote, factId: l.factId }); }
  return out;
}
const isStale = () => S.meaning.status === 'done' && S.meaning.checkedText !== draftOf();

function updateMarks() {
  const e = cur(); const ta = $('#draft'); const bd = $('#bd'); if (!e || !ta) return;
  const text = ta.value;
  const spans = mergeSpans([...desk.scan(text, e), ...leakSpans()]);
  let html = ''; let at = 0;
  for (const s of spans) { html += esc(text.slice(at, s.start)) + `<mark class="m-${s.kind}">${esc(text.slice(s.start, s.end))}</mark>`; at = s.end; }
  html += esc(text.slice(at));
  bd.innerHTML = html + (text.endsWith('\n') ? ' ' : '');
  ta.style.height = 'auto'; ta.style.height = Math.max(220, ta.scrollHeight) + 'px';
  const words = (text.trim().match(/\S+/g) || []).length;
  $('#wc').textContent = `${words} word${words === 1 ? '' : 's'}`;
}

function findings() {
  const e = cur(); const text = draftOf(); const items = [];
  const seen = new Set();
  const scan = desk.scan(text, e);
  for (const s of scan) {
    if (s.kind === 'name') continue;
    const k = `${s.kind}|${s.text.toLowerCase()}`; if (seen.has(k)) continue; seen.add(k);
    items.push({
      kind: s.kind, quote: s.text, route: 'rules',
      label: { figure: 'Exact figure', phrase: 'Exact phrase', copied: 'Copied run' }[s.kind],
      why: { figure: 'Same number as an embargoed figure, whatever the spelling.', phrase: 'A key phrase you registered, word for word.', copied: 'Eight or more words copied from the embargoed text.' }[s.kind],
    });
  }
  for (const l of leakSpans()) {
    const st = bestFact(l.quote, e.statements, l.factId);
    items.push({ kind: 'meaning', quote: l.quote, route: 'device', label: 'Meaning', why: st ? `Says it without the number. Compared with: “${st.text.length > 90 ? `${st.text.slice(0, 89)}…` : st.text}”` : 'Says it without the number.' });
  }
  return { items, names: new Set(scan.filter((s) => s.kind === 'name').map((n) => n.text.toLowerCase())).size };
}

function updateInspector() {
  const el = $('#inspector'); const e = cur(); if (!el || !e) return;
  const m = S.meaning; const { items, names } = findings(); const l = lifted(e);
  const empty = !draftOf().trim();
  const stale = isStale();
  let meaning;
  if (m.status === 'running') meaning = '<span class="spin" aria-hidden="true"></span>Reading the draft on this device…';
  else if (m.status === 'done') meaning = `<span class="chip dev">ON DEVICE</span> ${m.leaks.length ? `${m.leaks.length} fact${m.leaks.length === 1 ? '' : 's'} said without the number` : 'No hidden facts found'} · ${(m.ms / 1000).toFixed(1)} s${stale ? ' · <b>draft changed since</b>' : ''}`;
  else if (m.status === 'unavailable') meaning = `<span class="chip err">NOT RUN</span> ${esc(m.blocked)}`;
  else if (m.status === 'error') meaning = `<span class="chip err">ERROR</span> ${esc(m.error)}`;
  else meaning = 'Not run yet. Catches “nearly a fifth” and other facts said without the number.';
  const banners = [];
  if (!nanoReady()) banners.push(`<p class="banner">${S.nano === 'downloadable' ? 'The on-device model is not downloaded yet. Use Download in the top bar. Exact and figure checks work now.' : S.nano === 'downloading' ? 'The on-device model is still downloading. Exact and figure checks work now.' : S.nano === 'unknown' ? 'Checking for on-device AI…' : 'On-device AI is not available in this browser. Exact and figure checks still work. The meaning check needs on-device AI, so nothing was sent.'}</p>`);
  if (!S.online) banners.push('<p class="banner">You are offline. Checks on this device still work. Cloud help is off.</p>');
  if (S.cloud === 'none') banners.push('<p class="banner info">This build has no Firebase config, so cloud help is off. Everything on this device works.</p>');
  const canCloud = S.online && S.cloud === 'ready' && !empty;
  el.innerHTML = `${banners.join('')}
    <div class="panel stack">
      <h3>Meaning check <span class="sub">· always on this device</span></h3>
      <p class="sub" id="meaning-state" aria-live="polite">${meaning}</p>
      <button class="btn ${m.status === 'done' ? '' : 'primary'}" data-act="meaning" ${m.status === 'running' || empty || !nanoReady() ? 'disabled' : ''}>${m.status === 'done' ? 'Check again' : 'Check meaning on this device'}</button>
    </div>
    <div class="panel stack">
      <div class="stat" style="justify-content:space-between"><h3>Findings</h3><span class="chip ${l ? 'rules' : 'hold'}">${l ? 'CLEARED' : 'HOLD'}</span></div>
      ${items.length ? `<ul class="find">${items.map((i) => `<li><div class="top2"><span class="kind">${esc(i.label)}</span>${i.route === 'device' ? '<span class="chip dev">ON DEVICE</span>' : '<span class="chip rules">RULES · NO MODEL</span>'}</div><div class="q">“${esc(i.quote)}”</div><div class="why">${esc(i.why)}</div></li>`).join('')}</ul>`
        : `<p class="sub">${empty ? 'Write or paste a draft. Findings appear as you type.' : 'No exact figures or phrases found.'}</p>`}
      ${names ? `<p class="sub">${names} protected name${names === 1 ? '' : 's'} in the draft. Masked before any cloud call.</p>` : ''}
    </div>
    <div class="panel stack">
      <h3>Help with the writing</h3>
      <p class="sub">${l ? 'The embargo has lifted. These run on the full text.' : 'Before the lift only placeholders may leave this device, and you confirm the exact text first.'}</p>
      <div class="actions">
        <button class="btn" data-act="polish" ${canCloud && !S.busy ? '' : 'disabled'}>${l ? 'Polish with AI' : 'Polish with AI (placeholders only)'}</button>
        <button class="btn" data-act="headlines" ${canCloud && !S.busy ? '' : 'disabled'}>Headline variants</button>
        <button class="btn" data-act="suggest" ${nanoReady() && !empty && !S.busy ? '' : 'disabled'}>Rephrase selection <span class="sub">on this device</span></button>
      </div>
      ${!canCloud && !empty ? `<p class="hint">${!S.online ? 'Offline: cloud help is off.' : S.cloud !== 'ready' ? 'Cloud is not configured in this build.' : ''}</p>` : ''}
      ${S.busy ? `<p class="sub" aria-live="polite"><span class="spin" aria-hidden="true"></span>${esc(S.busy)}</p>` : ''}
      ${S.suggest ? `<div class="sug">${esc(S.suggest.text)}<div class="stat" style="margin-top:8px;font:400 12px var(--sans)"><span class="chip ${S.suggest.source === 'ON_DEVICE' ? 'dev' : 'cloud'}">${esc(S.suggest.source)}</span><button class="btn small" data-act="use-suggest">Replace selection</button></div></div>` : ''}
    </div>`;
}

// Outbound ---------------------------------------------------------------
const tokHtml = (t) => esc(t).replace(/\[[A-Z]{2,5}_\d+\]/g, (m) => `<span class="tok">${m}</span>`);
const chipFor = (src) => (src === 'ON_DEVICE' ? '<span class="chip dev">ON DEVICE</span>' : src === 'IN_CLOUD' ? '<span class="chip cloud">IN CLOUD</span>' : '<span class="chip err">ERROR</span>');
const shortErr = (e) => (e.length > 160 ? `${e.slice(0, 157).replace(/\s+\S*$/, '')}…` : e);
const taskLabel = (t) => ({ polish: 'Polish with AI', headlines: 'Headline variants' }[t] || t);

function viewOutbound() {
  const e = cur(); const p = S.prep; const r = S.result;
  let preview;
  if (p) {
    const tokenized = p.route.payload === 'tokenized';
    const map = Object.entries(p.map);
    preview = `<div class="panel stack">
      <div class="stat" style="justify-content:space-between"><h2>${esc(taskLabel(p.task))}: preview</h2>${tokenized ? '<span class="chip hold">PLACEHOLDERS ONLY</span>' : '<span class="chip rules">FULL TEXT · LIFTED</span>'}</div>
      <p class="sub">This is the exact text the cloud will receive. ${esc(p.route.reason)}</p>
      <div class="stat"><span class="chip cloud">${esc(p.route.mode)}</span><span class="chip rules">${esc(CLOUD_MODEL)}</span><span class="chip rules">${new TextEncoder().encode(p.prompt).length} bytes</span></div>
      <div class="wire" id="wire" tabindex="0" aria-label="Exact text that will be sent"><span class="instr">${esc(p.prompt.slice(0, p.prompt.length - p.text.length))}</span>${tokHtml(p.text)}</div>
      ${map.length ? `<details open><summary>${map.length} placeholder${map.length === 1 ? '' : 's'}: the real text stays here</summary><div class="tablewrap"><table class="map"><thead><tr><th>Sent as</th><th>Stays on this device</th></tr></thead><tbody>${map.map(([k, v]) => `<tr><td><span class="tok">${esc(k)}</span></td><td>${esc(v)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
      ${p.route.needsAck ? `<label class="banner"><input type="checkbox" id="ack" ${S.ack ? 'checked' : ''}> The meaning check did not run, so a leak written in other words may remain. Send anyway.</label>` : ''}
      <div class="row" style="justify-content:flex-start"><button class="btn primary" data-act="send" style="flex:0 0 auto" ${S.sending || (p.route.needsAck && !S.ack) ? 'disabled' : ''}>${S.sending ? 'Sending…' : 'Send this'}</button><button class="btn ghost" data-act="cancel" style="flex:0 0 auto">Cancel</button></div>
    </div>`;
  } else {
    preview = `<div class="empty"><h2>Nothing is waiting to leave</h2><p>Before the lift, “Polish with AI” on the Desk builds a preview here: your text with placeholders. Nothing is sent until you press Send.</p>${e ? '<button class="btn" data-act="to-desk">Back to the desk</button>' : ''}</div>`;
  }
  let result = '';
  if (r) {
    if (r.ok) result = `<div class="panel stack"><div class="stat" style="justify-content:space-between"><h2>Reply</h2><span class="stat">${chipFor(r.source)}<span class="chip rules">${(r.ms / 1000).toFixed(1)} s</span></span></div>
      ${r.restored ? '<p class="sub">Placeholders came back intact. The real figures were restored on this device.</p>' : ''}
      <div class="result">${esc(r.text)}</div>
      <div class="row" style="justify-content:flex-start"><button class="btn small primary" data-act="use-reply" style="flex:0 0 auto">${r.task === 'headlines' ? 'Add to draft' : 'Use as draft'}</button><button class="btn small" data-act="copy-reply" style="flex:0 0 auto">Copy</button></div></div>`;
    else result = `<div class="panel stack"><h2>Not used</h2><p class="banner bad" role="alert">${esc(shortErr(r.error))}</p>${r.error.length > 160 ? `<details><summary>Full error</summary><div class="wire">${esc(r.error)}</div></details>` : ''}<p class="sub">Nothing came back, so your draft is unchanged.</p>${r.diff ? `<div class="sub">Missing: ${esc(r.diff.missing.join(', ') || 'none')} · Unexpected: ${esc(r.diff.unknown.join(', ') || 'none')}</div><details><summary>Raw reply</summary><div class="wire">${tokHtml(r.raw)}</div></details>` : ''}</div>`;
  }
  const log = S.log.length ? `<div class="panel stack">
      <div class="stat" style="justify-content:space-between"><h2>Outbound log</h2><button class="btn small ghost" data-act="clear-log">Clear log</button></div>
      <p class="sub">Every model call, with where it ran and the exact text that left. Calls that ran on this device leave 0 bytes.</p>
      <div class="tablewrap"><table class="log"><thead><tr><th>Time</th><th>What</th><th>Ran</th><th>Mode</th><th>When</th><th class="num">Left device</th></tr></thead><tbody>
      ${S.log.map((x) => `<tr class="${S.logOpen.has(x.id) ? 'open' : ''}"><td>${esc(clockTime(x.t))}</td><td>${x.body ? `<button class="btn small ghost" data-act="logrow" data-id="${esc(x.id)}">${esc(x.task)}${x.tokenized ? ' · placeholders' : ''}</button>` : esc(x.task)}</td><td>${chipFor(x.source)}</td><td><span class="chip rules">${esc(x.mode)}</span></td><td>${esc(x.phase)}</td><td class="num">${x.bytesOut} B</td></tr>${S.logOpen.has(x.id) ? `<tr class="open bodyrow"><td colspan="6"><div class="wire" aria-label="Exact text that left the device">${tokHtml(x.body || '')}</div></td></tr>` : ''}`).join('')}
      </tbody></table></div></div>`
    : '<div class="panel"><h2>Outbound log</h2><p class="sub">Empty. Every call to a model will be listed here with where it ran and the exact text that left.</p></div>';
  return `<div class="out"><section class="stack">${preview}${result}</section><section class="stack">${log}</section></div>`;
}

// ── actions ─────────────────────────────────────────────────────────────
async function saveEmb(emb) { await store.put('embargoes', emb); S.embs = (await store.all('embargoes')).sort((a, b) => Date.parse(a.liftAt) - Date.parse(b.liftAt)); }

async function loadDemo() {
  const date = etDateInput(new Date(S.now).toISOString());
  let liftAt = etToUtcIso(date, '16:00');
  if (Date.parse(liftAt) <= S.now + 60000) liftAt = etToUtcIso(etDateInput(new Date(S.now + 864e5).toISOString()), '16:00');
  await saveEmb(buildEmbargo({ id: 'demo', liftAt, ...DEMO_EMBARGO }));
  S.currentId = 'demo'; S.drafts.demo = DEMO_DRAFT; await store.put('drafts', { id: 'demo', text: DEMO_DRAFT });
  S.meaning = { status: 'idle', leaks: [] }; S.prep = null; S.result = null; S.view = 'desk'; wasLifted = lifted();
  render();
}

async function runMeaning() {
  const e = cur(); const text = draftOf(); if (!e || !text.trim()) return null;
  S.meaning = { status: 'running', leaks: [] }; updateInspector();
  try {
    const r = await desk.checkMeaning({ emb: e, draft: text, nano: nanoReady() });
    S.meaning = { status: r.verdict === 'checked' ? 'done' : r.verdict, leaks: r.leaks, ms: r.ms, source: r.source, error: r.error, blocked: r.blocked, checkedText: text };
  } catch (err) { S.meaning = { status: 'error', leaks: [], error: String(err.message || err) }; }
  updateMarks(); updateInspector();
  return S.meaning;
}

async function prepare(task) {
  const e = cur(); if (!e) return;
  if (nanoReady() && (S.meaning.status === 'idle' || isStale())) { S.busy = 'Checking the meaning on this device first…'; updateInspector(); await runMeaning(); S.busy = ''; }
  const verdict = S.meaning.status === 'done' && !isStale() ? 'checked' : S.meaning.status === 'unavailable' ? 'unavailable' : 'unknown';
  const prep = desk.prepareCloud({ emb: e, draft: draftOf(), leaks: leakSpans(), task, nano: nanoReady(), deviceVerdict: verdict });
  if (prep.blocked) { toast(prep.blocked); updateInspector(); return; }
  S.prep = prep; S.result = null; S.ack = false; S.view = 'outbound'; render();
}

async function send() {
  const e = cur(); if (!S.prep || S.sending) return;
  S.sending = true; renderView();
  const res = await desk.sendCloud(S.prep, e);
  S.sending = false;
  S.result = { ...res, task: S.prep.task, restored: res.ok && Object.keys(S.prep.map).length > 0 };
  if (res.ok || res.diff) S.prep = null; // on a plain failure the preview stays, so Send can be tried again
  render();
}

function suggestSelection() {
  const ta = $('#draft'); const e = cur();
  const [a, b] = [ta.selectionStart, ta.selectionEnd];
  if (a === b) { toast('Select a sentence in the draft first.'); return; }
  const sentence = ta.value.slice(a, b);
  S.busy = 'Rephrasing on this device…'; updateInspector();
  desk.suggest({ emb: e, sentence, nano: nanoReady() }).then((r) => {
    S.busy = '';
    if (!r.ok) toast(r.error); else S.suggest = { ...r, a, b, sentence };
    updateInspector();
  }).catch((err) => { S.busy = ''; toast(String(err.message || err)); updateInspector(); });
}

async function setDraft(text) {
  S.drafts[S.currentId] = text; await store.put('drafts', { id: S.currentId, text });
  S.meaning = { status: 'idle', leaks: [] }; S.suggest = null;
}

const actions = {
  async demo() { await loadDemo(); },
  async 'demo-draft'() { await setDraft(DEMO_DRAFT); renderView(); },
  pick(el) { S.currentId = el.dataset.id; S.meaning = { status: 'idle', leaks: [] }; S.prep = null; S.result = null; wasLifted = lifted(); render(); },
  edit(el) { S.editing = el.dataset.id; S.formError = ''; renderView(); },
  'cancel-edit'() { S.editing = null; S.formError = ''; renderView(); },
  async delete(el) {
    if (!confirm('Delete this embargo and its draft from this browser?')) return;
    await store.del('embargoes', el.dataset.id); await store.del('drafts', el.dataset.id);
    S.embs = S.embs.filter((x) => x.id !== el.dataset.id); delete S.drafts[el.dataset.id];
    if (S.currentId === el.dataset.id) S.currentId = S.embs[0]?.id ?? null;
    S.editing = null; render();
  },
  async lift60() {
    const e = cur(); if (!e) return;
    await saveEmb({ ...e, liftAt: new Date(S.now + 60000).toISOString() });
    wasLifted = false; S.prep = null; S.result = null; render();
  },
  async download() {
    S.nano = 'downloading'; S.dl = 0; renderChrome();
    try { await hybrid.prepareDevice((p) => { S.dl = p; renderChrome(); }); } catch (err) { toast(String(err.message || err)); }
    await refreshNano();
  },
  meaning() { return runMeaning(); },
  polish() { return prepare('polish'); },
  headlines() { return prepare('headlines'); },
  suggest: suggestSelection,
  async 'use-suggest'() {
    const s = S.suggest; const t = draftOf();
    await setDraft(t.slice(0, s.a) + s.text.trim() + t.slice(s.b)); renderView();
  },
  send,
  cancel() { S.prep = null; S.result = null; renderView(); },
  'to-desk'() { S.view = 'desk'; render(); },
  async 'use-reply'() {
    const r = S.result; const t = draftOf();
    await setDraft(r.task === 'headlines' ? `${t}\n\n${r.text}` : r.text); S.view = 'desk'; S.result = null; render();
  },
  async 'copy-reply'() { try { await navigator.clipboard.writeText(S.result.text); toast('Copied.'); } catch { toast('Copy was blocked by the browser.'); } },
  logrow(el) { const id = el.dataset.id; if (S.logOpen.has(id)) S.logOpen.delete(id); else S.logOpen.add(id); renderView(); },
  async 'clear-log'() { await store.clear('log'); S.log = []; S.logOpen.clear(); render(); },
};

document.addEventListener('click', (ev) => {
  const v = ev.target.closest('[data-view]');
  if (v) { S.view = v.dataset.view; render(); return; }
  const a = ev.target.closest('[data-act]');
  if (a && actions[a.dataset.act]) { ev.preventDefault(); actions[a.dataset.act](a); }
});
document.addEventListener('change', (ev) => {
  if (ev.target.id === 'ack') { S.ack = ev.target.checked; const b = $('[data-act="send"]'); if (b) b.disabled = S.sending || (S.prep.route.needsAck && !S.ack); }
});
document.addEventListener('input', (ev) => { if (ev.target.form?.id === 'regform') previewLift(ev.target.form); });

function previewLift(form) {
  const p = $('#liftpreview'); if (!p || !form) return;
  try { const iso = etToUtcIso(form.date.value, form.time.value); p.textContent = `= ${fmtLocal(iso, undefined, S.now)} on this device (${LOCAL_TZ}), ${etLabel(iso)}.`; } catch { p.textContent = ''; }
}

document.addEventListener('submit', async (ev) => {
  if (ev.target.id !== 'regform') return;
  ev.preventDefault();
  const f = ev.target; const g = (n) => f[n].value;
  try {
    if (!g('title').trim()) throw new Error('Give the embargo a title.');
    const liftAt = etToUtcIso(g('date'), g('time'));
    const id = S.editing || `e${Date.now().toString(36)}`;
    const emb = buildEmbargo({ id, title: g('title'), liftAt, source: g('source'), names: g('names').split(','), phrases: g('phrases').split('\n') });
    await saveEmb(emb);
    S.currentId = id; S.editing = null; S.formError = ''; S.meaning = { status: 'idle', leaks: [] }; wasLifted = lifted();
    if (S.drafts[id] === undefined) S.drafts[id] = '';
    S.view = 'desk'; render(); toast('Saved. The desk is watching for these facts.');
  } catch (err) { S.formError = String(err.message || err); renderView(); }
});

boot();
