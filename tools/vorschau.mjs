// Baut eine einzelne HTML-Datei zum Ausprobieren der Oberfläche ohne Webserver.
// Sie spielt Testtöne statt Musik. Kamera und YouTube brauchen die HTTPS-Fassung.
// Braucht esbuild (npm install --no-save esbuild). Für den normalen Betrieb nicht nötig.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let esbuild;
try { esbuild = await import('esbuild'); } catch { esbuild = createRequire(`${process.env.ESBUILD_ORT ?? root}/x.js`)('esbuild'); }
const pub = (f) => path.join(root, 'public', f);
const read = (f) => fs.readFileSync(pub(f), 'utf8');
const catalog = JSON.parse(read('katalog/katalog.json'));

const replace = {
  name: 'vorschau',
  setup(b) {
    b.onLoad({ filter: /store\/katalog\.js$/ }, () => ({ contents: `
      const rec = { catalog: ${JSON.stringify(catalog)}, hash: 'vorschau', checkedAt: new Date().toISOString() };
      export const fetchPublished = async () => rec; export const readStored = async () => rec; export const store = async () => {};
      export const history = async () => [rec]; export const readDraft = async () => null; export const same = () => true;` }));
    b.onLoad({ filter: /version\.js$/ }, () => ({ contents: "export const BUILD = 'dev';" }));
    b.onLoad({ filter: /spiel\.js$/ }, (a) => ({ contents: fs.readFileSync(a.path, 'utf8').replace(/new URL\('\.\.\/\.\.\/icons\/icon-512\.png', import\.meta\.url\)\.href/, 'undefined') }));
  },
};
const bundle = async (entry) => (await esbuild.build({ entryPoints: [pub(entry)], bundle: true, format: 'esm', minify: true, write: false, plugins: [replace], define: { 'import.meta.url': '"https://vorschau.invalid/js/scan/decoder.js"' } })).outputFiles[0].text;
const worker = await bundle('js/scan/decoder-worker.js');
const app = await bundle('js/ui/spiel.js');
const css = `${read('css/basis.css')}\n${read('css/spiel.css')}`.replace(/url\(\.\.\/fonts\/([\w-]+\.woff)\)/g, (_, f) => `url(data:font/woff;base64,${fs.readFileSync(pub(`fonts/${f}`)).toString('base64')})`);
const safe = (s) => s.replaceAll('</script', '<\\/script');
const html = read('index.html')
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n/, '').replace(/<link rel="(manifest|icon|apple-touch-icon|stylesheet)"[^>]*>\n/g, '')
  .replace('</head>', () => `<style>${css}\n.vorschau{position:fixed;inset:0 0 auto;z-index:9;padding:4px 10px;background:#9bcdff;color:#1c1310;font-size:13px;font-weight:600;text-align:center}#app{padding-top:28px}</style>\n</head>`)
  .replace('<main id="app">', '<p class="vorschau">Vorschau mit Testtönen, ohne YouTube</p>\n<main id="app">')
  .replace(/<a class="knopf still" href="verwaltung\.html">.*?<\/a>/, '')
  .replace(/<script type="module" src="js\/ui\/spiel\.js"><\/script>/, () => `<script>
globalThis.MIXTAPE_WORKER = () => new Worker(URL.createObjectURL(new Blob([${safe(JSON.stringify(worker))}], { type: 'text/javascript' })), { type: 'module' });
try { localStorage.getItem('mixtape.einstellungen') || localStorage.setItem('mixtape.einstellungen', JSON.stringify({ testTone: true, limit: 15 })); } catch { /* ohne Speicher startet die Einrichtung jedes Mal neu */ }
</script>
<script type="module">${safe(app)}</script>`);
const out = path.resolve(process.argv[2] ?? path.join(root, 'beispiele/Mixtape-Vorschau.html'));
fs.writeFileSync(out, html);
console.log(`${out}: ${(html.length / 1024).toFixed(0)} KB`);
