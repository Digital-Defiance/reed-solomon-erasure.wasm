# Changelog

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
