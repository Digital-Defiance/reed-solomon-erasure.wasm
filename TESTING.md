# Testing

How 1.0.3 was verified, and the numbers from the recorded runs (macOS arm64, Node 22, vitest 1.6.1,
Rust stable with `wasm32-unknown-unknown`, wasm-bindgen 0.2.130).

| Command | What it runs |
|---|---|
| `yarn test` | All specs with fast case counts (about 2 s) |
| `yarn test:stress` | The same specs with the full counts below (`RSE_STRESS=1`, about 10 s) |
| `yarn test:browser` | The suite under jsdom (skips `tests/reed-solomon.spec.ts`, see "Environments") |
| `yarn test:pack` | `npm pack` (no publish), install the `.tgz` into a temp dir outside the repo, smoke test it |
| `cargo test --lib` | Rust unit tests for the result-code mapping and geometry errors |
| `RSE_BACKEND=legacy yarn vitest run tests/repeated-calls.spec.ts` | Regression test against the 1.0.2 binary |

`yarn test:pack` and `tests/dist.spec.ts` need a built `dist/` (`yarn build` or `yarn build:full`).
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
| 9 | Old bug reproduced | `repeated-calls.spec.ts` | Fails on 1.0.2, passes on 1.0.3 (below). |

## Environments (item 7)

- Node, `fromCurrentDirectory` and `fromBytes`: used throughout the suite.
- Built CJS (`dist/index.js`): `fromCurrentDirectory`, `fromCurrentDirectorySync`, `fromBytes`, `fromBase64`, 400 round trips each.
- Built ESM (`dist/index.mjs`): `fromBytes`, `fromBase64`, `getInstance(path)`.
- Built browser bundles (`dist/browser.js`, `dist/browser.mjs`, `browser/browser.js`): `fromBytes`, `fromBase64`, `fromResponse` with and without the `application/wasm` type (the streaming and fallback paths), `fromUrl`.
- jsdom (`yarn test:browser`): 42 passed, 3 skipped (the three Node-entry tests that load from disk). `src/browser.ts` runs in both environments. Under jsdom `window` exists, so `fromCurrentDirectory()` takes its browser branch and calls `fetch('./reed_solomon_erasure_bg.wasm')`, which cannot work in Node-hosted jsdom. This is the same on 1.0.2, so the shared helper uses `fromBytes` there and `tests/reed-solomon.spec.ts` (which calls `fromCurrentDirectory`) is excluded from `test:browser`.
- Packed tarball (`yarn test:pack`): `digitaldefiance-reed-solomon-erasure.wasm-1.0.3.tgz`, 20 files, 185,527 bytes, only `dist/`, `browser/`, `package.json`, README and license. The installed copy was exercised through `require` and `import` of the package root and of `/browser`, plus `/wasm`, 500 round trips per entry. The installed wasm has the same sha256 as `src/` (`175771d2...5b43`).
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
