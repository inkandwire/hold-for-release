import { connect } from './cdp.mjs';
const c = await connect(process.argv[2]);
console.log(JSON.stringify(await c.send('Page.navigate', { url: process.argv[3] })));
await c.sleep(2500);
console.log(await c.evalJs('location.href+" | "+document.title'));
process.exit(0);
