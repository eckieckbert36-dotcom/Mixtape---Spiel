import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));

test('Katalogwerkzeug: einspielen, archivieren, zurücksetzen, Ungültiges ablehnen', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mixkat-')), live = path.join(tmp, 'public/katalog/katalog.json');
  fs.mkdirSync(path.dirname(live), { recursive: true });
  fs.copyFileSync(path.join(root, 'beispiele/Startkatalog.json'), live);
  const run = (...a) => spawnSync('node', [path.join(root, 'tools/katalog.mjs'), ...a], { env: { ...process.env, MIXTAPE_ROOT: tmp }, encoding: 'utf8' });
  const now = () => JSON.parse(fs.readFileSync(live, 'utf8'));
  const next = now(); next.songs[0].year = 1999; next.version = 2;
  const f = path.join(tmp, 'neu.json'); fs.writeFileSync(f, JSON.stringify(next));
  assert.equal(run('einspielen', f).status, 0); assert.equal(now().version, 2); assert.equal(now().songs.find((s) => s.year === 1999)?.artist, 'Avicii');
  assert.equal(run('zurueck', '1').status, 0); assert.equal(now().version, 3); assert.ok(!now().songs.some((s) => s.year === 1999));
  fs.writeFileSync(f, '{"format":"x"}'); assert.equal(run('einspielen', f).status, 1); assert.equal(now().version, 3);
  assert.equal(run('zurueck', '77').status, 1);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('ausgelieferte Seiten enthalten keine Schlüssel, Fremdskripte oder Titel', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(path.join(root, 'public')).filter((x) => /\.(js|html|css|json|webmanifest)$/.test(x))) {
    const s = fs.readFileSync(f, 'utf8');
    assert.ok(!/AIza[0-9A-Za-z_-]{20}|gh[pousr]_[0-9A-Za-z]{20}|BEGIN [A-Z ]*PRIVATE KEY/.test(s), f);
    assert.ok(!/<script[^>]+src="https?:/.test(s), f);
    assert.ok(!/innerHTML|insertAdjacentHTML|document\.write|eval\(/.test(s), f);
    if (!f.includes('katalog.json')) assert.ok(!/Avicii|Augenbling|Sportfreunde/.test(s), f);
  }
});
