// Bundles an entry module and everything it imports into ONE self-contained HTML file.
//   node build.mjs --entry src/main.js --out ../Clutch.html [--template src/index.html] [--title Clutch] [--minify]
// Paths are resolved from the source folder (the parent of tools/).
// three + esbuild are looked up in source/node_modules first, then in $CLUTCH_DEPS/node_modules.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_DEPS = path.join(os.tmpdir(), 'opencode', 'clutch-deps');

function depsDir() {
  for (const d of [root, process.env.CLUTCH_DEPS, DEFAULT_DEPS]) {
    if (d && fs.existsSync(path.join(d, 'node_modules', 'esbuild'))) return path.join(d, 'node_modules');
  }
  throw new Error('esbuild/three not found. Run "npm install" in the source folder first.');
}

export async function build({ entry, out, template, title = 'Clutch', minify = false, quiet = false }) {
  const nodeModules = depsDir();
  const esbuild = createRequire(path.join(nodeModules, 'x.js'))('esbuild');
  const r = await esbuild.build({
    entryPoints: [path.resolve(root, entry)],
    bundle: true, write: false, format: 'iife', target: 'es2022', minify, legalComments: 'none',
    nodePaths: [nodeModules], logLevel: 'warning',
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: {
      '.webp': 'binary', '.jpg': 'binary', '.png': 'binary', '.glb': 'binary', '.bin': 'binary',
      '.ogg': 'binary', '.webm': 'binary', '.mp3': 'binary', '.glsl': 'text', '.css': 'text'
    }
  });
  const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const html = template
    ? fs.readFileSync(path.resolve(root, template), 'utf8')
    : '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>__TITLE__</title><link rel="icon" href="data:,">' +
      '<style>html,body{margin:0;height:100%;background:#222;overflow:hidden}canvas{display:block}</style></head><body><script>/*__BUNDLE__*/</script></body></html>';
  const outFile = path.resolve(root, out);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  // split/join, not replace(): bundles contain "$&"-style sequences that replace() would expand
  fs.writeFileSync(outFile, html.split('__TITLE__').join(title).split('/*__BUNDLE__*/').join(js));
  if (!quiet) console.log(`built ${outFile}  ${(fs.statSync(outFile).size / 1048576).toFixed(2)} MB`);
  return outFile;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), opt = {};
  for (let i = 0; i < a.length; i++) {
    const k = a[i].replace(/^--/, '');
    if (k === 'minify') opt.minify = true; else opt[k] = a[++i];
  }
  build(opt).catch(e => { console.error(String(e.message || e).slice(0, 3000)); process.exit(1); });
}
