import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import { referenceParity } from './helpers/oracle';
import { CURRENT_WASM_PATH, encodeRandom, eraseAndRecover, makeErasure, newCurrent, prng, randInt, randomBytes, RS } from './helpers/common';

const MiB = 1024 * 1024;

function small(rs: RS, rand: () => number, label: string, count = 50): void {
  for (let i = 0; i < count; i++) {
    const k = randInt(rand, 1, 16);
    const m = randInt(rand, 1, 8);
    const size = randInt(rand, 1, 300);
    const enc = encodeRandom(rs, rand, k, m, size, true);
    expect(eraseAndRecover(rs, enc, k, m, size, makeErasure(rand, k, m, 'exact-m')), `${label} #${i}`).toBe(0);
  }
}

/** Column slice of every shard, so the oracle can verify huge shards cheaply (parity is column-wise). */
function checkParityColumns(shards: Uint8Array, k: number, m: number, size: number, from: number, to: number): void {
  const col = (i: number) => shards.subarray(i * size + from, i * size + to);
  const parity = referenceParity(Array.from({ length: k }, (_, i) => col(i)), m);
  for (let p = 0; p < m; p++) expect(Buffer.compare(col(k + p), parity[p]), `parity ${p} cols ${from}-${to}`).toBe(0);
}

describe('memory growth', () => {
  it('tens-of-MB inputs grow memory; small calls before and after stay correct', async () => {
    const rs = await newCurrent();
    const rand = prng(31337);
    small(rs, rand, 'before');
    const startBytes = rs.memory().buffer.byteLength;
    const staleBuffer = rs.memory().buffer;

    const growthLog: string[] = [];
    for (const [k, m, size] of [[8, 4, 5 * MiB], [4, 2, 8 * MiB], [6, 3, 7 * MiB]]) {
      const before = rs.memory().buffer.byteLength;
      const shards = new Uint8Array(size * (k + m));
      shards.set(randomBytes(rand, size * k));
      const original = shards.slice(0, size * k);
      expect(rs.encode(shards, k, m)).toBe(0);
      checkParityColumns(shards, k, m, size, 0, 2048);
      checkParityColumns(shards, k, m, size, size - 2048, size);

      const erasure = makeErasure(rand, k, m, 'exact-m');
      const damaged = shards.slice();
      for (const i of erasure.missing) damaged.fill(0, i * size, (i + 1) * size);
      expect(rs.reconstruct(damaged, k, m, erasure.available)).toBe(0);
      expect(Buffer.compare(damaged.subarray(0, size * k), original), `large k=${k} m=${m}`).toBe(0);
      growthLog.push(`${(k + m) * size / MiB} MiB input: memory ${before / MiB} -> ${rs.memory().buffer.byteLength / MiB} MiB`);
      small(rs, rand, `between-large-${k}`, 20);
    }
    const endBytes = rs.memory().buffer.byteLength;
    expect(endBytes).toBeGreaterThan(startBytes + 40 * MiB);
    // The pre-growth ArrayBuffer was detached by memory.grow; a wrapper using it would have failed above.
    expect(staleBuffer.byteLength).toBe(0);
    small(rs, rand, 'after', 200);
    console.log(`[RESULT] memory growth: start ${startBytes / MiB} MiB, end ${endBytes / MiB} MiB; ${growthLog.join('; ')}`);
  }, 120000);

  it('handles memory grown behind its back (cached view detached between calls)', async () => {
    const rs = await newCurrent();
    const rand = prng(5);
    small(rs, rand, 'warm', 10);
    for (let round = 0; round < 20; round++) {
      rs.memory().grow(1 + (round % 3));
      small(rs, rand, `after external grow ${round}`, 5);
    }
  });

  it('memory growing between the two allocations and inside the wasm call does not corrupt reconstruct/encode', async () => {
    const { ReedSolomonErasure } = await import('../src/index');
    const base = ReedSolomonErasure.fromBytes(fs.readFileSync(CURRENT_WASM_PATH));
    const real = (base as unknown as { exports: Record<string, (...a: number[]) => number> & { memory: WebAssembly.Memory } }).exports;
    let growAfterAlloc = 0;
    let growInsideCall = 0;
    let allocs = 0;
    let grows = 0;
    const proxy = new Proxy({ ...real } as typeof real, {
      get(target, name: string) {
        if (name === 'rs_alloc') {
          return (len: number) => {
            const ptr = target.rs_alloc(len);
            allocs++;
            if (growAfterAlloc > 0) { target.memory.grow(growAfterAlloc); grows++; }
            return ptr;
          };
        }
        if (name === 'reconstruct' || name === 'encode') {
          return (...args: number[]) => {
            if (growInsideCall > 0) { target.memory.grow(growInsideCall); grows++; }
            return (target[name] as (...a: number[]) => number)(...args);
          };
        }
        return target[name];
      },
    });
    const rs = Object.create(ReedSolomonErasure.prototype) as import("../src/index").ReedSolomonErasure;
    Object.assign(rs, { exports: proxy, memoryCache: null });
    const subject: RS = {
      encode: (s, k, m) => rs.encode(s, k, m),
      reconstruct: (s, k, m, a) => rs.reconstruct(s, k, m, a),
      memory: () => real.memory,
    };
    const rand = prng(6);
    for (let i = 0; i < 60; i++) {
      growAfterAlloc = i % 3 === 0 ? 1 + (i % 4) : 0; // grows right after each allocation
      growInsideCall = i % 3 === 1 ? 1 + (i % 5) : 0; // grows right before the wasm call runs
      const k = randInt(rand, 1, 12);
      const m = randInt(rand, 1, 6);
      const size = randInt(rand, 1, 3000);
      const enc = encodeRandom(subject, rand, k, m, size, true);
      expect(eraseAndRecover(subject, enc, k, m, size, makeErasure(rand, k, m, 'exact-m')), `iteration ${i}`).toBe(0);
    }
    expect(grows).toBeGreaterThan(60);
    expect(allocs).toBeGreaterThan(100);
  });
});
