import { describe, it, expect } from 'vitest';
import {
  encodeRandom,
  eraseAndRecover,
  makeErasure,
  newSubject,
  prng,
  randInt,
  MODES,
} from './helpers/common';

/**
 * Regression for the 1.0.2 defect: after one successful reconstruct the next
 * reconstruct on the same instance returned RESULT_ERROR_TOO_FEW_SHARDS_PRESENT
 * and later calls trapped inside the allocator. Run against the 1.0.2 binary
 * with `RSE_BACKEND=legacy yarn vitest run tests/repeated-calls.spec.ts`.
 */
describe('repeated calls on one instance', () => {
  it('survives 1,200 alternating encode/reconstruct calls across geometries', async () => {
    const rs = await newSubject();
    const rand = prng(12345);
    const geometries: Array<[number, number]> = [[4, 2], [10, 4], [3, 3], [17, 3], [1, 1], [8, 8]];
    let reconstructs = 0;
    for (let i = 0; i < 1200; i++) {
      const [k, m] = geometries[i % geometries.length];
      const shardSize = randInt(rand, 1, 512);
      const enc = encodeRandom(rs, rand, k, m, shardSize);
      const erasure = makeErasure(rand, k, m, MODES[i % MODES.length]);
      expect(eraseAndRecover(rs, enc, k, m, shardSize, erasure), `call #${i} k=${k} m=${m}`).toBe(0);
      reconstructs++;
    }
    expect(reconstructs).toBe(1200);
  });

  it('keeps working after WASM memory grows mid-sequence', async () => {
    const rs = await newSubject();
    const rand = prng(999);
    const check = (k: number, m: number, size: number) => {
      const enc = encodeRandom(rs, rand, k, m, size);
      expect(eraseAndRecover(rs, enc, k, m, size, makeErasure(rand, k, m, 'exact-m'))).toBe(0);
    };
    for (let i = 0; i < 20; i++) check(4, 2, 64);
    const before = rs.memory().buffer.byteLength;
    for (let i = 0; i < 3; i++) check(6, 3, 2 * 1024 * 1024);
    expect(rs.memory().buffer.byteLength).toBeGreaterThan(before);
    for (let i = 0; i < 300; i++) check(4, 2, 1 + (i % 200));
  });
});
