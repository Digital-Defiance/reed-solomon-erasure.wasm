import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Parses the type, import, function, table, memory and export sections of the built .wasm and
 * compares them with the ABI the hand-written wrapper in src/index.ts and src/browser.ts expects
 * (wasm-bindgen 0.2.130 glue). Any drift, for example from a different wasm-bindgen, fails here.
 */
const root = path.join(__dirname, '..');
const wasmFiles = [
  path.join(root, 'src', 'reed_solomon_erasure_bg.wasm'),
  path.join(root, 'dist', 'reed_solomon_erasure_bg.wasm'),
  path.join(root, 'browser', 'reed_solomon_erasure_bg.wasm'),
].filter((file) => fs.existsSync(file));

const VALTYPES: Record<number, string> = { 0x7f: 'i32', 0x7e: 'i64', 0x7d: 'f32', 0x7c: 'f64', 0x70: 'funcref', 0x6f: 'externref' };

class Reader {
  public pos = 0;
  constructor(private readonly bytes: Uint8Array) {}
  byte(): number {
    return this.bytes[this.pos++];
  }
  u32(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const b = this.byte();
      result += (b & 0x7f) * 2 ** shift;
      if ((b & 0x80) === 0) return result;
      shift += 7;
    }
  }
  name(): string {
    const len = this.u32();
    const text = Buffer.from(this.bytes.subarray(this.pos, this.pos + len)).toString('utf8');
    this.pos += len;
    return text;
  }
  limits(): { min: number; max: number | null } {
    const flag = this.byte();
    const min = this.u32();
    return { min, max: flag & 1 ? this.u32() : null };
  }
}

interface Parsed {
  types: Array<{ params: string[]; results: string[] }>;
  imports: string[];
  functionTypes: number[];
  tables: Array<{ type: string; min: number }>;
  memories: Array<{ min: number }>;
  exports: Map<string, { kind: string; index: number }>;
  importedFunctionTypes: number[];
}

function parse(bytes: Uint8Array): Parsed {
  expect(Buffer.from(bytes.subarray(0, 8)).toString('hex')).toBe('0061736d01000000');
  const out: Parsed = { types: [], imports: [], functionTypes: [], tables: [], memories: [], exports: new Map(), importedFunctionTypes: [] };
  const r = new Reader(bytes);
  r.pos = 8;
  const kinds = ['func', 'table', 'memory', 'global', 'tag'];
  while (r.pos < bytes.length) {
    const id = r.byte();
    const size = r.u32();
    const end = r.pos + size;
    if (id === 1) {
      for (let n = r.u32(); n > 0; n--) {
        expect(r.byte()).toBe(0x60);
        const params = Array.from({ length: r.u32() }, () => VALTYPES[r.byte()]);
        const results = Array.from({ length: r.u32() }, () => VALTYPES[r.byte()]);
        out.types.push({ params, results });
      }
    } else if (id === 2) {
      for (let n = r.u32(); n > 0; n--) {
        const mod = r.name();
        const field = r.name();
        const kind = r.byte();
        let desc = '';
        if (kind === 0) {
          const t = r.u32();
          out.importedFunctionTypes.push(t);
          const sig = out.types[t];
          desc = `(${sig.params.join(',')})->(${sig.results.join(',')})`;
        } else if (kind === 1) {
          r.byte();
          r.limits();
        } else if (kind === 2) {
          r.limits();
        } else if (kind === 3) {
          r.byte();
          r.byte();
        }
        out.imports.push(`${mod}::${field} ${kinds[kind]}${desc}`);
      }
    } else if (id === 3) {
      for (let n = r.u32(); n > 0; n--) out.functionTypes.push(r.u32());
    } else if (id === 4) {
      for (let n = r.u32(); n > 0; n--) {
        const type = VALTYPES[r.byte()];
        out.tables.push({ type, min: r.limits().min });
      }
    } else if (id === 5) {
      for (let n = r.u32(); n > 0; n--) out.memories.push({ min: r.limits().min });
    } else if (id === 7) {
      for (let n = r.u32(); n > 0; n--) {
        const name = r.name();
        out.exports.set(name, { kind: kinds[r.byte()], index: r.u32() });
      }
    }
    r.pos = end;
  }
  return out;
}

function exportSignature(p: Parsed, name: string): string {
  const e = p.exports.get(name);
  expect(e, `missing export ${name}`).toBeDefined();
  expect(e?.kind).toBe('func');
  // Function indexes count imported functions first (`__wbindgen_start` re-exports the imported initializer).
  const index = (e as { index: number }).index;
  const imported = p.importedFunctionTypes.length;
  const sig = p.types[index < imported ? p.importedFunctionTypes[index] : p.functionTypes[index - imported]];
  return `(${sig.params.join(',')})->(${sig.results.join(',')})`;
}

describe('built wasm ABI matches the hand-written glue (wasm-bindgen =0.2.130)', () => {
  it('has at least the src/ binary to inspect', () => {
    expect(wasmFiles.length).toBeGreaterThan(0);
  });

  it.each(wasmFiles.map((file) => [path.relative(root, file), file]))('%s', (_label, file) => {
    const p = parse(fs.readFileSync(file));
    // Exactly one import: the externref-table initializer the wrapper supplies.
    expect(p.imports).toEqual(['./reed_solomon_erasure_bg.js::__wbindgen_init_externref_table func()->()']);
    // Exact export set. Anything added or removed (for example __wbindgen_malloc) is ABI drift.
    expect([...p.exports.keys()].sort()).toEqual(
      [
        '__abort_handler',
        '__instance_terminated',
        '__wbindgen_externrefs',
        '__wbindgen_start',
        'encode',
        'memory',
        'reconstruct',
        'rs_alloc',
        'rs_free',
      ].sort(),
    );
    expect(exportSignature(p, 'encode')).toBe('(i32,i32,i32,i32)->(i32)');
    expect(exportSignature(p, 'reconstruct')).toBe('(i32,i32,i32,i32,i32,i32)->(i32)');
    expect(exportSignature(p, 'rs_alloc')).toBe('(i32)->(i32)');
    expect(exportSignature(p, 'rs_free')).toBe('(i32,i32)->()');
    expect(exportSignature(p, '__wbindgen_start')).toBe('()->()');
    expect(p.exports.get('__abort_handler')?.kind).toBe('global');
    expect(p.exports.get('__instance_terminated')?.kind).toBe('global');
    expect(p.exports.get('memory')?.kind).toBe('memory');
    expect(p.exports.get('__wbindgen_externrefs')?.kind).toBe('table');
    // The wrapper seeds externref slots 0 and 1024..1027, so the exported table must hold them.
    const externrefs = p.tables[(p.exports.get('__wbindgen_externrefs') as { index: number }).index];
    expect(externrefs.type).toBe('externref');
    expect(externrefs.min).toBeGreaterThanOrEqual(1028);
    expect(p.memories).toHaveLength(1);
  });

  it('src/, dist/ and browser/ copies are the same binary when present', () => {
    const hashes = new Set(wasmFiles.map((file) => fs.readFileSync(file).toString('hex')));
    expect(hashes.size).toBe(1);
  });

  it('Cargo.toml pins wasm-bindgen exactly and Cargo.lock agrees', () => {
    expect(fs.readFileSync(path.join(root, 'Cargo.toml'), 'utf8')).toMatch(/^wasm-bindgen\s*=\s*"=0\.2\.130"/m);
    expect(fs.readFileSync(path.join(root, 'Cargo.lock'), 'utf8')).toMatch(/name = "wasm-bindgen"\nversion = "0\.2\.130"/);
  });
});
