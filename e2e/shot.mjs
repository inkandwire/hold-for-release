// usage: node e2e/shot.mjs <port> <out.png> [js to run first] [width]
import { connect } from './cdp.mjs';
const [, , port, out, js = '', width = '1440'] = process.argv;
const c = await connect(port);
await c.send('Emulation.setDeviceMetricsOverride', { width: +width, height: 900, deviceScaleFactor: 1, mobile: false });
if (js) { const r = await c.evalJs(js); if (r !== undefined) console.log(typeof r === 'string' ? r : JSON.stringify(r)); }
await c.sleep(700);
await c.shot(out);
process.exit(0);
