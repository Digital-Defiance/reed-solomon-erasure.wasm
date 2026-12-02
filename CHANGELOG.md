# Changelog
## 1.0.5
### Security
- Rust: `smallvec` 0.6.10 -> 0.6.14 (Cargo.lock only; fixes the buffer-overflow and double-free advisories in the
  shipped `.wasm`). The `.wasm` bytes change (sha256 55d1d4b6... -> aa3695b2...), the public API and ABI do not.
- Dev tooling upgraded to clear the Dependabot alerts (vitest 4, jsdom 31, eslint 10 with flat config, typescript-eslint 8,
  refreshed transitive dependencies, `tar` resolution). None of it is shipped. See SECURITY-AUDIT.md.
- Removed the stale package-lock.json; yarn.lock is authoritative.

## 1.0.4

### Fixed
- **Silent parity corruption.** A buffer whose length was not a multiple of `dataShards + parityShards`
  but still yielded a valid shard count (for example 50 bytes with k=4, m=2) returned `RESULT_OK` while
  parity was written one byte off in the caller's array. Present in 1.0.2 and 1.0.3. `encode` and
  `reconstruct` now return `RESULT_ERROR_INCORRECT_SHARD_SIZE` (9) for every such length and leave
  the buffer untouched. Inputs that are a whole number of shards behave exactly as in 1.0.3 (byte-identical).
  - Behaviour change: a length such as 3 bytes with k=1, m=1 used to return `RESULT_ERROR_TOO_MANY_SHARDS` (2)
    and now returns 9. Buffers shorter than `k + m` still throw `RangeError`.
  - Both wrappers also floor the shard size, so the JS side cannot miscompute an offset.
- `rs_alloc` / `rs_free` use `std::alloc::alloc` / `dealloc` with one explicit `Layout`, instead of relying
  on `Vec::with_capacity` allocating exactly the requested size.

### Build and tooling
- `wasm-bindgen` is pinned to `=0.2.130`, the version the hand-written glue in `src/index.ts` and
  `src/browser.ts` matches. `tests/wasm-abi.spec.ts` parses the built `.wasm` and fails on any change to its
  imports, exports, signatures or externref table.
- Added a CI workflow (`.github/workflows/ci.yml`).
- Tests are now typechecked (`tsconfig.test.json`) and linted.
- `tests/dist.spec.ts` fails instead of skipping when `dist/` is missing in CI (`CI` or `RSE_REQUIRE_DIST=1`);
  locally it builds first.
- Parity-only erasure cases now assert real behaviour (see `TESTING.md`). `reconstruct` rebuilds data
  shards only; call `encode` again to regenerate erased parity.
- Added a 1.0.3 vs 1.0.4 compatibility corpus. `target/` is gitignored, the duplicate `readme.md` is removed.

### Note on 1.0.3 and the `./wasm` entry point
1.0.3 changed the ABI of the `@digitaldefiance/reed-solomon-erasure.wasm/wasm` binary in a patch release.
Code that instantiates that binary by hand and was written for 1.0.2 breaks on `^1.0.2`:

| | 1.0.2 | 1.0.3 and later |
|---|---|---|
| Imports | none | `./reed_solomon_erasure_bg.js` with `__wbindgen_init_externref_table` |
| Allocation | `__wbindgen_malloc(len)`, `__wbindgen_free(ptr, len)` | `rs_alloc(len)`, `rs_free(ptr, len)` (same `len` for both) |
| Startup | none | call `__wbindgen_start()` after instantiation |
| `encode` | `(ptr, len, k, m)` | unchanged |
| `reconstruct` | `(ptr, len, k, m, flagsPtr, flagsLen)` | unchanged |

Migration: use `ReedSolomonErasure.fromBytes` / `fromBase64` / `fromUrl`, which handle all of this. If you
instantiate by hand, copy `createWasmImports` from `src/index.ts`. Users of the JS API are unaffected.
Strict semver would have made this 2.0.0; it shipped as 1.0.3 and is documented here instead.

## 1.0.3

Fixes the repeated-call defect: after one successful `reconstruct` on an instance, the next
`reconstruct` returned `RESULT_ERROR_TOO_FEW_SHARDS_PRESENT` (10), and later `encode`/`reconstruct`
calls failed with `memory access out of bounds` inside the allocator.

### Root cause

In 1.0.2 the Rust export took the availability flags as `&[u8]`. In wasm-bindgen 0.2.49 a `&[T]`
argument is rebuilt as an owned `Box<[T]>`, so the module freed the flags buffer itself when
`reconstruct` returned. The hand-written wrapper then freed the same buffer again. That double free
corrupted the allocator's free list (`wee_alloc`), which broke the following calls.
`encode` was not affected on its own because its only slice argument is `&mut [u8]`, which is
not freed by the module; it failed only after a `reconstruct` had damaged the allocator.

### Changes

- `reconstruct` and `encode` now take raw `(pointer, length)` pairs and never take ownership of the
  caller's buffers. The wrapper allocates and frees every buffer, and frees in a `finally` block.
- `wee_alloc` removed (unmaintained, RUSTSEC-2022-0054); the default Rust allocator is used.
- `wasm-bindgen` updated from 0.2.49 to 0.2.130. 0.2.49 no longer compiles with current Rust.
  The module now exports `rs_alloc(len)` / `rs_free(ptr, len)` in place of
  `__wbindgen_malloc` / `__wbindgen_free`, and needs one import
  (`__wbindgen_init_externref_table`) plus a call to `__wbindgen_start`; `src/index.ts` and
  `src/browser.ts` do both. Code that instantiates the `./wasm` binary by hand must do the same.
- Invalid geometry (`dataShards`/`parityShards` of 0, `dataShards + parityShards > 256`, a buffer
  smaller than the shard count) still throws, as in 1.0.2, but now as a `RangeError` raised by the
  wrapper. In 1.0.2 it was a `WebAssembly.RuntimeError: unreachable`. A wasm trap skips the code that
  restores the shadow stack pointer, so about 450 of them exhausted the stack and left the instance
  failing with `memory access out of bounds`.
- The public API (`fromCurrentDirectory`, `fromBytes`, `fromBase64`, `encode`, `reconstruct`,
  the `RESULT_*` constants, `getResultMessage`) is unchanged. Parity and recovered bytes are identical
  to 1.0.2 for the same input (see `TESTING.md`).
- Added tests, `yarn test:stress`, `yarn test:pack` and `TESTING.md`.

### Known issue, not changed here

`fromCurrentDirectory()` and `fromCurrentDirectorySync()` in the ESM build (`dist/index.mjs`) use
`__dirname`, which does not exist in Node ES modules. Use `fromBytes`, `fromBase64` or
`getInstance(path)` there. This was already the case in 1.0.2.
