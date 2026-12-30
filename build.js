// Builds the whole app into one file, index.html, plus sw.js, which keeps a
// copy of it on each device.
//   npm run build
// The version comes from package.json (0.1.0 shows as v0.1), the date from
// "buildDate" there, so rebuilding old code doesn't change what it says.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const esbuild = require('esbuild');
const pkg = require('./package.json');

const src = (f) => path.join(__dirname, 'src', f);
const hash = (text) => `sha256-${crypto.createHash('sha256').update(text).digest('base64')}`;
// latin-ext carries the macron letters: ā ē ī ō ū.
const RANGES = { latin: 'U+0000-00FF,U+2000-206F', 'latin-ext': 'U+0100-02BA,U+1E00-1E9F' };
const fonts = [400, 600].flatMap((w) => Object.entries(RANGES).map(([set, range]) => {
  const file = require.resolve(`@fontsource/ibm-plex-sans/files/ibm-plex-sans-${set}-${w}-normal.woff2`);
  return `@font-face{font-family:'IBM Plex Sans';font-weight:${w};font-display:swap;unicode-range:${range};src:url(data:font/woff2;base64,${fs.readFileSync(file, 'base64')}) format('woff2')}`;
})).join('');

const [major, minor] = pkg.version.split('.');
const [y, m, d] = pkg.buildDate.split('-').map(Number);
const version = `v${major}.${minor} · ${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;

const script = esbuild.buildSync({
  entryPoints: [src('main.js')], bundle: true, minify: true, write: false, format: 'iife', target: ['es2020', 'safari15'],
  charset: 'ascii', define: { __VERSION__: JSON.stringify(version) }, legalComments: 'none',
}).outputFiles[0].text.replace(/<\/script/gi, '<\\/script').trim();
const style = fonts + esbuild.transformSync(fs.readFileSync(src('styles.css'), 'utf8'), { loader: 'css', minify: true }).code.trim();

// Functions, not strings, as replacements: the code contains "$&" and friends.
const html = fs.readFileSync(src('index.html'), 'utf8')
  .replace('__SCRIPT_HASH__', () => hash(script)).replace('__STYLE_HASH__', () => hash(style))
  .replace('__STYLE__', () => style).replace('__SCRIPT__', () => script);
fs.writeFileSync(path.join(__dirname, 'index.html'), html);

// The device's own copy of the app. Its name changes when any file does,
// which is how devices notice there is a new version.
const files = ['./', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];
const worker = fs.readFileSync(src('sw.js'), 'utf8');
const all = crypto.createHash('sha256').update(worker);
for (const f of files) all.update(fs.readFileSync(path.join(__dirname, f === './' ? 'index.html' : f)));
fs.writeFileSync(path.join(__dirname, 'sw.js'), worker.replace("__BUILD__", all.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(files)));
console.log(`index.html ${version} ${(html.length / 1024).toFixed(0)} KB`);
