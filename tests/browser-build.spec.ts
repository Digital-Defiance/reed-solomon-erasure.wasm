import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import { ReedSolomonErasure } from '../src/browser';
import { CURRENT_WASM_PATH, encodeRandom, eraseAndRecover, makeErasure, MODES, prng, randInt, RS } from './helpers/common';

// Runs in the default node environment and, via `yarn test:browser`, under jsdom.
const adapt = (rs: ReedSolomonErasure): RS => ({
  encode: (s, k, m) => rs.encode(s, k, m),
  reconstruct: (s, k, m, a) => rs.reconstruct(s, k, m, a),
  memory: () => (rs as unknown as { exports: { memory: WebAssembly.Memory } }).exports.memory,
});

function exercise(rs: RS, seed: number): void {
  const rand = prng(seed);
  for (let i = 0; i < 500; i++) {
    const k = randInt(rand, 1, 16);
    const m = randInt(rand, 1, 8);
    const size = randInt(rand, 1, 200);
    const enc = encodeRandom(rs, rand, k, m, size, true);
    expect(eraseAndRecover(rs, enc, k, m, size, makeErasure(rand, k, m, MODES[i % MODES.length])), `round ${i}`).toBe(0);
  }
}

describe(`browser build (src/browser.ts), environment: ${typeof window === 'undefined' ? 'node' : 'jsdom'}`, () => {
  const bytes = () => fs.readFileSync(CURRENT_WASM_PATH);

  it('fromBytes and fromBase64 survive 500 alternating round trips each', () => {
    exercise(adapt(ReedSolomonErasure.fromBytes(bytes())), 11);
    exercise(adapt(ReedSolomonErasure.fromBase64(bytes().toString('base64'))), 12);
  });

  it('fromResponse works with and without the application/wasm MIME type', async () => {
    const ok = new Response(bytes(), { headers: { 'Content-Type': 'application/wasm' } });
    exercise(adapt(await ReedSolomonErasure.fromResponse(ok)), 13);
    exercise(adapt(await ReedSolomonErasure.fromResponse(new Response(bytes()))), 14);
  });

  it('fromUrl uses fetch', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () => new Response(bytes(), { headers: { 'Content-Type': 'application/wasm' } })) as typeof fetch;
    try {
      exercise(adapt(await ReedSolomonErasure.fromUrl('http://example.invalid/x.wasm')), 15);
    } finally {
      globalThis.fetch = original;
    }
  });
});
