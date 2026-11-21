// usage: node e2e/probe.mjs <port> <url|-> <js expression>
// With a url: opens it in a NEW tab (closing the other pages), waits for the app, prints the expression value.
import { connect } from './cdp.mjs';
const [, , port, url, js = 'document.title'] = process.argv;
if (url !== '-') {
  const base = `http://127.0.0.1:${port}`;
  const old = (await (await fetch(`${base}/json`)).json()).filter((t) => t.type === 'page');
  await fetch(`${base}/json/new?about:blank`, { method: 'PUT' });
  for (const t of old) await fetch(`${base}/json/close/${t.id}`);
}
const c = await connect(port);
if (url !== '-') { await c.send('Page.navigate', { url }); await c.sleep(1500); for (let i = 0; i < 20; i++) { if (await c.evalJs('document.documentElement.dataset.ready')) break; await c.sleep(500); } }
await c.sleep(300);
if (c.errors.length) console.log('PAGE ERRORS:', c.errors.join(' || '));
const r = await c.evalJs(js);
console.log(typeof r === 'string' ? r : JSON.stringify(r));
process.exit(0);
