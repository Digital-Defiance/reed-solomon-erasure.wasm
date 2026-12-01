import { describe, it, expect } from 'vitest';
import { ReedSolomonErasure as R } from '../src/index';
import { newCurrent, newCurrentFromBytes, newV103, prng, randomBytes, hex } from './helpers/common';

const INCORRECT_SHARD_SIZE = R.RESULT_ERROR_INCORRECT_SHARD_SIZE;

/** Runs a call and reports either its result code or the name of the error it threw. */
function outcome(fn: () => number): string {
  try {
    return `code:${fn()}`;
  } catch (error) {
    return `throw:${(error as Error).constructor.name}`;
  }
}

describe('buffers that are not a whole number of shards (1.0.3 returned OK and skewed parity)', () => {
  it('the review case: 50 bytes, k=4, m=2 is OK on 1.0.3 and INCORRECT_SHARD_SIZE on 1.0.4', async () => {
    const input = randomBytes(prng(50), 50);
    const old = input.slice();
    // 1.0.3 behaviour, kept as the published binary plus a copy of its wrapper: silent success.
    expect(newV103().encode(old, 4, 2)).toBe(R.RESULT_OK);
    for (const rs of [await newCurrent(), newCurrentFromBytes()]) {
      const shards = input.slice();
      expect(rs.encode(shards, 4, 2)).toBe(INCORRECT_SHARD_SIZE);
      expect(hex(shards), 'input must be left untouched on error').toBe(hex(input));
      expect(rs.reconstruct(shards, 4, 2, [true, true, true, true, true, true])).toBe(INCORRECT_SHARD_SIZE);
      expect(hex(shards)).toBe(hex(input));
    }
  });

  it('every non-divisible (k, m, length) returns a code or throws, never OK, and never writes to the caller buffer', async () => {
    const rs = await newCurrent();
    let probed = 0;
    let codes = 0;
    for (let k = 0; k <= 6; k++) {
      for (let m = 0; m <= 4; m++) {
        const n = k + m;
        for (let len = 0; len <= 90; len++) {
          if (n !== 0 && len % n === 0) continue;
          const input = randomBytes(prng(len * 131 + k * 7 + m), len);
          const flags = new Array<boolean>(n).fill(true);
          for (const [name, call] of [
            ['encode', (b: Uint8Array) => rs.encode(b, k, m)],
            ['reconstruct', (b: Uint8Array) => rs.reconstruct(b, k, m, flags)],
          ] as Array<[string, (b: Uint8Array) => number]>) {
            const buffer = input.slice();
            const got = outcome(() => call(buffer));
            expect(got, `${name} k=${k} m=${m} len=${len}`).not.toBe('code:0');
            expect(hex(buffer), `${name} k=${k} m=${m} len=${len} mutated the buffer`).toBe(hex(input));
            if (got.startsWith('code:')) codes++;
            probed++;
          }
        }
      }
    }
    expect(probed).toBeGreaterThan(4000);
    expect(codes).toBeGreaterThan(1000);
    // The instance stays healthy afterwards.
    const ok = new Uint8Array(12);
    expect(rs.encode(ok, 2, 1)).toBe(0);
  });

  it('every divisible input is unchanged versus 1.0.3: same code or error, byte-identical buffers', async () => {
    const current = await newCurrent();
    const old = newV103();
    let compared = 0;
    for (let k = 0; k <= 6; k++) {
      for (let m = 0; m <= 4; m++) {
        const n = k + m;
        if (n === 0) continue;
        for (let size = 0; size <= 12; size++) {
          const len = n * size;
          const input = randomBytes(prng(len * 17 + k * 31 + m), len);
          const a = input.slice();
          const b = input.slice();
          expect(outcome(() => current.encode(a, k, m)), `encode k=${k} m=${m} size=${size}`).toBe(
            outcome(() => old.encode(b, k, m)),
          );
          expect(hex(a), `encode bytes k=${k} m=${m} size=${size}`).toBe(hex(b));
          const flagSets: boolean[][] = [
            new Array<boolean>(n).fill(true),
            Array.from({ length: n }, (_, i) => i !== 0),
            Array.from({ length: n }, (_, i) => i < k),
            new Array<boolean>(n).fill(false),
          ];
          for (const flags of flagSets) {
            const c = a.slice();
            const d = a.slice();
            if (flags.length > 0 && !flags[0] && size > 0) {
              c.fill(0, 0, size);
              d.fill(0, 0, size);
            }
            expect(outcome(() => current.reconstruct(c, k, m, flags))).toBe(outcome(() => old.reconstruct(d, k, m, flags)));
            expect(hex(c), `reconstruct bytes k=${k} m=${m} size=${size}`).toBe(hex(d));
          }
          compared++;
        }
      }
    }
    expect(compared).toBeGreaterThan(300);
  });
});
