/**
 * Independent pure-TypeScript Reed-Solomon reference (GF(2^8)).
 *
 * Mirrors reed-solomon-erasure 3.1.1: field polynomial 0x11D, generator 2,
 * G = V * inverse(V_top) with V[r][c] = r^c (0^0 = 1), parity = rows k..n of G.
 * It shares no code with the library or the wrapper.
 */
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

export function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function gfDiv(a: number, b: number): number {
  if (b === 0) throw new Error('division by zero');
  if (a === 0) return 0;
  return EXP[LOG[a] + 255 - LOG[b]];
}

function gfPow(a: number, n: number): number {
  if (n === 0) return 1;
  if (a === 0) return 0;
  return EXP[(LOG[a] * n) % 255];
}

type Matrix = number[][];

function invert(m: Matrix): Matrix {
  const n = m.length;
  const a = m.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    while (pivot < n && a[pivot][col] === 0) pivot++;
    if (pivot === n) throw new Error('singular matrix');
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const inv = gfDiv(1, a[col][col]);
    a[col] = a[col].map((v) => gfMul(v, inv));
    for (let r = 0; r < n; r++) {
      if (r !== col && a[r][col] !== 0) {
        const f = a[r][col];
        a[r] = a[r].map((v, c) => v ^ gfMul(f, a[col][c]));
      }
    }
  }
  return a.map((row) => row.slice(n));
}

function multiply(a: Matrix, b: Matrix): Matrix {
  return a.map((row) =>
    b[0].map((_, c) => row.reduce((acc, v, j) => acc ^ gfMul(v, b[j][c]), 0)),
  );
}

const parityCache = new Map<string, Matrix>();

/** Parity rows (m x k) of the systematic encoding matrix. */
export function parityMatrix(k: number, m: number): Matrix {
  const key = `${k}/${m}`;
  const cached = parityCache.get(key);
  if (cached) return cached;
  const n = k + m;
  const vandermonde: Matrix = Array.from({ length: n }, (_, r) =>
    Array.from({ length: k }, (_, c) => gfPow(r, c)),
  );
  const g = multiply(vandermonde, invert(vandermonde.slice(0, k)));
  const parity = g.slice(k);
  parityCache.set(key, parity);
  return parity;
}

/** Computes the m parity shards (each `shardSize` bytes) for k equal-sized data shards. */
export function referenceParity(data: Uint8Array[], m: number): Uint8Array[] {
  const k = data.length;
  const shardSize = data[0].length;
  const rows = parityMatrix(k, m);
  return rows.map((row) => {
    const out = new Uint8Array(shardSize);
    for (let j = 0; j < k; j++) {
      const coef = row[j];
      if (coef === 0) continue;
      const d = data[j];
      for (let b = 0; b < shardSize; b++) out[b] ^= gfMul(coef, d[b]);
    }
    return out;
  });
}
