// usage: node e2e/net.mjs <port> <seconds>
// Presses Send on the open Outbound preview and prints the network events (host + path only) for N seconds.
import { connect } from './cdp.mjs';
const [, , port, secs = '30'] = process.argv;
const c = await connect(port);
await c.send('Network.enable');
await c.evalJs('(document.querySelector("[data-act=send]")?.click(), true)');
await c.sleep(Number(secs) * 1000);
console.log(c.net.join('\n') || '(no network events)');
console.log(JSON.stringify(await c.evalJs('({ sending: __hfr.S.sending, ok: __hfr.S.result?.ok, err: (__hfr.S.result?.error || "").slice(0, 300) })')));
process.exit(0);
