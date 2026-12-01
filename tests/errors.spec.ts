import { describe, it, expect } from 'vitest';
import { ReedSolomonErasure as R } from '../src/index';
import {
  encodeRandom,
  eraseAndRecover,
  makeErasure,
  newCurrent,
  prng,
  randInt,
  RS,
  scale,
} from './helpers/common';

/** A valid round trip on the same instance proves the instance is still healthy. */
function healthy(rs: RS, rand: () => number): void {
  const enc = encodeRandom(rs, rand, 4, 2, 32, true);
  expect(eraseAndRecover(rs, enc, 4, 2, 32, makeErasure(rand, 4, 2, 'exact-m'))).toBe(0);
}

describe('error paths', () => {
  it('RESULT_ERROR_TOO_FEW_SHARDS_PRESENT (10) is returned, then the instance still works', async () => {
    const rs = await newCurrent();
    const rand = prng(1);
    const shards = new Uint8Array(6 * 8);
    expect(rs.reconstruct(shards, 4, 2, [false, false, false, true, true, true])).toBe(R.RESULT_ERROR_TOO_FEW_SHARDS_PRESENT);
    healthy(rs, rand);
  });

  it('RESULT_ERROR_INVALID_SHARD_FLAGS (12) for a flags array whose length is not k+m, then recovery', async () => {
    const rs = await newCurrent();
    const rand = prng(2);
    const shards = new Uint8Array(6 * 8);
    for (const flags of [[true, true, true, true, true], [true, true, true, true, true, true, true], []]) {
      expect(rs.reconstruct(shards, 4, 2, flags)).toBe(R.RESULT_ERROR_INVALID_SHARD_FLAGS);
      healthy(rs, rand);
    }
  });

  it('RESULT_ERROR_INCORRECT_SHARD_SIZE (9) when the buffer is not a whole number of shards, then recovery', async () => {
    const rs = await newCurrent();
    const rand = prng(7);
    // 1.0.3 answered 2 (too many shards) for 3 bytes with k=1 m=1 and OK for 50 bytes with k=4 m=2.
    expect(rs.encode(new Uint8Array(3), 1, 1)).toBe(R.RESULT_ERROR_INCORRECT_SHARD_SIZE);
    expect(rs.reconstruct(new Uint8Array(3), 1, 1, [true, false])).toBe(R.RESULT_ERROR_INCORRECT_SHARD_SIZE);
    expect(rs.encode(new Uint8Array(50), 4, 2)).toBe(R.RESULT_ERROR_INCORRECT_SHARD_SIZE);
    healthy(rs, rand);
  });
  it('configuration errors throw a RangeError that names the cause', async () => {
    const rs = await newCurrent();
    expect(() => rs.encode(new Uint8Array(16), 0, 2)).toThrow(RangeError);
    expect(() => rs.encode(new Uint8Array(16), 0, 2)).toThrow(/Too few data shards/);
    expect(() => rs.encode(new Uint8Array(32), 4, 0)).toThrow(/Too few parity shards/);
    expect(() => rs.encode(new Uint8Array(257), 200, 57)).toThrow(/Too many shards/);
    expect(() => rs.encode(new Uint8Array(5), 4, 2)).toThrow(/Empty shard/);
  });

  // Invalid geometry (bad shard counts, or a buffer too small for them) makes the wrapper throw.
  // In 1.0.2 this was a wasm trap, and ~450 traps exhausted the shadow stack. The instance must
  // stay usable however often this happens.
  const trapping: Array<[string, (rs: RS) => unknown]> = [
    ['k=0 (TooFewDataShards)', (rs) => rs.encode(new Uint8Array(16), 0, 2)],
    ['m=0 (TooFewParityShards)', (rs) => rs.encode(new Uint8Array(32), 4, 0)],
    ['k+m=257 (TooManyShards)', (rs) => rs.encode(new Uint8Array(257), 200, 57)],
    ['empty buffer (zero shard size)', (rs) => rs.encode(new Uint8Array(0), 4, 2)],
    ['buffer shorter than k+m', (rs) => rs.encode(new Uint8Array(5), 4, 2)],
    ['reconstruct k=0', (rs) => rs.reconstruct(new Uint8Array(48), 0, 2, new Array(6).fill(true))],
    ['reconstruct m=0', (rs) => rs.reconstruct(new Uint8Array(32), 4, 0, new Array(4).fill(true))],
    ['reconstruct empty buffer', (rs) => rs.reconstruct(new Uint8Array(0), 4, 2, new Array(6).fill(true))],
    ['negative k', (rs) => rs.encode(new Uint8Array(48), -1, 2)],
  ];
  it.each(trapping)('invalid configuration throws (%s) and the instance recovers', async (_name, fn) => {
    const rs = await newCurrent();
    const rand = prng(3);
    healthy(rs, rand);
    expect(() => fn(rs)).toThrow();
    healthy(rs, rand);
    expect(() => fn(rs)).toThrow();
    healthy(rs, rand);
  });

  it('getResultMessage describes every code 0..13', () => {
    for (let c = 0; c <= 13; c++) expect(R.getResultMessage(c)).not.toMatch(/^Unknown/);
  });

  it('memory.buffer.byteLength stays bounded across 10,000+ error and success calls', async () => {
    const rs = await newCurrent();
    const rand = prng(4);
    const total = scale(10000, 30000);
    const samples: number[] = [];
    const bad = new Uint8Array(6 * 8);
    for (let i = 0; i < total; i++) {
      switch (i % 5) {
        case 0: // error code 10
          rs.reconstruct(bad, 4, 2, [false, false, false, true, true, true]);
          break;
        case 1: // error code 12
          rs.reconstruct(bad, 4, 2, [true]);
          break;
        case 2: // invalid configuration (throws)
          try { rs.encode(new Uint8Array(16), 0, 2); } catch { /* expected: RangeError */ }
          break;
        default: {
          const enc = encodeRandom(rs, rand, 4, 2, randInt(rand, 1, 200));
          expect(eraseAndRecover(rs, enc, 4, 2, enc.original.length / 4, makeErasure(rand, 4, 2, 'mixed'))).toBe(0);
        }
      }
      if (i === 500) samples.push(rs.memory().buffer.byteLength); // after warm-up
      if (i % 1000 === 999) samples.push(rs.memory().buffer.byteLength);
    }
    const warm = samples[0];
    const final = rs.memory().buffer.byteLength;
    console.log(`[RESULT] memory bound: ${total} error/success calls, memory.buffer ${warm} -> ${final} bytes (${(final / 65536) | 0} pages)`);
    expect(Math.max(...samples)).toBe(warm);
    expect(final).toBe(warm);
  });
});
