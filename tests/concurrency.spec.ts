import { describe, it, expect } from 'vitest';
import { encodeRandom, eraseAndRecover, makeErasure, newCurrent, newCurrentFromBytes, prng, randInt, RS } from './helpers/common';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

async function worker(rs: RS, seed: number, rounds: number): Promise<number> {
  const rand = prng(seed);
  let ok = 0;
  for (let i = 0; i < rounds; i++) {
    const k = randInt(rand, 1, 20);
    const m = randInt(rand, 1, 10);
    const size = randInt(rand, 1, 400);
    const enc = encodeRandom(rs, rand, k, m, size, true);
    await tick(); // yield so other workers interleave between encode and reconstruct
    expect(eraseAndRecover(rs, enc, k, m, size, makeErasure(rand, k, m, 'exact-m'))).toBe(0);
    await tick();
    ok++;
  }
  return ok;
}

describe('concurrency', () => {
  it('200 concurrent async workers, each on its own instance', async () => {
    const instances = await Promise.all(Array.from({ length: 200 }, (_, i) => (i % 2 ? newCurrent() : Promise.resolve(newCurrentFromBytes()))));
    const done = await Promise.all(instances.map((rs, i) => worker(rs, 1000 + i, 25)));
    expect(done.reduce((a, b) => a + b, 0)).toBe(200 * 25);
  });

  it('100 interleaved async workers sharing ONE instance', async () => {
    const shared = await newCurrent();
    const done = await Promise.all(Array.from({ length: 100 }, (_, i) => worker(shared, 5000 + i, 40)));
    expect(done.reduce((a, b) => a + b, 0)).toBe(100 * 40);
  });

  it.skipIf(typeof window !== 'undefined')('shared singleton from getInstance() under concurrent first use', async () => {
    const { ReedSolomonErasure } = await import('../src/index');
    ReedSolomonErasure.clearInstance();
    const all = await Promise.all(Array.from({ length: 20 }, () => ReedSolomonErasure.getInstance()));
    expect(new Set(all).size).toBe(1);
    const rand = prng(9);
    for (let i = 0; i < 100; i++) {
      const enc = encodeRandom(all[0] as unknown as RS, rand, 4, 2, 50);
      expect(eraseAndRecover(all[0] as unknown as RS, enc, 4, 2, 50, makeErasure(rand, 4, 2, 'mixed'))).toBe(0);
    }
  });
});
