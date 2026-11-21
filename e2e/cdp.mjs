// Minimal Chrome DevTools Protocol client (Node 22+ has a global WebSocket). No dependencies.
// Dev tooling only: drives a throwaway Chrome profile for the screenshots and the on-device eval.
import { writeFileSync } from 'node:fs';

// Captured console text can carry an App Check debug token (a UUID). Never print one.
const redact = (t) => String(t).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[REDACTED]');

export async function connect(port, urlPart = '') {
  let tab;
  for (let i = 0; i < 60 && !tab; i++) {
    try {
      const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      tab = tabs.find((t) => t.type === 'page' && t.url.includes(urlPart));
    } catch { /* chrome not up yet */ }
    if (!tab) await new Promise((r) => setTimeout(r, 500));
  }
  if (!tab) throw new Error('no tab matching ' + urlPart);
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const waiting = new Map();
  const errors = [];
  const net = []; // Network events, URL host+path only (no headers, no bodies)
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.method === 'Runtime.exceptionThrown') errors.push(redact(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(redact(d.params.args.map((a) => a.value ?? a.description).join(' ')));
    if (d.method === 'Network.requestWillBeSent') net.push(`> ${d.params.request.method} ${new URL(d.params.request.url).host}${new URL(d.params.request.url).pathname}`);
    if (d.method === 'Network.responseReceived') net.push(`< ${d.params.response.status} ${new URL(d.params.response.url).host}${new URL(d.params.response.url).pathname}`);
    if (d.method === 'Network.loadingFailed') net.push(`! ${d.params.errorText}`);
    if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id;
    waiting.set(i, (d) => (d.error ? rej(new Error(`${method}: ${d.error.message}`)) : res(d.result)));
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const evalJs = async (expression, { timeout = 120000 } = {}) => {
    const r = await Promise.race([
      send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }),
      new Promise((_, j) => setTimeout(() => j(new Error('eval timeout')), timeout)),
    ]);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const shot = async (file) => { writeFileSync(file, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const goto = async (url) => { await send('Page.navigate', { url }); await sleep(1500); };
  await send('Page.enable');
  await send('Runtime.enable');
  return { net, errors, send, evalJs, shot, goto, sleep, close: () => ws.close() };
}
