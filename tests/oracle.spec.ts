import { describe, it, expect, beforeAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { referenceParity, gfMul } from './helpers/oracle';
import { fromHex, hex, newCurrent, newCurrentFromBytes, prng, randInt, randomBytes, RS } from './helpers/common';

interface EncodeVector {
  name: string; k: number; m: number; shardSize: number; pattern: boolean;
  dataHex?: string[]; parityHex?: string[];
}
interface RebuildVector {
  name: string; k: number; m: number; shardSize: number;
  dataHex: string[]; parityHex: string[]; missing: number[];
}
// Snapshot of BrightChain's codec vectors (brightchain-lib/.../codec/vectors/codec.vectors.json, sha256 9152cd54...).
const vectors = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures', 'brightchain-codec.vectors.json'), 'utf8'),
) as { encode: EncodeVector[]; rebuild: RebuildVector[] };
const explicit = vectors.encode.filter((v) => !v.pattern && v.dataHex && v.parityHex);

describe('reference oracle', () => {
  it('has a sane GF(2^8) field (0x11D, generator 2)', () => {
    expect(gfMul(2, 128)).toBe(0x1d);
    expect(gfMul(0x57, 0x83)).toBe(gfMul(0x83, 0x57));
    for (let a = 1; a < 256; a++) {
      let found = 0;
      for (let b = 1; b < 256; b++) if (gfMul(a, b) === 1) found++;
      expect(found).toBe(1);
    }
  });

  it(`matches all ${explicit.length} explicit BrightChain encode vectors`, () => {
    for (const v of explicit) {
      const parity = referenceParity(v.dataHex!.map(fromHex), v.m);
      expect(parity.map(hex), v.name).toEqual(v.parityHex);
    }
  });

  it(`matches all ${vectors.rebuild.length} BrightChain rebuild vectors' parity`, () => {
    for (const v of vectors.rebuild) {
      const parity = referenceParity(v.dataHex.map(fromHex), v.m);
      expect(parity.map(hex), v.name).toEqual(v.parityHex);
    }
  });
});

describe.each([
  ['fromCurrentDirectory', () => newCurrent()],
  ['fromBytes', () => Promise.resolve(newCurrentFromBytes())],
])('new .wasm parity vs oracle and BrightChain vectors (%s)', (_label, make) => {
  let rs: RS;
  beforeAll(async () => {
    rs = await make();
  });

  const wasmVectors = explicit.filter((v) => v.m > 0);
  it(`encodes the ${wasmVectors.length} BrightChain vectors with m>0 byte-identically (one instance)`, () => {
    for (const v of wasmVectors) {
      const shards = new Uint8Array(v.shardSize * (v.k + v.m));
      v.dataHex!.forEach((h, i) => shards.set(fromHex(h), i * v.shardSize));
      expect(rs.encode(shards, v.k, v.m), v.name).toBe(0);
      const parity = Array.from({ length: v.m }, (_, i) =>
        hex(shards.subarray((v.k + i) * v.shardSize, (v.k + i + 1) * v.shardSize)),
      );
      expect(parity, v.name).toEqual(v.parityHex);
    }
  });

  it('rebuilds every BrightChain rebuild vector (one instance)', () => {
    for (const v of vectors.rebuild) {
      const n = v.k + v.m;
      const all = new Uint8Array(v.shardSize * n);
      [...v.dataHex, ...v.parityHex].forEach((h, i) => all.set(fromHex(h), i * v.shardSize));
      const broken = all.slice();
      const available = new Array<boolean>(n).fill(true);
      for (const i of v.missing) {
        broken.fill(0, i * v.shardSize, (i + 1) * v.shardSize);
        available[i] = false;
      }
      expect(rs.reconstruct(broken, v.k, v.m, available), v.name).toBe(0);
      expect(hex(broken.subarray(0, v.k * v.shardSize)), v.name).toBe(hex(all.subarray(0, v.k * v.shardSize)));
    }
  });

  it('matches the oracle on 500 random geometries (parity byte-identical)', () => {
    const rand = prng(777);
    for (let i = 0; i < 500; i++) {
      const k = randInt(rand, 1, 32);
      const m = randInt(rand, 1, 32);
      const size = randInt(rand, 1, 200);
      const shards = new Uint8Array(size * (k + m));
      shards.set(randomBytes(rand, size * k));
      expect(rs.encode(shards, k, m)).toBe(0);
      const data = Array.from({ length: k }, (_, j) => shards.subarray(j * size, (j + 1) * size));
      const expected = referenceParity(data, m);
      for (let p = 0; p < m; p++) {
        const got = shards.subarray((k + p) * size, (k + p + 1) * size);
        expect(Buffer.compare(got, expected[p]), `case ${i} k=${k} m=${m} size=${size} parity ${p}`).toBe(0);
      }
    }
  });
});
