# Testing

How 1.0.4 was verified (1.0.3's verification is kept below where unchanged), and the numbers from the recorded runs (macOS arm64, Node 22, vitest 1.6.1,
Rust stable with `wasm32-unknown-unknown`, wasm-bindgen 0.2.130).

| Command | What it runs |
|---|---|
| `yarn test` | All specs with fast case counts (about 2 s) |
| `yarn test:stress` | The same specs with the full counts below (`RSE_STRESS=1`, about 10 s) |
| `yarn test:browser` | The suite under jsdom (skips `tests/reed-solomon.spec.ts`, see "Environments") |
| `yarn test:pack` | `npm pack` (no publish), install the `.tgz` into a temp dir outside the repo, smoke test it |
| `cargo test --lib` | Rust unit tests: result-code mapping, geometry errors, non-divisible buffers, `rs_alloc`/`rs_free` |
| `RSE_BACKEND=legacy yarn vitest run tests/repeated-calls.spec.ts` | Regression test against the 1.0.2 binary |

`yarn test:pack` needs a built `dist/`. `tests/dist.spec.ts` builds it (`yarn build`) when it is missing, except when `CI` or `RSE_REQUIRE_DIST=1` is set, where a missing `dist/` is a test failure and nothing is skipped. `yarn lint` and `yarn typecheck` cover `tests/` as well as `src/` (`tsconfig.test.json`). CI (`.github/workflows/ci.yml`) runs build:full, lint, typecheck, `cargo test --lib`, test, test:browser, test:pack and test:stress, then the legacy-binary expected-failure gate.
All randomness comes from a seeded mulberry32 PRNG (`tests/helpers/common.ts`), so a failure reproduces from its seed.

## Results (full counts, `yarn test:stress`, all passing)

| # | Requirement | Spec | Result |
|---|---|---|---|
| 1 | Independent oracle | `oracle.spec.ts`, `helpers/oracle.ts` | Pure-TS GF(2^8) encoder (poly 0x11D, generator 2, `V * inverse(V_top)`, parity = rows k..n). Matches all 9 explicit BrightChain encode vectors and all 5 rebuild vectors' parity (snapshot in `tests/fixtures/brightchain-codec.vectors.json`, sha256 `9152cd54...2048f`). The new .wasm produces the same parity for the 7 vectors with m>0 and rebuilds all 5 rebuild vectors, on `fromCurrentDirectory` and `fromBytes` instances. 500 random (k, m, size) geometries per instance type are byte-identical to the oracle. Every encode in the fuzz and soak runs is also checked against the oracle. The 1 MiB "pattern" vector, the m=0 vectors (the crate rejects 0 parity shards) and the sliced/stripe vectors (BrightChain layering) are not used. |
| 2 | Output compatibility | `compat.spec.ts` | 1,000 seeded cases (seed 20240207, k and m in 1..32, sizes 1..70,000). Each runs on a fresh 1.0.2 instance (1.0.2 binary, 1.0.2 wrapper logic) and a fresh 1.0.3 instance. Parity bytes and reconstructed bytes are identical in all 1,000. A long-lived 1.0.3 instance also matches. Default `yarn test` runs 250 cases. |
| 3 | Property / fuzz | `fuzz.spec.ts` | 20,000 cases on one long-lived instance (seed 4242): k, m in 1..32, shard sizes include 1 byte and odd sizes up to 5,000, 4,000 each of data-only, parity-only, mixed, exactly-m and none missing. Plus 4,000 probes with more than m missing: each returned code 10, left the input untouched, and the next valid call succeeded. 15 boundary cases with k+m up to 256 (e.g. 255+1, 1+255, 200+56). 1,500 more cases each on a fresh instance (seed 4244). Every recovery is byte-exact. fast-check is not a dependency, so the seeded loop is used. |
| 4 | Error-path hygiene | `errors.spec.ts`, `cargo test` | Returned codes exercised through the wrapper: 2 (too many shards), 10 (too few shards present), 12 (invalid shard flags). Thrown `RangeError`s: too few data shards, too few parity shards, too many shards, empty shard, for k=0, m=0, k+m=257, empty and undersized buffers, negative k. Each is followed by a successful call on the same instance. Over 30,000 mixed error and success calls, `memory.buffer.byteLength` stayed at 1,245,184 bytes (19 pages) after warm-up (the default run does 10,000). Codes 1, 4, 6, 7, 8, 9 and 13 were not produced by any input through the public API (a probe over k 1..6, m 1..4 and buffer lengths 1..80, for encode and reconstruct, returned only 0, 2, 12 and the thrown configuration errors). They are covered only by the Rust test that checks all 13 `Error` variants map to codes 1..13. |
| 5 | Memory growth | `memory-growth.spec.ts` | Inputs of 60, 48 and 63 MiB (k=8 m=4, k=4 m=2, k=6 m=3 with 5, 8 and 7 MiB shards) grew memory from 1.19 MiB to 124.3 MiB. Small calls before, between and after stay correct, and parity of the huge inputs is checked column-wise against the oracle. The pre-growth `ArrayBuffer` is detached (`byteLength` 0). A Proxy test grows memory right after each allocation and right before each wasm call (60 iterations, more than 60 grows). A test grows memory from outside between calls (20 rounds). |
| 6 | Long soak | `soak.spec.ts` | 100,000 iterations of encode then reconstruct on one instance (200,000 calls), seed 8675309, oracle-checked parity and byte-exact recovery on every iteration: 1.7 to 2.0 s (about 100,000 calls/s). Wasm memory unchanged after warm-up (1,245,184 bytes). Peak JS heap 22 MiB. Peak RSS 400 MiB when run alone (that is the vitest process baseline; the soak adds about 1 MiB), 1.1 to 1.2 GiB when run with the 124 MiB growth test in the same process. |
| 7 | Environments | `dist.spec.ts`, `browser-build.spec.ts`, `scripts/pack-smoke.mjs` | See below. |
| 8 | Concurrency | `concurrency.spec.ts` | 200 async workers on 200 separate instances (25 round trips each, yielding between encode and reconstruct). 100 async workers interleaving on one shared instance (40 round trips each). 20 concurrent `getInstance()` calls resolve to one instance. All results correct. |
| 9 | Old bug reproduced | `repeated-calls.spec.ts` | Fails on 1.0.2, passes on 1.0.3 and 1.0.4 (below). |
| 10 | Non-divisible buffers (1.0.4) | `non-divisible.spec.ts`, `errors.spec.ts`, `cargo test` | The review case (50 bytes, k=4, m=2): the published 1.0.3 binary with its wrapper returns 0 (OK); 1.0.4 returns 9 (`RESULT_ERROR_INCORRECT_SHARD_SIZE`) and leaves the buffer untouched, for `encode` and `reconstruct`. Sweep over k 0..6, m 0..4, lengths 0..90: every length that is not a multiple of k+m (about 4,600 calls) returns a code or throws, never 0, and never mutates the buffer. A second sweep over every divisible (k, m, size 0..12) for encode and four flag sets for reconstruct compares 1.0.4 with 1.0.3: identical code or error and byte-identical buffers. |
| 11 | 1.0.3 vs 1.0.4 compatibility corpus (1.0.4) | `compat.spec.ts` | 1,000 seeded cases (seed 20261201, k and m 1..32, sizes 1..70,000) each on a fresh 1.0.3 instance (`tests/fixtures/reed_solomon_erasure_bg.1.0.3.wasm`, sha256 `175771d2...5b43`, the published binary, with a copy of the 1.0.3 wrapper) against a fresh and a long-lived 1.0.4 instance: codes, parity, recovered bytes identical. |
| 12 | ABI drift (1.0.4) | `wasm-abi.spec.ts` | Parses the type, import, function, table, memory and export sections of `src/`, `dist/` and `browser/` wasm: exactly one import (`__wbindgen_init_externref_table`), the exact export set and signatures, externref table min >= 1028, `Cargo.toml` pins `wasm-bindgen = "=0.2.130"` and `Cargo.lock` agrees. |
| 13 | Wrapper sync (1.0.4) | `wrapper-sync.spec.ts` | `IWasm`, `createWasmImports`, `throwIfInvalidConfiguration`, `encode`, `reconstruct` and `getUint8Memory` have identical source in `src/index.ts` and `src/browser.ts`. |

## Parity-only erasures (1.0.4)

Up to 1.0.3 the shared helper `eraseAndRecover` compared only the data region after `reconstruct`.
`reconstruct` calls the crate's `reconstruct_data`, which rebuilds data shards only and leaves an erased
parity shard as the caller left it (zeros in the tests). A case whose erasures were all parity therefore
passed without any byte being recovered, so the 4,000 `parity` fuzz cases and the 4,000 `none` cases (and
part of `mixed` and `exact-m`) checked less than the table above implied. Since 1.0.4 the helper does this
after every successful `reconstruct`:

- data shards equal the original (as before);
- if no parity shard was erased, the whole buffer equals the encoded input;
- if a parity shard was erased, a follow-up `encode` on the result regenerates all parity byte-identically.

`reconstruct` still does not rebuild parity. Callers who need it call `encode` again (README, "Behavior notes").

## Environments (item 7)

- Node, `fromCurrentDirectory` and `fromBytes`: used throughout the suite.
- Built CJS (`dist/index.js`): `fromCurrentDirectory`, `fromCurrentDirectorySync`, `fromBytes`, `fromBase64`, 400 round trips each.
- Built ESM (`dist/index.mjs`): `fromBytes`, `fromBase64`, `getInstance(path)`.
- Built browser bundles (`dist/browser.js`, `dist/browser.mjs`, `browser/browser.js`): `fromBytes`, `fromBase64`, `fromResponse` with and without the `application/wasm` type (the streaming and fallback paths), `fromUrl`.
- jsdom (`yarn test:browser`): 42 passed, 3 skipped (the three Node-entry tests that load from disk). `src/browser.ts` runs in both environments. Under jsdom `window` exists, so `fromCurrentDirectory()` takes its browser branch and calls `fetch('./reed_solomon_erasure_bg.wasm')`, which cannot work in Node-hosted jsdom. This is the same on 1.0.2, so the shared helper uses `fromBytes` there and `tests/reed-solomon.spec.ts` (which calls `fromCurrentDirectory`) is excluded from `test:browser`.
- Packed tarball (`yarn test:pack`): `digitaldefiance-reed-solomon-erasure.wasm-1.0.4.tgz`, 19 files, 184,791 bytes (1.0.3 had 20: the duplicate `readme.md` is gone), only `dist/`, `browser/`, `package.json`, README and license. The installed copy was exercised through `require` and `import` of the package root and of `/browser`, plus `/wasm`, 500 round trips per entry. The installed wasm has the same sha256 as `src/` (`175771d2...5b43`).
- Known issue, present in 1.0.2 as well and left unchanged: in `dist/index.mjs`, `fromCurrentDirectory()` and `fromCurrentDirectorySync()` use `__dirname` and `require`, which do not exist in Node ES modules. The ESM tests therefore use `fromBytes`, `fromBase64` and `getInstance(path)`.

## Before and after (item 9)

`tests/repeated-calls.spec.ts`: 1,200 alternating encode/reconstruct calls over six (k, m) geometries with every erasure mode, and a memory-growth sequence, on one instance.

| Run | Result |
|---|---|
| 1.0.2 source tree (commit b77b020, old wrapper, old .wasm sha256 `cd646290...3ec`) with this test copied in | 2 failed: `call #2 k=3 m=3: expected 10 to be +0`, and the same code 10 in the growth test |
| 1.0.3 tree with `RSE_BACKEND=legacy` (1.0.2 binary kept in `tests/fixtures/`, not shipped) | 2 failed, same errors |
| 1.0.3 | 2 passed |

Also on 1.0.2, a loop of 3,000 random encode/reconstruct pairs hit `memory access out of bounds` at pair #7.
The full outputs are in `/tmp/rse-fix/before-fail.txt` and `/tmp/rse-fix/after-pass.txt` of the fixing session.

## 1.0.4 run (macOS arm64, Node 22, vitest 1.6.1, wasm-bindgen =0.2.130)

| Command | Result |
|---|---|
| `yarn build:full` | ok; wasm sha256 `55d1d4b6...9787` |
| `cargo test --lib` | 5 passed |
| `yarn lint` / `yarn typecheck` | clean (src and tests) |
| `yarn test` | 14 files, 68 passed |
| `yarn test:stress` | 14 files, 68 passed; fuzz 20,000 (4,000 each of data/parity/mixed/exact-m/none/over-m), soak 100,000 iterations (200,000 calls) with wasm memory flat at 1,245,184 bytes, compat 1,000 vs 1.0.2 and 1,000 vs 1.0.3 byte-identical, memory bound 30,000 calls flat, growth 1.19 to 124.31 MiB |
| `yarn test:browser` (jsdom) | 13 files, 59 passed, 3 skipped (Node-entry tests) |
| `yarn test:pack` | 19 files, 184,791 bytes, 7 entry points x 500 round trips, installed wasm sha matches `src/` |
| `RSE_BACKEND=legacy yarn vitest run tests/repeated-calls.spec.ts` | 2 failed (`expected 10 to be +0`), as expected |
| `RSE_REQUIRE_DIST=1 yarn vitest run tests/dist.spec.ts` with `dist/` moved away | fails ("dist/ is missing or incomplete"), does not skip |

## Low findings and what was done
- L1 stale `__wbindgen_malloc` comment in `src/lib.rs`: fixed.
- L2 misplaced doc comment above `CONFIG_ERROR_FLAG`: moved above `createWasmImports` in both wrappers.
- L3 duplicated wrapper logic: kept (the browser entry cannot import Node-only code and the two are compiled separately), now guarded by `wrapper-sync.spec.ts`. The test found one cosmetic difference (a variable name in `getUint8Memory`), which is aligned.
- L4 `target/`: added to `.gitignore`.
- L5 second readme: `readme.md` removed from the repository and the tarball.
- L6 two of the nine BrightChain encode vectors are `m = 0` (empty parity) and the 1 MiB vector is skipped: unchanged. The crate rejects `m = 0`, so these vectors cannot be encoded here, and the 7 remaining encode and 5 rebuild vectors are the effective corpus (see row 1).
- L7 out-of-memory surfaces as `WebAssembly.RuntimeError: unreachable`: unchanged. The allocator aborts on failure (a trap) and the instance stays usable. Mapping it to a nicer error would change what callers catch, which needs a separate decision.
