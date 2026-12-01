import { describe, it, expect } from 'vitest';
import { newCurrent, newLegacy, prng, randInt, randomBytes, scale, makeErasure, MODES, hex } from './helpers/common';

/**
 * Parity is persisted data: 1.0.3 must emit exactly the bytes 1.0.2 did.
 * Every case runs on a FRESH 1.0.2 instance (its first call is unaffected by the bug)
 * and a FRESH current instance, and also on one long-lived current instance.
 */
describe('output compatibility with 1.0.2', () => {
  const CASES = scale(250, 1000);
  it(`parity and recovery are byte-identical on ${CASES} seeded cases`, async () => {
    const rand = prng(20240207);
    const longLived = await newCurrent();
    let compared = 0;
    for (let i = 0; i < CASES; i++) {
      const k = randInt(rand, 1, 32);
      const m = randInt(rand, 1, 32);
      const size = i % 10 === 0 ? randInt(rand, 1000, 70000) : randInt(rand, 1, 300);
      const input = new Uint8Array(size * (k + m));
      input.set(randomBytes(rand, size * k));

      const oldShards = input.slice();
      const newShards = input.slice();
      const longShards = input.slice();
      expect(newLegacy().encode(oldShards, k, m)).toBe(0);
      expect((await newCurrent()).encode(newShards, k, m)).toBe(0);
      expect(longLived.encode(longShards, k, m)).toBe(0);
      expect(hex(newShards), `case ${i} k=${k} m=${m} size=${size}`).toBe(hex(oldShards));
      expect(hex(longShards), `case ${i} long-lived`).toBe(hex(oldShards));

      // Reconstruction output, again on fresh 1.0.2 vs fresh and long-lived current.
      const er = makeErasure(rand, k, m, MODES[i % MODES.length]);
      const damaged = oldShards.slice();
      for (const idx of er.missing) damaged.fill(0, idx * size, (idx + 1) * size);
      const a = damaged.slice();
      const b = damaged.slice();
      const c = damaged.slice();
      expect(newLegacy().reconstruct(a, k, m, er.available)).toBe(0);
      expect((await newCurrent()).reconstruct(b, k, m, er.available)).toBe(0);
      expect(longLived.reconstruct(c, k, m, er.available)).toBe(0);
      expect(hex(b.subarray(0, size * k)), `reconstruct case ${i}`).toBe(hex(a.subarray(0, size * k)));
      expect(hex(c.subarray(0, size * k)), `reconstruct case ${i} long-lived`).toBe(hex(a.subarray(0, size * k)));
      expect(hex(a.subarray(0, size * k))).toBe(hex(oldShards.subarray(0, size * k)));
      compared++;
    }
    expect(compared).toBe(CASES);
    console.log(`[RESULT] compat: ${compared} cases, parity+recovery byte-identical to fresh 1.0.2 (seed 20240207)`);
  });
});
