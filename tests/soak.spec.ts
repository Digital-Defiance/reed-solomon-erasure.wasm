import { describe, it, expect } from 'vitest';
import { encodeRandom, eraseAndRecover, makeErasure, MODES, newCurrent, prng, randInt, scale } from './helpers/common';

describe('soak', () => {
  const N = scale(3000, 100000);
  it(`${N} encode+reconstruct iterations on ONE instance, byte-exact (oracle parity + recovery) every call`, async () => {
    const rs = await newCurrent();
    const rand = prng(8675309);
    const start = Date.now();
    let peakRss = 0;
    let peakHeap = 0;
    let wasmWarm = 0;
    let encodes = 0;
    let reconstructs = 0;
    for (let i = 0; i < N; i++) {
      const k = randInt(rand, 1, 12);
      const m = randInt(rand, 1, 6);
      const size = randInt(rand, 1, 128);
      const enc = encodeRandom(rs, rand, k, m, size, true); // parity checked against the oracle
      encodes++;
      expect(eraseAndRecover(rs, enc, k, m, size, makeErasure(rand, k, m, MODES[i % MODES.length])), `iteration ${i}`).toBe(0);
      reconstructs++;
      if (i === 200) wasmWarm = rs.memory().buffer.byteLength; // after warm-up
      if (i % 1000 === 0) {
        const mu = process.memoryUsage();
        peakRss = Math.max(peakRss, mu.rss);
        peakHeap = Math.max(peakHeap, mu.heapUsed);
      }
    }
    const ms = Date.now() - start;
    const wasmEnd = rs.memory().buffer.byteLength;
    console.log(
      `[RESULT] soak: ${N} iterations = ${encodes} encodes + ${reconstructs} reconstructs on one instance, seed 8675309, ` +
        `${ms} ms (${((encodes + reconstructs) / (ms / 1000)).toFixed(0)} calls/s), peak RSS ${(peakRss / 1048576).toFixed(0)} MiB, ` +
        `peak JS heap ${(peakHeap / 1048576).toFixed(0)} MiB, wasm memory after warm-up ${wasmWarm} -> end ${wasmEnd} bytes`,
    );
    expect(wasmEnd).toBe(wasmWarm);
  }, 1800000);
});
