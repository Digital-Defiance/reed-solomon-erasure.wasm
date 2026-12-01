import { describe, it, expect } from 'vitest';
import {
  encodeRandom,
  eraseAndRecover,
  makeErasure,
  MODES,
  newCurrent,
  newCurrentFromBytes,
  prng,
  randInt,
  RS,
  scale,
  ErasureMode,
} from './helpers/common';

const SEED = 4242;

function shardSizeFor(rand: () => number, i: number): number {
  switch (i % 8) {
    case 0: return 1; // single byte
    case 1: return 2 * randInt(rand, 0, 100) + 1; // odd
    case 2: return 2 * randInt(rand, 1, 100) + 1; // odd
    case 3: return randInt(rand, 1000, 5000);
    default: return randInt(rand, 1, 300);
  }
}

/** One fuzz case: encode (checked against the oracle), recover, then probe >m erasures. */
function fuzzCase(rs: RS, rand: () => number, i: number, stats: Record<string, number>): void {
  const k = randInt(rand, 1, 32);
  const m = randInt(rand, 1, 32);
  const size = shardSizeFor(rand, i);
  const enc = encodeRandom(rs, rand, k, m, size, true);
  const mode: ErasureMode = MODES[i % MODES.length];
  // 'data'-only needs at least one data shard to drop (k>=1) and m>=1 so it is always valid.
  const erasure = makeErasure(rand, k, m, mode);
  expect(eraseAndRecover(rs, enc, k, m, size, erasure), `${mode} k=${k} m=${m} size=${size}`).toBe(0);
  stats[mode] = (stats[mode] ?? 0) + 1;

  if (i % 5 === 0) {
    // More than m missing: must report TOO_FEW_SHARDS_PRESENT, leave the input alone,
    // and the very next valid call on the same instance must succeed.
    const n = k + m;
    const extra = randInt(rand, 1, Math.min(n - m, 4)); // missing = m + extra <= n
    const idx = Array.from({ length: n }, (_, j) => j);
    for (let j = idx.length - 1; j > 0; j--) {
      const r = Math.floor(rand() * (j + 1));
      [idx[j], idx[r]] = [idx[r], idx[j]];
    }
    const missing = idx.slice(0, m + extra);
    const available = new Array<boolean>(n).fill(true);
    const damaged = enc.shards.slice();
    for (const x of missing) {
      available[x] = false;
      damaged.fill(0, x * size, (x + 1) * size);
    }
    const before = damaged.slice();
    expect(rs.reconstruct(damaged, k, m, available), `over-m k=${k} m=${m} missing=${m + extra}`).toBe(10);
    expect(Buffer.compare(damaged, before), 'input untouched on error').toBe(0);
    expect(eraseAndRecover(rs, enc, k, m, size, makeErasure(rand, k, m, 'exact-m')), 'call after error').toBe(0);
    stats.overM = (stats.overM ?? 0) + 1;
  }
}

describe('property/fuzz: exact recovery', () => {
  const LONG = scale(2000, 20000);
  it(`${LONG} cases on ONE long-lived instance (fromCurrentDirectory)`, async () => {
    const rs = await newCurrent();
    const rand = prng(SEED);
    const stats: Record<string, number> = {};
    const t0 = Date.now();
    for (let i = 0; i < LONG; i++) fuzzCase(rs, rand, i, stats);
    console.log(`[RESULT] fuzz long-lived: ${LONG} cases, seed ${SEED}, ${Date.now() - t0} ms, breakdown ${JSON.stringify(stats)}`);
    expect(stats.data + stats.parity + stats.mixed + stats['exact-m'] + stats.none).toBe(LONG);
  });

  it('boundary geometries (k+m up to 256) stay exact', async () => {
    const rs = await newCurrent();
    const rand = prng(SEED + 1);
    for (const [k, m] of [[200, 56], [255, 1], [1, 255], [128, 128], [250, 6]]) {
      for (let r = 0; r < 3; r++) {
        const size = randInt(rand, 1, 64);
        const enc = encodeRandom(rs, rand, k, m, size, true);
        expect(eraseAndRecover(rs, enc, k, m, size, makeErasure(rand, k, m, 'exact-m')), `k=${k} m=${m}`).toBe(0);
      }
    }
  });

  const FRESH = scale(150, 1500);
  it(`${FRESH} cases each on a FRESH instance (fromBytes)`, () => {
    const rand = prng(SEED + 2);
    const stats: Record<string, number> = {};
    for (let i = 0; i < FRESH; i++) fuzzCase(newCurrentFromBytes(), rand, i, stats);
    console.log(`[RESULT] fuzz fresh-instance: ${FRESH} cases, seed ${SEED + 2}`);
  });
});
