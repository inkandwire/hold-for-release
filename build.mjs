// Build dist/: bundle the app with esbuild, copy static files and fonts.
// If firebase.local.json exists (untracked) it is copied to dist/firebase.config.json so the hosted copy can reach the cloud.
// A Firebase web config is public by design, but it never goes into git.
import { build } from 'esbuild';
import { cpSync, mkdirSync, existsSync, rmSync, copyFileSync, readdirSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/fonts', { recursive: true });
await build({
  entryPoints: { app: 'src/app.js', eval: 'src/eval.js' },
  bundle: true, format: 'esm', target: 'chrome140', outdir: 'dist', minify: true, sourcemap: false, legalComments: 'none',
});
for (const f of readdirSync('web')) copyFileSync(`web/${f}`, `dist/${f}`);
cpSync('eval/paraphrase.json', 'dist/paraphrase.json');
const fonts = [
  ['newsreader', 'newsreader-latin-400-normal'], ['newsreader', 'newsreader-latin-400-italic'], ['newsreader', 'newsreader-latin-600-normal'],
  ['ibm-plex-sans', 'ibm-plex-sans-latin-400-normal'], ['ibm-plex-sans', 'ibm-plex-sans-latin-500-normal'], ['ibm-plex-sans', 'ibm-plex-sans-latin-600-normal'],
  ['ibm-plex-mono', 'ibm-plex-mono-latin-400-normal'], ['ibm-plex-mono', 'ibm-plex-mono-latin-500-normal'],
];
for (const [pkg, f] of fonts) copyFileSync(`node_modules/@fontsource/${pkg}/files/${f}.woff2`, `dist/fonts/${f}.woff2`);
const cfg = ['firebase.local.json'].find(existsSync);
if (cfg) { copyFileSync(cfg, 'dist/firebase.config.json'); console.log('firebase config: found, copied to dist/firebase.config.json'); }
else console.log('firebase config: none (on-device features work; cloud calls will say so)');
console.log('built dist/');
