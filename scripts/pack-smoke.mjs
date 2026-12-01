// Packs the package (npm pack, never publishes), installs the .tgz into a temp dir outside
// this repo, and smoke-tests the installed copy through its public entry points.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const work = mkdtempSync(join(tmpdir(), 'rse-pack-'));
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

try {
  const packed = JSON.parse(sh('npm', ['pack', '--json', '--pack-destination', work], repo))[0];
  const files = packed.files.map((f) => f.path);
  console.log(`packed ${packed.filename}: ${files.length} files, ${packed.size} bytes (unpacked ${packed.unpackedSize})`);
  const unexpected = files.filter((f) => !/^(dist\/|browser\/|package\.json$|README\.md$|readme\.md$|license\.txt$|LICENSE)/i.test(f));
  if (unexpected.length) throw new Error(`unexpected files in tarball: ${unexpected.join(', ')}`);
  if (files.some((f) => /1\.0\.2|fixtures|tests\//.test(f))) throw new Error('test fixtures leaked into the tarball');

  const app = join(work, 'app');
  sh('mkdir', ['-p', app], work);
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'smoke', version: '1.0.0', private: true }));
  sh('npm', ['install', '--offline', '--no-audit', '--no-fund', join(work, packed.filename)], app);

  const smoke = `
    const assert = require('node:assert');
    const fs = require('node:fs');
    const name = '@digitaldefiance/reed-solomon-erasure.wasm';
    const roundTrips = async (R, make, label) => {
      const rs = await make(R);
      let n = 0;
      for (let i = 0; i < 500; i++) {
        const k = 1 + (i % 12), m = 1 + (i % 5), size = 1 + ((i * 37) % 200);
        const shards = new Uint8Array(size * (k + m));
        for (let j = 0; j < size * k; j++) shards[j] = (j * 131 + i * 17 + 7) & 255;
        const orig = shards.slice(0, size * k);
        assert.strictEqual(rs.encode(shards, k, m), 0);
        const flags = new Array(k + m).fill(true);
        for (let x = 0; x < m; x++) { const idx = (i + x * 3) % (k + m); if (flags[idx]) { flags[idx] = false; shards.fill(0, idx * size, (idx + 1) * size); } }
        assert.strictEqual(rs.reconstruct(shards, k, m, flags), 0, label + ' reconstruct #' + i);
        assert.ok(Buffer.from(shards.subarray(0, size * k)).equals(Buffer.from(orig)), label + ' bytes #' + i);
        n++;
      }
      console.log(label + ': ' + n + ' round trips ok');
    };
    (async () => {
      const cjs = require(name);
      await roundTrips(cjs.ReedSolomonErasure, (R) => R.fromCurrentDirectory(), 'cjs fromCurrentDirectory');
      await roundTrips(cjs.ReedSolomonErasure, (R) => R.fromCurrentDirectorySync(), 'cjs fromCurrentDirectorySync');
      const wasmPath = require.resolve(name + '/wasm');
      await roundTrips(cjs.ReedSolomonErasure, (R) => R.fromBytes(fs.readFileSync(wasmPath)), 'cjs fromBytes(./wasm)');
      const esm = await import(name);
      await roundTrips(esm.ReedSolomonErasure, (R) => R.fromBytes(fs.readFileSync(wasmPath)), 'esm fromBytes(./wasm)');
      await roundTrips(esm.ReedSolomonErasure, (R) => R.fromBase64(fs.readFileSync(wasmPath).toString('base64')), 'esm fromBase64');
      const browserCjs = require(name + '/browser');
      await roundTrips(browserCjs.ReedSolomonErasure, (R) => R.fromBytes(fs.readFileSync(wasmPath)), './browser (cjs) fromBytes');
      const browserEsm = await import(name + '/browser');
      await roundTrips(browserEsm.ReedSolomonErasure, (R) => R.fromBytes(fs.readFileSync(wasmPath)), './browser (esm) fromBytes');
      assert.strictEqual(cjs.ReedSolomonErasure.getResultMessage(10), 'Too few shards present for reconstruction');
      assert.strictEqual(JSON.parse(fs.readFileSync(require('node:path').join(process.cwd(), 'node_modules', name, 'package.json'), 'utf8')).version, process.argv[2]);
    })().catch((e) => { console.error(e); process.exit(1); });
  `;
  const version = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version;
  writeFileSync(join(app, 'smoke.cjs'), smoke);
  console.log(execFileSync('node', ['smoke.cjs', version], { cwd: app, encoding: 'utf8' }).trim());

  const installedWasm = readFileSync(join(app, 'node_modules/@digitaldefiance/reed-solomon-erasure.wasm/dist/reed_solomon_erasure_bg.wasm'));
  const srcWasm = readFileSync(join(repo, 'src/reed_solomon_erasure_bg.wasm'));
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  if (sha(installedWasm) !== sha(srcWasm)) throw new Error('installed wasm differs from src wasm');
  console.log(`installed wasm sha256 ${sha(installedWasm)} (matches src); pack smoke OK for version ${version}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
