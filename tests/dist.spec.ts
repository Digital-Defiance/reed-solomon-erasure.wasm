import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
import { encodeRandom, eraseAndRecover, makeErasure, MODES, prng, randInt, RS } from './helpers/common';

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');
const isBuilt = () =>
  ['index.js', 'index.mjs', 'browser.js', 'browser.mjs', 'reed_solomon_erasure_bg.wasm'].every((f) => fs.existsSync(path.join(dist, f)));
// In CI a missing dist/ is a failure, never a skip. Locally the suite builds it first.
// RSE_REQUIRE_DIST=1 forces the CI behaviour anywhere.
const requireDist = Boolean(process.env.CI) || process.env.RSE_REQUIRE_DIST === '1';
if (!isBuilt() && !requireDist) {
  execSync('yarn build', { cwd: root, stdio: 'inherit' });
}
const req = createRequire(__filename);
// The Node entry (index.*) loads its wasm from disk and is not meant for jsdom, where `window` flips it into fetch mode.
const nodeOnly = typeof window === 'undefined';

interface PackageClass {
  encode(s: Uint8Array, k: number, m: number): number;
  reconstruct(s: Uint8Array, k: number, m: number, a: boolean[]): number;
  exports: { memory: WebAssembly.Memory };
}
/** Adapts a built package class to the test helpers' RS shape. */
function adapt(rs: PackageClass): RS {
  return {
    encode: (s, k, m) => rs.encode(s, k, m),
    reconstruct: (s, k, m, a) => rs.reconstruct(s, k, m, a),
    memory: () => rs.exports.memory,
  };
}

function exercise(rs: RS, seed: number, rounds = 400): void {
  const rand = prng(seed);
  for (let i = 0; i < rounds; i++) {
    const k = randInt(rand, 1, 16);
    const m = randInt(rand, 1, 8);
    const size = randInt(rand, 1, 200);
    const enc = encodeRandom(rs, rand, k, m, size, true);
    expect(eraseAndRecover(rs, enc, k, m, size, makeErasure(rand, k, m, MODES[i % MODES.length])), `round ${i}`).toBe(0);
  }
}

it('dist/ exists (run `yarn build` first; CI and RSE_REQUIRE_DIST=1 never build or skip)', () => {
  expect(isBuilt(), 'dist/ is missing or incomplete').toBe(true);
});
const wasmBytes = () => fs.readFileSync(path.join(dist, 'reed_solomon_erasure_bg.wasm'));

describe('built dist outputs', () => {
  it('dist wasm is byte-identical to src wasm and to browser/ copy', () => {
    const src = fs.readFileSync(path.join(root, 'src', 'reed_solomon_erasure_bg.wasm'));
    expect(Buffer.compare(wasmBytes(), src)).toBe(0);
    expect(Buffer.compare(fs.readFileSync(path.join(root, 'browser', 'reed_solomon_erasure_bg.wasm')), src)).toBe(0);
  });

  it.skipIf(!nodeOnly)('CJS dist/index.js: fromCurrentDirectory, fromCurrentDirectorySync, fromBytes, fromBase64', async () => {
    const { ReedSolomonErasure: R } = req(path.join(dist, 'index.js'));
    exercise(adapt(await R.fromCurrentDirectory()), 101);
    exercise(adapt(R.fromCurrentDirectorySync()), 102);
    exercise(adapt(R.fromBytes(wasmBytes())), 103);
    exercise(adapt(R.fromBase64(wasmBytes().toString('base64'))), 104);
    expect(R.getResultMessage(10)).toMatch(/Too few shards present/);
  });

  it.skipIf(!nodeOnly)('ESM dist/index.mjs: fromBytes, fromBase64, getInstance(path)', async () => {
    const { ReedSolomonErasure: R } = await import(/* @vite-ignore */ pathToFileURL(path.join(dist, 'index.mjs')).href);
    exercise(adapt(R.fromBytes(wasmBytes())), 201);
    exercise(adapt(R.fromBase64(wasmBytes().toString('base64'))), 202);
    R.clearInstance();
    exercise(adapt(await R.getInstance(path.join(dist, 'reed_solomon_erasure_bg.wasm'))), 203);
    R.clearInstance();
  });

  it('browser builds (CJS dist/browser.js, ESM dist/browser.mjs, browser/browser.js): fromBytes, fromBase64', async () => {
    const cjs = req(path.join(dist, 'browser.js')).ReedSolomonErasure;
    const esm = (await import(/* @vite-ignore */ pathToFileURL(path.join(dist, 'browser.mjs')).href)).ReedSolomonErasure;
    for (const [i, R] of [cjs, esm].entries()) {
      exercise(adapt(R.fromBytes(wasmBytes())), 301 + i);
      exercise(adapt(R.fromBase64(wasmBytes().toString('base64'))), 311 + i);
    }
    const browserDirSource = fs.readFileSync(path.join(root, 'browser', 'browser.js'), 'utf8');
    expect(browserDirSource).not.toMatch(/require\(['"]fs['"]\)/);
  });

  it('browser build instantiates through fetch (fromResponse / instantiateStreaming path)', async () => {
    const esm = (await import(/* @vite-ignore */ pathToFileURL(path.join(dist, 'browser.mjs')).href)).ReedSolomonErasure;
    const response = () => new Response(wasmBytes(), { headers: { 'Content-Type': 'application/wasm' } });
    exercise(adapt(await esm.fromResponse(response())), 321);
    // Without the application/wasm MIME type streaming is rejected and the ArrayBuffer fallback runs.
    exercise(adapt(await esm.fromResponse(new Response(wasmBytes()))), 322);
    const cjs = req(path.join(dist, 'index.js')).ReedSolomonErasure;
    exercise(adapt(await cjs.fromResponse(response())), 323);
  });
});
