import * as fs from 'fs';
import * as path from 'path';
import { ReedSolomonErasure } from '../../src/index';
import { referenceParity } from './oracle';

/** Opt-in long runs: `yarn test:stress` sets RSE_STRESS=1. Default runs stay fast. */
export const STRESS = process.env.RSE_STRESS === '1';
export const scale = (fast: number, full: number): number => (STRESS ? full : fast);

export const OLD_WASM_PATH = path.join(__dirname, '..', 'fixtures', 'reed_solomon_erasure_bg.1.0.2.wasm');
export const V103_WASM_PATH = path.join(__dirname, '..', 'fixtures', 'reed_solomon_erasure_bg.1.0.3.wasm');
export const CURRENT_WASM_PATH = path.join(__dirname, '..', '..', 'src', 'reed_solomon_erasure_bg.wasm');

export interface RS {
  encode(shards: Uint8Array, k: number, m: number): number;
  reconstruct(shards: Uint8Array, k: number, m: number, available: boolean[]): number;
  memory(): WebAssembly.Memory;
}

/** Seeded PRNG (mulberry32) so every failure is reproducible from its seed. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const randInt = (rand: () => number, lo: number, hi: number): number =>
  lo + Math.floor(rand() * (hi - lo + 1));

export function randomBytes(rand: () => number, n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (rand() * 256) | 0;
  return out;
}

function wrap(rs: ReedSolomonErasure): RS {
  return {
    encode: (s, k, m) => rs.encode(s, k, m),
    reconstruct: (s, k, m, a) => rs.reconstruct(s, k, m, a),
    memory: () => (rs as unknown as { exports: { memory: WebAssembly.Memory } }).exports.memory,
  };
}

/** A fresh instance of the current package build, loaded via fromCurrentDirectory. */
export async function newCurrent(): Promise<RS> {
  // Under jsdom `window` exists, so fromCurrentDirectory() takes its browser branch and fetch()es a
  // relative URL, which cannot work in a Node-hosted jsdom (same on 1.0.2). Use fromBytes there.
  if (typeof window !== 'undefined') return newCurrentFromBytes();
  return wrap(await ReedSolomonErasure.fromCurrentDirectory());
}

/** A fresh instance of the current build via fromBytes. */
export function newCurrentFromBytes(): RS {
  return wrap(ReedSolomonErasure.fromBytes(fs.readFileSync(CURRENT_WASM_PATH)));
}

/**
 * A fresh instance of the shipped 1.0.2 binary driven by a copy of the 1.0.2
 * JS wrapper (old ABI: __wbindgen_malloc/__wbindgen_free, no try/finally).
 */
export function newLegacy(): RS {
  const exports = new WebAssembly.Instance(
    new WebAssembly.Module(fs.readFileSync(OLD_WASM_PATH)),
  ).exports as unknown as {
    memory: WebAssembly.Memory;
    encode(p: number, l: number, k: number, m: number): number;
    reconstruct(p: number, l: number, k: number, m: number, a: number, al: number): number;
    __wbindgen_malloc(n: number): number;
    __wbindgen_free(p: number, n: number): void;
  };
  const view = () => new Uint8Array(exports.memory.buffer);
  return {
    memory: () => exports.memory,
    encode(shards, k, m) {
      const len = shards.length;
      const ptr = exports.__wbindgen_malloc(len);
      view().set(shards, ptr);
      const size = len / (k + m);
      const result = exports.encode(ptr, len, k, m);
      if (result === 0) shards.set(view().subarray(ptr + size * k, ptr + len), size * k);
      exports.__wbindgen_free(ptr, len);
      return result;
    },
    reconstruct(shards, k, m, available) {
      const len = shards.length;
      const ptr = exports.__wbindgen_malloc(len);
      view().set(shards, ptr);
      const alen = available.length;
      const aptr = exports.__wbindgen_malloc(alen);
      view().set(available.map((v) => (v ? 1 : 0)), aptr);
      const size = len / (k + m);
      const result = exports.reconstruct(ptr, len, k, m, aptr, alen);
      if (result === 0) shards.set(view().subarray(ptr, ptr + size * k));
      exports.__wbindgen_free(ptr, len);
      exports.__wbindgen_free(aptr, alen);
      return result;
    },
  };
}

/**
 * A fresh instance of the PUBLISHED 1.0.3 binary driven by a copy of the 1.0.3 JS wrapper logic
 * (rs_alloc/rs_free ABI, shard size NOT floored, so the non-divisible write-back skew is preserved).
 */
export function newV103(): RS {
  interface V103Exports {
    memory: WebAssembly.Memory;
    encode(p: number, l: number, k: number, m: number): number;
    reconstruct(p: number, l: number, k: number, m: number, a: number, al: number): number;
    rs_alloc(n: number): number;
    rs_free(p: number, n: number): void;
    __wbindgen_externrefs: WebAssembly.Table;
    __wbindgen_start(): void;
  }
  let exports: V103Exports | null = null;
  const imports: WebAssembly.Imports = {
    './reed_solomon_erasure_bg.js': {
      __wbindgen_init_externref_table: () => {
        const table = (exports as V103Exports).__wbindgen_externrefs;
        table.set(0, undefined);
        table.set(1024, undefined);
        table.set(1025, null);
        table.set(1026, true);
        table.set(1027, false);
      },
    },
  };
  const instance = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(V103_WASM_PATH)), imports);
  const ex = instance.exports as unknown as V103Exports;
  exports = ex;
  ex.__wbindgen_start();
  const view = () => new Uint8Array(ex.memory.buffer);
  const CONFIG = 128;
  const check = (result: number) => {
    if (result >= CONFIG) throw new RangeError(`Invalid shard configuration (${result - CONFIG})`);
  };
  return {
    memory: () => ex.memory,
    encode(shards, k, m) {
      const len = shards.length;
      const ptr = ex.rs_alloc(len) >>> 0;
      try {
        view().set(shards, ptr);
        const size = len / (k + m);
        const result = ex.encode(ptr, len, k, m);
        if (result === 0) shards.set(view().subarray(ptr + size * k, ptr + len), size * k);
        check(result);
        return result;
      } finally {
        ex.rs_free(ptr, len);
      }
    },
    reconstruct(shards, k, m, available) {
      const len = shards.length;
      const alen = available.length;
      const ptr = ex.rs_alloc(len) >>> 0;
      let aptr = 0;
      try {
        aptr = ex.rs_alloc(alen) >>> 0;
        view().set(shards, ptr);
        view().set(available.map((v) => (v ? 1 : 0)), aptr);
        const size = len / (k + m);
        const result = ex.reconstruct(ptr, len, k, m, aptr, alen);
        if (result === 0) shards.set(view().subarray(ptr, ptr + size * k));
        check(result);
        return result;
      } finally {
        if (aptr !== 0) ex.rs_free(aptr, alen);
        ex.rs_free(ptr, len);
      }
    },
  };
}
/**
 * The instance the regression tests run against. `RSE_BACKEND=legacy` points
 * them at the 1.0.2 binary so the "fails before the fix" run is reproducible.
 */
export async function newSubject(): Promise<RS> {
  return process.env.RSE_BACKEND === 'legacy' ? newLegacy() : newCurrent();
}

export interface Erasure {
  available: boolean[];
  missing: number[];
}

export type ErasureMode = 'data' | 'parity' | 'mixed' | 'exact-m' | 'none';

/** Picks `count` distinct shard indexes out of `pool`. */
function pick(rand: () => number, pool: number[], count: number): number[] {
  const copy = pool.slice();
  const out: number[] = [];
  for (let i = 0; i < count && copy.length > 0; i++) {
    out.push(copy.splice(Math.floor(rand() * copy.length), 1)[0]);
  }
  return out;
}

/** Random erasure pattern with at most m missing shards (see ErasureMode). */
export function makeErasure(rand: () => number, k: number, m: number, mode: ErasureMode): Erasure {
  const n = k + m;
  const dataIdx = Array.from({ length: k }, (_, i) => i);
  const parityIdx = Array.from({ length: m }, (_, i) => k + i);
  let missing: number[] = [];
  switch (mode) {
    case 'none':
      break;
    case 'data':
      missing = pick(rand, dataIdx, randInt(rand, 1, Math.min(m, k)));
      break;
    case 'parity':
      missing = pick(rand, parityIdx, randInt(rand, 1, m));
      break;
    case 'mixed':
      missing = pick(rand, [...dataIdx, ...parityIdx], randInt(rand, 1, m));
      break;
    case 'exact-m':
      missing = pick(rand, [...dataIdx, ...parityIdx], m);
      break;
  }
  const available = new Array<boolean>(n).fill(true);
  for (const i of missing) available[i] = false;
  return { available, missing };
}

export const MODES: ErasureMode[] = ['data', 'parity', 'mixed', 'exact-m', 'none'];

export interface EncodedCase {
  shards: Uint8Array;
  original: Uint8Array;
}

/** Random data shards followed by zeroed parity space, then encoded in place. */
export function encodeRandom(
  rs: RS,
  rand: () => number,
  k: number,
  m: number,
  shardSize: number,
  oracle = false,
): EncodedCase {
  const shards = new Uint8Array(shardSize * (k + m));
  shards.set(randomBytes(rand, shardSize * k));
  const original = shards.slice();
  const code = rs.encode(shards, k, m);
  if (code !== 0) throw new Error(`encode returned ${code} (k=${k} m=${m} size=${shardSize})`);
  if (oracle) {
    const data = Array.from({ length: k }, (_, i) => shards.subarray(i * shardSize, (i + 1) * shardSize));
    const parity = referenceParity(data, m);
    for (let i = 0; i < m; i++) {
      const got = shards.subarray((k + i) * shardSize, (k + i + 1) * shardSize);
      if (Buffer.compare(got, parity[i]) !== 0) {
        throw new Error(`parity shard ${i} differs from reference (k=${k} m=${m} size=${shardSize})`);
      }
    }
  }
  return { shards, original: original.subarray(0, shardSize * k) };
}

/** Zeroes the missing shards, reconstructs, and checks byte-exact recovery. Returns the result code. */
export function eraseAndRecover(
  rs: RS,
  enc: EncodedCase,
  k: number,
  m: number,
  shardSize: number,
  erasure: Erasure,
): number {
  const work = enc.shards.slice();
  for (const i of erasure.missing) work.fill(0, i * shardSize, (i + 1) * shardSize);
  const code = rs.reconstruct(work, k, m, erasure.available);
  if (code !== 0) return code;
  const where = `k=${k} m=${m} size=${shardSize} missing=${erasure.missing}`;
  if (Buffer.compare(work.subarray(0, shardSize * k), enc.original) !== 0) {
    throw new Error(`recovered bytes differ (${where})`);
  }
  const parityMissing = erasure.missing.some((i) => i >= k);
  if (!parityMissing) {
    // Nothing in the parity region was erased, so the whole buffer must equal the encoded input.
    if (Buffer.compare(work, enc.shards) !== 0) throw new Error(`buffer differs after reconstruct (${where})`);
  } else {
    // reconstruct rebuilds data shards only. A follow-up encode must regenerate every parity shard identically.
    const reencoded = work.slice();
    const reCode = rs.encode(reencoded, k, m);
    if (reCode !== 0) throw new Error(`re-encode returned ${reCode} (${where})`);
    if (Buffer.compare(reencoded, enc.shards) !== 0) throw new Error(`re-encoded parity differs (${where})`);
  }
  return code;
}

export const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
export const fromHex = (h: string): Uint8Array => new Uint8Array(Buffer.from(h, 'hex'));
